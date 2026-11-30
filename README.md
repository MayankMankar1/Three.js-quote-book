# Quote Book

**Live: https://quotegoalbook.vercel.app**

A shared 3D book of **500 pages**, written by strangers on the internet. Anyone with the link writes **one page**: a quote they live by, a goal, and their name if they like. A fountain pen writes it into the book by hand, and everyone who has the book open watches it happen live.

![The open quote book on a walnut desk](docs/preview.jpg)

![The pen writing a page](docs/writing.jpg)

## What it does

- **One shared book.** Pages are stored in Supabase. The book opens on the latest page, new pages appear for everyone in real time, and the pen writes them while you watch.
- **One page each.** Each browser gets one page, with at most 3 pages per network per day. Links and hateful words are blocked. The page number is assigned by the database, and writing stops at page 500.
- **Quote + goal.** The quote goes at the top, your goal sits under a printed "My goal" label, and your name or `@handle` is signed below the quote.
- **Handwriting styles:**
  - **Script:** a single-stroke font, so the pen traces every letter.
  - **Caveat, Cedarville Cursive and Oswald:** the pen sweeps along each word as the ink appears.
  - **Hindi:** any page with Hindi text switches to **Kalam** automatically.
- **Type or speak.**
  - The mic has an EN / हिं switch.
  - Say "quote by *name*" and "my goal is …" to fill those fields.
  - Paste an `x.com/…/status/…` link and the handle is filled in for you.
- **Share your page.** When you're done, you get "You wrote page N" with **Share on X** and **Copy link**. Links like `#p137` open straight to that page.
- **Get around 500 pages.** Use the arrows or ← → keys, click a page's outer edge, or click the page label (or press `G`) to jump to a number. The page stacks thicken and thin as you move through the book.
- **Edit your page.** From the browser you wrote it on, tap **Edit** and the pen rewrites the page for everyone. The page header then shows "edited". You get up to 20 edits, at most one per minute, and every edit goes through the same filters as a new page.
- **Moderation.** Anyone can report a page. A page reported from 5 different networks is hidden automatically, and it shows as "torn out" until you restore it.
- **Admin panel.** Open `/#admin` and paste your admin key. From there you can tear out, restore or erase any page and review reported pages.

## Setup

1. **Database.** In Supabase SQL Editor, run [`supabase/setup.sql`](supabase/setup.sql), then [`supabase/002_admin_and_edits.sql`](supabase/002_admin_and_edits.sql).
   - The second file prints your **admin key** once. Only a scrambled hash of it is stored, so keep a copy.
   - Running `002` again gives you a new key, and the old one stops working.
2. **Keys.** `src/backend.js` holds the project URL and the *publishable* key. That key is meant to be public, so it's safe in the browser. Never put a secret or `service_role` key in this repo.
3. **Run locally.** There's no build step:
   ```bash
   python3 -m http.server 8000   # then open http://localhost:8000
   ```
4. **Deploy.** Live at **https://quotegoalbook.vercel.app** on Vercel. It's a static site with no build command, so Vercel serves the repo root as-is and redeploys on every push to `main`. Voice input needs `https://` or `localhost`.

### Moderating pages

- **Admin panel:** go to https://quotegoalbook.vercel.app/#admin and unlock it with your key. You can then:
  - **Tear out** a page (hide it) and **Restore** it later;
  - **Erase forever**, which wipes the words from the database;
  - review the list of reported pages.

  The key stays only in that browser, and every action is checked by the database.
- **Hide a page:** open the `pages` table in Supabase and set `hidden = true` for that row. It then shows as "This page was torn out." Set it back to `false` to restore it.
- **Block more words:** run `insert into private.blocked_words values ('word', 'word');`. Use `'part'` as the second value to block the text anywhere inside a word.
- **Nothing raw is stored.** For the limits, only salted hashes of browser IDs and IPs are kept, never the IPs themselves.

## How it's built

| File | What it does |
| --- | --- |
| `src/backend.js` | Supabase REST calls (read pages, `write_page`, `report_page`), Realtime with a polling fallback |
| `src/scene.js` | Renderer, lamp-lit walnut desk, ink bottle, camera controls |
| `src/book.js` | Hardcover boards, curved pages, page stacks that grow with progress, ribbon, page-turn mesh |
| `src/pen.js` | Fountain pen and cap built from lathe profiles |
| `src/handwriting.js` | Page layout (quote, author, goal) and the single-stroke Script engine |
| `src/typed.js` | Outline-font hands: browser text shaping (Hindi included) and the word-by-word pen sweep |
| `src/writer.js` | Steps the pen through strokes over time and draws the ink |
| `src/paper.js` | Procedural paper, printed page furniture, per-page canvas textures |
| `src/voice.js` | Speech recognition (English and Hindi) and spoken punctuation, author and goal |
| `src/main.js` | Page turning, camera moves, live pages, editing, the writing dock, sharing |
| `src/admin.js` | Admin panel: unlock with the key, tear out, restore, erase, reported list |
| `supabase/setup.sql` | Tables, row-level security, the write/report functions, limits and the word filter |
| `supabase/002_admin_and_edits.sql` | Admin key and admin functions, `edit_my_page`, and sync info in `book_status` |

## Credits

- [Three.js](https://threejs.org) r187, MIT license (`vendor/three/LICENSE`).
- Fonts are licensed under the SIL Open Font License 1.1 (`assets/fonts/OFL.txt`):
  - **Script:** EMS Allure by Sheldon B. Michaels, derived from Allura, converted to stroke data.
  - **Caveat, Cedarville Cursive, Oswald and Kalam:** from Google Fonts, subset to the characters the book uses.
- Live updates use [supabase-js](https://github.com/supabase/supabase-js), loaded from jsDelivr when the page opens.
