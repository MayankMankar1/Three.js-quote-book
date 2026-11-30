-- =====================================================================
-- Quote Book — update 002: admin access + writers can edit their page
-- Run AFTER setup.sql:  Supabase → SQL Editor → New query → paste → Run.
--
-- The last line prints your ADMIN KEY. Copy it somewhere safe — it is
-- shown only once (only a scrambled hash is stored). Running this file
-- again makes a NEW key and the old one stops working.
-- In the site, open  https://quotegoalbook.vercel.app/#admin  and paste it.
-- =====================================================================

alter table private.settings add column if not exists admin_hash text;

create or replace function private.is_admin(p_key text)
returns boolean language sql stable set search_path = '' as $$
  select p_key is not null and char_length(p_key) >= 24 and exists (
    select 1 from private.settings s
    where s.id = 1 and s.admin_hash is not null and s.admin_hash = private.hash('admin', p_key))
$$;

create or replace function private.require_admin(p_key text)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not private.is_admin(p_key) then raise exception 'not_admin'; end if;
end $$;

-- Makes a new admin key, stores only its hash, returns the key once.
create or replace function private.new_admin_key()
returns text language plpgsql set search_path = '' as $$
declare k text := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
begin
  update private.settings set admin_hash = private.hash('admin', k) where id = 1;
  return k;
end $$;


-- ---------------------------------------------------------------------
-- Writers can edit their own page (from the browser that wrote it)
-- ---------------------------------------------------------------------
alter table public.pages add column if not exists edited_at timestamptz;
alter table private.page_writers add column if not exists edit_count int not null default 0;
alter table private.page_writers add column if not exists last_edit_at timestamptz;

-- Shared checks for new pages and edits. Returns the hand to use.
create or replace function private.check_entry(p_quote text, p_goal text, p_author text, p_hand text)
returns text language plpgsql stable set search_path = '' as $$
declare v_all text := concat_ws(' ', p_quote, p_goal, p_author);
        v_hand text := coalesce(nullif(p_hand, ''), 'script');
begin
  if p_quote is null or char_length(p_quote) < 2 then raise exception 'quote_too_short'; end if;
  if char_length(p_quote) > 280 then raise exception 'quote_too_long'; end if;
  if v_all ~* '(https?://|www\.|\mt\.co/|\mbit\.ly/)'
     or v_all ~ '\m[a-z0-9-]{2,}\.(com|net|org|io|xyz|ly|me|in|co|app|dev|gg|link|site|online|shop)\M' then
    raise exception 'no_links';
  end if;
  if private.has_blocked_words(v_all) then raise exception 'blocked_words'; end if;
  if v_hand not in ('script', 'caveat', 'cedarville', 'oswald', 'kalam') then v_hand := 'script'; end if;
  if v_all ~ '[ऀ-ॿ]' then v_hand := 'kalam'; end if;   -- Hindi always uses Kalam
  return v_hand;
end $$;

