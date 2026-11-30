-- =====================================================================
-- Quote Book — shared 500-page book
-- Run once in Supabase → SQL Editor → New query → paste → Run.
-- Safe to re-run: it drops and recreates only the objects listed here
-- (re-running does NOT delete written pages).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;          -- not exposed through the API
revoke all on schema private from anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Pages (public, read-only for visitors)
-- ---------------------------------------------------------------------
create table if not exists public.pages (
  page_no     int primary key check (page_no between 1 and 500),
  quote       text not null check (char_length(quote) between 2 and 280),
  goal        text check (goal is null or char_length(goal) <= 120),
  author      text check (author is null or char_length(author) <= 40),
  hand        text not null default 'script'
              check (hand in ('script', 'caveat', 'cedarville', 'oswald', 'kalam')),
  lang        text not null default 'en' check (lang in ('en', 'hi')),
  created_at  timestamptz not null default now(),
  hidden      boolean not null default false   -- set true to "tear out" a page
);

alter table public.pages enable row level security;
drop policy if exists "Anyone can read pages" on public.pages;
create policy "Anyone can read pages" on public.pages
  for select to anon, authenticated using (not hidden);

grant usage on schema public to anon, authenticated;
grant select on public.pages to anon, authenticated;
revoke insert, update, delete, truncate on public.pages from anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Private bookkeeping (who wrote what, reports, word filter)
--    Only scrambled hashes are stored — never raw IPs or device IDs.
-- ---------------------------------------------------------------------
create table if not exists private.settings (
  id   int primary key default 1 check (id = 1),
  salt text not null
);
insert into private.settings (salt)
  values (encode(extensions.gen_random_bytes(32), 'hex'))
  on conflict (id) do nothing;

