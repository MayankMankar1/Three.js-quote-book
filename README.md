# Quote Book

An interactive 3D quote book built with Three.js. Type or speak a quote you liked on X, and a fountain pen writes it onto the page by hand, stroke by stroke.

![The open quote book on a walnut desk](docs/preview.jpg)

![The pen writing a quote](docs/writing.jpg)

## What it does

- **A real pen, writing for real.** The quote is laid out in a single-stroke handwriting font, and the 3D fountain pen traces every letter in order. The nib lifts between words, the barrel leans as it moves, and the ink bleeds slightly into the paper, with thick and thin strokes depending on the nib angle.
- **Type or speak.** Paste or type a quote, add the `@handle` or author, and press **Write** (or Enter). Tap the mic to dictate; when you stop talking, the pen starts writing. Say "comma", "full stop" or "new line" for punctuation, and end with "quote by *name*" to fill in the author.
- **Built for quotes from X.** Paste a post link (`x.com/…/status/…`) and the handle is picked up automatically. Links and characters the pen can't write, such as emoji, are dropped.
- **Three hands.** Script (flowing cursive), Casual and Clean. The hand is saved with each quote.
- **A book you can flip through.** One quote per page, each with an entry number and date. Pages turn with a curling animation; use the arrows, the ← → keys, or click a page's outer edge. Click a page to zoom in; press `O` for the whole book.
- **Keeps your quotes.** Everything is saved in your browser's localStorage. From the ⋯ menu you can export or import a `.json` file, tear out the last page, or start a new book.
- **Share it.** The camera button saves a PNG of the current view.
- **Sound.** A synthesized nib scratch and page rustle, which you can mute.

## Run it

No build step and no dependencies to install. Three.js is vendored in `vendor/`. Serve the folder with any static server:

```bash
python3 -m http.server 8000
# or: npx serve .
```

Then open <http://localhost:8000>.

Opening `index.html` straight from disk won't work, because ES modules and `fetch` need a server.

Voice input uses the Web Speech API, which works in Chrome, Edge and Safari. It needs `https://` or `localhost`.

## Deploy to GitHub Pages

Settings → Pages → *Deploy from a branch* → `main` / root. The site works as-is.

## How it's built

| File | What it does |
| --- | --- |
| `src/scene.js` | Renderer, lamp-lit walnut desk, ink bottle, camera controls |
| `src/book.js` | Hardcover boards, curved page surfaces, page stacks, ribbon, and the bending page-turn mesh |
| `src/pen.js` | Fountain pen and cap built from lathe profiles (the pen's origin is the nib tip) |
| `src/handwriting.js` | Loads the stroke fonts, wraps and sizes the quote to fit the page, smooths the strokes and draws the ink |
| `src/writer.js` | Steps the pen through the strokes over time and draws the ink as it goes |
| `src/paper.js` | Procedural paper, printed page furniture and per-page canvas textures |
| `src/voice.js` | Speech recognition and spoken-punctuation cleanup |
| `src/audio.js` | Web Audio scratch and page-flip sounds |
| `src/main.js` | Ties it together: page turning, camera moves, pen animation, UI |

## Credits

- [Three.js](https://threejs.org) r187, MIT license (`vendor/three/LICENSE`).
- Handwriting fonts: EMS Allure, EMS Felix and EMS Readability Italic by Sheldon B. Michaels, converted to SVG by Windell H. Oskay. They are derived from Allura, Felipa and Source Sans Pro and are licensed under the SIL Open Font License 1.1 (`assets/fonts/OFL.txt`). The glyph outlines are unchanged and have been converted to JSON for this project.