-- write_page, now using the shared checks (behaviour unchanged)
create or replace function public.write_page(
  p_quote text, p_goal text default null, p_author text default null,
  p_hand text default 'script', p_device text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_quote  text := private.clean(p_quote, 1000);
  v_goal   text := private.clean(p_goal, 120);
  v_author text := private.clean(regexp_replace(coalesce(p_author, ''), '\s+', ' ', 'g'), 40);
  v_hand   text;
  v_dev    text;
  v_ip_raw text := private.client_ip();
  v_ip     text;
  v_no     int;
begin
  v_hand := private.check_entry(v_quote, v_goal, v_author, p_hand);
  if p_device is null or p_device !~ '^[A-Za-z0-9-]{16,64}$' then raise exception 'bad_device'; end if;
  v_dev := private.hash('device', p_device);
  v_ip  := private.hash('ip', v_ip_raw);
  perform pg_advisory_xact_lock(4207500);
  if exists (select 1 from private.page_writers w where w.device_hash = v_dev) then raise exception 'already_wrote'; end if;
  if v_ip_raw <> 'unknown' and (select count(*) from private.page_writers w
       where w.ip_hash = v_ip and w.created_at > now() - interval '24 hours') >= 3 then
    raise exception 'too_many_from_network';
  end if;
  select coalesce(max(p.page_no), 0) + 1 into v_no from public.pages p;
  if v_no > 500 then raise exception 'book_full'; end if;
  insert into public.pages (page_no, quote, goal, author, hand, lang)
    values (v_no, v_quote, v_goal, v_author, v_hand, case when v_hand = 'kalam' then 'hi' else 'en' end);
  insert into private.page_writers (page_no, device_hash, ip_hash) values (v_no, v_dev, v_ip);
  return v_no;
end $$;

-- Rewrite your own page. Raises: bad_device, no_page_to_edit, page_hidden,
-- edit_too_soon (1 per minute), edit_limit (20 edits), plus the write checks.
create or replace function public.edit_my_page(
  p_device text, p_quote text, p_goal text default null, p_author text default null, p_hand text default 'script')
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_quote  text := private.clean(p_quote, 1000);
  v_goal   text := private.clean(p_goal, 120);
  v_author text := private.clean(regexp_replace(coalesce(p_author, ''), '\s+', ' ', 'g'), 40);
  v_hand   text;
  v_w      private.page_writers%rowtype;
begin
  if p_device is null or p_device !~ '^[A-Za-z0-9-]{16,64}$' then raise exception 'bad_device'; end if;
  select * into v_w from private.page_writers w where w.device_hash = private.hash('device', p_device) for update;
  if not found then raise exception 'no_page_to_edit'; end if;
  if exists (select 1 from public.pages p where p.page_no = v_w.page_no and p.hidden) then raise exception 'page_hidden'; end if;
  if v_w.last_edit_at is not null and v_w.last_edit_at > now() - interval '1 minute' then raise exception 'edit_too_soon'; end if;
  if v_w.edit_count >= 20 then raise exception 'edit_limit'; end if;
  v_hand := private.check_entry(v_quote, v_goal, v_author, p_hand);
  update public.pages
     set quote = v_quote, goal = v_goal, author = v_author, hand = v_hand,
         lang = case when v_hand = 'kalam' then 'hi' else 'en' end, edited_at = now()
   where page_no = v_w.page_no;
  update private.page_writers set edit_count = edit_count + 1, last_edit_at = now() where page_no = v_w.page_no;
  return v_w.page_no;
end $$;

revoke all on function public.edit_my_page(text, text, text, text, text) from public;
grant execute on function public.edit_my_page(text, text, text, text, text) to anon, authenticated;
grant execute on function public.write_page(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Admin API (every call needs the key)
-- ---------------------------------------------------------------------

create or replace function public.admin_check(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin(p_key)
$$;

-- Tear out (hidden = true) or restore (hidden = false) a page.
create or replace function public.admin_set_hidden(p_key text, p_page int, p_hidden boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin(p_key);
  update public.pages set hidden = p_hidden where page_no = p_page;
  if not found then raise exception 'no_such_page'; end if;
  if not p_hidden then delete from private.page_reports where page_no = p_page; end if;
end $$;

-- Erase a page for good: the words are wiped from the database and the page
-- stays torn out. The writer's one-page limit still counts it.
create or replace function public.admin_erase(p_key text, p_page int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin(p_key);
  update public.pages set quote = '[removed]', goal = null, author = null, hidden = true where page_no = p_page;
  if not found then raise exception 'no_such_page'; end if;
  delete from private.page_reports where page_no = p_page;
end $$;

-- One page, including hidden ones (to preview before restoring).
create or replace function public.admin_get_page(p_key text, p_page int)
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin(p_key);
  return (select row_to_json(p) from (
    select page_no, quote, goal, author, hand, lang, created_at, edited_at, hidden from public.pages where page_no = p_page) p);
end $$;

-- Reported pages (most reports first) and hidden pages.
create or replace function public.admin_overview(p_key text)
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin(p_key);
  return json_build_object(
    'reported', coalesce((
      select json_agg(r order by r.networks desc, r.page_no) from (
        select p.page_no, left(p.quote, 90) as quote, p.author, p.hidden,
               count(*) as reports, count(distinct rp.ip_hash) as networks
        from private.page_reports rp join public.pages p using (page_no)
        group by p.page_no, p.quote, p.author, p.hidden
      ) r), '[]'::json),
    'hidden', coalesce((
      select json_agg(h order by h.page_no) from (
        select page_no, left(quote, 90) as quote, author from public.pages where hidden
      ) h), '[]'::json)
  );
end $$;

-- book_status now also lists hidden pages and the latest edit, so open books stay in sync.
create or replace function public.book_status(p_device text default null)
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'last_page', coalesce((select max(page_no) from public.pages), 0),
    'capacity', 500,
    'my_page', (select w.page_no from private.page_writers w
                 where p_device is not null and w.device_hash = private.hash('device', p_device)),
    'hidden', coalesce((select json_agg(page_no order by page_no) from public.pages where hidden), '[]'::json),
    'last_edit', (select max(edited_at) from public.pages where not hidden))
$$;

revoke all on function public.admin_check(text) from public;
revoke all on function public.admin_set_hidden(text, int, boolean) from public;
revoke all on function public.admin_erase(text, int) from public;
revoke all on function public.admin_get_page(text, int) from public;
revoke all on function public.admin_overview(text) from public;
grant execute on function public.admin_check(text) to anon, authenticated;
grant execute on function public.admin_set_hidden(text, int, boolean) to anon, authenticated;
grant execute on function public.admin_erase(text, int) to anon, authenticated;
grant execute on function public.admin_get_page(text, int) to anon, authenticated;
grant execute on function public.admin_overview(text) to anon, authenticated;
grant execute on function public.book_status(text) to anon, authenticated;

-- Your admin key (shown once):
select private.new_admin_key() as your_admin_key;