create table if not exists private.page_writers (
  page_no     int primary key references public.pages (page_no) on delete cascade,
  device_hash text not null unique,             -- one page per browser
  ip_hash     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists page_writers_ip_idx on private.page_writers (ip_hash, created_at desc);

create table if not exists private.page_reports (
  page_no     int not null references public.pages (page_no) on delete cascade,
  device_hash text not null,
  ip_hash     text not null,
  created_at  timestamptz not null default now(),
  primary key (page_no, device_hash)
);

-- Blocked words. 'part' = blocked anywhere inside a word, 'word' = whole word only.
-- Add your own any time:  insert into private.blocked_words values ('word', 'word');
create table if not exists private.blocked_words (
  word  text primary key,
  match text not null default 'word' check (match in ('word', 'part'))
);
insert into private.blocked_words (word, match) values
  ('fuck', 'part'), ('cunt', 'part'), ('nigg', 'part'), ('fagg', 'part'),
  ('chutiy', 'part'), ('bhosd', 'part'), ('madarch', 'part'),
  ('behench', 'part'), ('bhench', 'part'), ('benchod', 'part'),
  ('मादरचोद', 'part'), ('बहनचोद', 'part'), ('भेनचोद', 'part'), ('चूतिया', 'part'), ('भोसड़', 'part'),
  ('shit', 'word'), ('bitch', 'word'), ('bastard', 'word'), ('dick', 'word'), ('pussy', 'word'),
  ('asshole', 'word'), ('slut', 'word'), ('whore', 'word'), ('retard', 'word'), ('porn', 'word'),
  ('gandu', 'word'), ('randi', 'word'), ('lund', 'word'), ('loda', 'word'), ('lauda', 'word'),
  ('lavda', 'word'), ('harami', 'word'), ('गांडू', 'word'), ('रंडी', 'word'), ('लंड', 'word'), ('लौड़ा', 'word')
on conflict (word) do nothing;

-- ---------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------

-- Visitor IP as seen by Supabase. cf-connecting-ip is set by Cloudflare and
-- cannot be faked by the browser; x-forwarded-for is only a fallback.
create or replace function private.client_ip()
returns text language sql stable set search_path = '' as $$
  select coalesce(
    nullif(current_setting('request.headers', true)::json ->> 'cf-connecting-ip', ''),
    nullif(btrim(split_part(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ',', 1)), ''),
    'unknown')
$$;

create or replace function private.hash(kind text, value text)
returns text language sql stable set search_path = '' as $$
  select encode(extensions.digest((select salt from private.settings where id = 1) || ':' || kind || ':' || value, 'sha256'), 'hex')
$$;

create or replace function private.has_blocked_words(t text)
returns boolean language sql stable set search_path = '' as $$
  with norm as (
    select ' ' || regexp_replace(lower(coalesce(t, '')), '[^[:alnum:]ऀ-ॿ]+', ' ', 'g') || ' ' as s,
           regexp_replace(lower(coalesce(t, '')), '[^[:alnum:]ऀ-ॿ]+', '', 'g') as squashed
  )
  select exists (
    select 1 from private.blocked_words b, norm
    where (b.match = 'part' and (position(b.word in norm.s) > 0 or position(b.word in norm.squashed) > 0))
       or (b.match = 'word' and position(' ' || b.word || ' ' in norm.s) > 0)
  )
$$;

create or replace function private.clean(t text, max_len int)
returns text language sql immutable set search_path = '' as $$
  select nullif(left(btrim(regexp_replace(regexp_replace(coalesce(t, ''), '[ \t\r]+', ' ', 'g'), '\n{3,}', E'\n\n', 'g')), max_len), '')
$$;

-- ---------------------------------------------------------------------
-- 4. Public API (called from the website)
-- ---------------------------------------------------------------------

-- Write the next page. Returns the page number, or raises one of:
-- quote_too_short, quote_too_long, no_links, blocked_words, bad_device,
-- already_wrote, too_many_from_network, book_full
create or replace function public.write_page(
  p_quote text, p_goal text default null, p_author text default null,
  p_hand text default 'script', p_device text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_quote  text := private.clean(p_quote, 1000);
  v_goal   text := private.clean(p_goal, 120);
  v_author text := private.clean(regexp_replace(coalesce(p_author, ''), '\s+', ' ', 'g'), 40);
  v_hand   text := coalesce(nullif(p_hand, ''), 'script');
  v_lang   text;
  v_dev    text;
  v_ip_raw text := private.client_ip();
  v_ip     text;
  v_no     int;
begin
  if v_quote is null or char_length(v_quote) < 2 then raise exception 'quote_too_short'; end if;
  if char_length(v_quote) > 280 then raise exception 'quote_too_long'; end if;
  if concat_ws(' ', v_quote, v_goal, v_author) ~* '(https?://|www\.|\mt\.co/|\mbit\.ly/)'
     or concat_ws(' ', v_quote, v_goal, v_author) ~ '\m[a-z0-9-]{2,}\.(com|net|org|io|xyz|ly|me|in|co|app|dev|gg|link|site|online|shop)\M' then
    raise exception 'no_links';
  end if;
  if private.has_blocked_words(concat_ws(' ', v_quote, v_goal, v_author)) then raise exception 'blocked_words'; end if;
  if p_device is null or p_device !~ '^[A-Za-z0-9-]{16,64}$' then raise exception 'bad_device'; end if;
  if v_hand not in ('script', 'caveat', 'cedarville', 'oswald', 'kalam') then v_hand := 'script'; end if;

  -- Hindi text always uses the Kalam hand
  v_lang := case when concat_ws(' ', v_quote, v_goal, v_author) ~ '[ऀ-ॿ]' then 'hi' else 'en' end;
  if v_lang = 'hi' then v_hand := 'kalam'; end if;

  v_dev := private.hash('device', p_device);
  v_ip  := private.hash('ip', v_ip_raw);

  -- one writer at a time, so page numbers never collide
  perform pg_advisory_xact_lock(4207500);

  if exists (select 1 from private.page_writers w where w.device_hash = v_dev) then
    raise exception 'already_wrote';
  end if;
  if v_ip_raw <> 'unknown' and (select count(*) from private.page_writers w
       where w.ip_hash = v_ip and w.created_at > now() - interval '24 hours') >= 3 then
    raise exception 'too_many_from_network';
  end if;

  select coalesce(max(p.page_no), 0) + 1 into v_no from public.pages p;
  if v_no > 500 then raise exception 'book_full'; end if;

  insert into public.pages (page_no, quote, goal, author, hand, lang)
    values (v_no, v_quote, v_goal, v_author, v_hand, v_lang);
  insert into private.page_writers (page_no, device_hash, ip_hash)
    values (v_no, v_dev, v_ip);
  return v_no;
end $$;

-- Book status: how many pages are used (including torn-out ones) and
-- whether this browser has already written a page.
create or replace function public.book_status(p_device text default null)
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'last_page', coalesce((select max(page_no) from public.pages), 0),
    'capacity', 500,
    'my_page', (select w.page_no from private.page_writers w
                 where p_device is not null and w.device_hash = private.hash('device', p_device)))
$$;

-- Report a page. After reports from 5 different networks it is hidden
-- automatically until you review it (set hidden = false to restore).
create or replace function public.report_page(p_page int, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_device is null or p_device !~ '^[A-Za-z0-9-]{16,64}$' then raise exception 'bad_device'; end if;
  insert into private.page_reports (page_no, device_hash, ip_hash)
    values (p_page, private.hash('device', p_device), private.hash('ip', private.client_ip()))
    on conflict do nothing;
  if (select count(distinct r.ip_hash) from private.page_reports r where r.page_no = p_page) >= 5 then
    update public.pages set hidden = true where page_no = p_page;
  end if;
end $$;

revoke all on function public.write_page(text, text, text, text, text) from public;
revoke all on function public.book_status(text) from public;
revoke all on function public.report_page(int, text) from public;
grant execute on function public.write_page(text, text, text, text, text) to anon, authenticated;
grant execute on function public.book_status(text) to anon, authenticated;
grant execute on function public.report_page(int, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Live updates: everyone with the book open sees new pages appear
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pages'
  ) then
    alter publication supabase_realtime add table public.pages;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. One-time check: which IP header does this project receive?
--    Returns only the header NAME (never an IP). Safe to drop later:
--    drop function public.ip_header_check();
-- ---------------------------------------------------------------------
create or replace function public.ip_header_check()
returns text language sql stable set search_path = '' as $$
  select case
    when nullif(current_setting('request.headers', true)::json ->> 'cf-connecting-ip', '') is not null then 'cf-connecting-ip (good: cannot be faked)'
    when nullif(current_setting('request.headers', true)::json ->> 'x-forwarded-for', '') is not null then 'x-forwarded-for only (works, but can be faked)'
    else 'none (network limit is skipped; one-per-browser still works)'
  end
$$;
grant execute on function public.ip_header_check() to anon, authenticated;
