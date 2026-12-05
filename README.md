<p align="center"><img src="store/promo-440x280.png" width="440" alt="WordKeep: translate as you read, keep the words"></p>

# WordKeep

Translate any text as you read, even inside paused videos, and keep the translations.
Chrome extension, Manifest V3, no build step, no account, no analytics.

[Website](https://gorkemkaramolla.github.io/wordkeep/) ·
[Privacy policy](https://gorkemkaramolla.github.io/wordkeep/privacy.html) ·
[Report a problem](https://github.com/gorkemkaramolla/wordkeep/issues)

| Translate in place | Your word list |
| --- | --- |
| ![Translation card over an article](store/screenshots/1-translate.png) | ![Saved words as a glossary](store/screenshots/3-word-list.png) |

## Install (developer mode)

1. Run `pnpm install`. It copies the OCR engine for video text into `extension/vendor/`
   (not committed: about 7.5 MB of WASM and the English model).
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. **Load unpacked** → pick the `extension/` folder.
4. Pin WordKeep from the puzzle-piece menu.

## Use

- Select text on any page → a small **W** button appears where the selection ended
  (works for backward selections and right-to-left scripts) → press it to see the
  translation → press the **W+** button to save. Single words also list alternative senses.
- The card takes the page's background, accent color and font so it reads as part of the
  page, and it steps aside from other selection bubbles (such as "Ask ChatGPT").
  Both behaviours can be turned off in Settings.
- **Article mode** (switch in the side panel, or **Alt+Shift+A**) makes every selection on
  that page translate instantly, without the button. The toolbar icon shows a dot while it is on.
- Right-click a selection → **Save to WordKeep**, or press **Alt+Shift+S** to save silently.
- Click the toolbar icon to open the **side panel** with your recent words and search;
  **Open manager** gives the full table with filters, tags, notes, export/import.
- Saved words are **marked on the pages you read** with a dotted underline; hover one to see
  its meaning and the sentence you saved it from. Words you mark as known are no longer
  marked. Code, text fields and editors are left alone. Turn it off in Settings.
- **Text in videos**: pause a video and its text becomes selectable within a few seconds.
  WordKeep reads the frame with on-device OCR (Tesseract) and lays invisible text over the
  words in the picture, so slides and burned-in captions work like page text, in fullscreen
  too. Any language: the English model ships with the extension; for other languages the
  frame is read once to find the language (or script) and again with that language's model,
  downloaded once (~2 MB) and cached. The small button on the picture hides or brings back
  the text. Playing or seeking clears it. Videos with DRM (Netflix and similar) show a black
  frame to extensions and cannot be read.
- If the selected text is already in your target language it is translated into the
  secondary language instead (the target defaults to your browser's language), so you can look up words in
  your own language too.

## Translation

Providers run as a staggered race: the free Google Translate web endpoint first, a second
Google endpoint after 1.5 s or on failure, then MyMemory. None needs an API key. Providers live in `shared/providers/` behind one interface,
so an official key-based provider (DeepL, Google Cloud Translation) can be added later.

## Data

Everything is stored in `chrome.storage.local` on this device. Export JSON from the
manager to back up or move between browsers. The export format is versioned
(`schemaVersion`) and imports merge by normalized text, so re-importing never duplicates.

## Layout

```
extension/             what you load unpacked / zip for the Web Store
  manifest.json        MV3 manifest
  background.js        service worker: message router, context menu, shortcut
  content.js           selection trigger + translation card (Shadow DOM), toast
  highlight.js         marks saved words on pages, meaning on hover (top frame)
  videotext.js         "Select text" on paused videos: OCR text layer over the frame
  offscreen/           offscreen document that runs Tesseract (workers need a page)
  vendor/tesseract/    OCR engine and model, copied by scripts/vendor-ocr.mjs
  shared/              storage, translate (provider chain), word forms, i18n, util, design tokens
  panel/               side panel (opens from the toolbar icon)
  options/             manager and settings page
  _locales/{en,tr}     UI strings
  icons/               PNG icons
scripts/make-icons.mjs icon generator
scripts/make-promo.mjs Web Store promo tile (store/promo-440x280.png)
store/                 Web Store listing text, permission notes, screenshots
scripts/vendor-ocr.mjs copies Tesseract from node_modules (runs on pnpm install)
test/unit/             node:test unit tests for word-form matching
test/e2e.mjs           Playwright: selection, card, panel, manager
test/highlight.e2e.mjs Playwright: marks, hover meaning
test/videotext.e2e.mjs Playwright: OCR on paused videos, both frame paths, 4 languages
```

## Test

```
pnpm install
pnpm test:unit       # word-form matching, under a second
pnpm test:e2e        # drives the real extension in Chromium, ~3 min
```

Screenshots land in `test/screenshots/`. `pnpm shots` writes the 1280x800 ones for the
Web Store to `store/screenshots/`.

## Release

```
pnpm zip             # wordkeep-<version>.zip from extension/
```

Listing text and permission notes are in `store/`.

## Regenerate icons

```
pnpm icons
```

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Copyright © 2026 gorkemkaramolla. All rights reserved. The source is public so you can
read what the extension does; it is not licensed for copying, redistribution or sale.
See [LICENSE](LICENSE). Bundled third-party software is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
