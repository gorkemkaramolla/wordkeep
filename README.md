# WordKeep

Save the English words and sentences you don't know while reading, with an instant
translation, and review them later. Chrome extension, Manifest V3, no build step.

## Install (developer mode)

1. Open `chrome://extensions`, turn on **Developer mode** (top right).
2. **Load unpacked** → pick this folder.
3. Pin WordKeep from the puzzle-piece menu.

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
- If the selected text is already in your target language it is translated into the
  secondary language instead (default: Turkish → English), so you can look up words in
  your own language too.

## Learn what you saved

Each saved word keeps the sentence you found it in, and is enriched in the background with
its base form, pronunciation, definition and dictionary examples. A memory model (FSRS-5)
tracks how well you know each word; looking a word up again marks it as not yet known.
Words can be exported to Anki. The design is in [docs/LEARNING.md](docs/LEARNING.md).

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
  shared/              storage, translate (provider chain), i18n, util, design tokens
  panel/               side panel (opens from the toolbar icon)
  options/             manager and settings page
  shared/learn/        FSRS memory model and due-item helpers (pure, unit tested)
  _locales/{en,tr}     UI strings
  icons/               PNG icons
scripts/make-icons.mjs icon generator
test/unit/             node:test unit tests for the memory model and enrichment
test/e2e.mjs           Playwright: selection, card, panel, manager
```

## Test

```
pnpm install
pnpm test:unit       # memory model and enrichment, under a second
pnpm test:e2e        # drives the real extension in Chromium, ~4 min
```

Screenshots land in `test/screenshots/`.

## Regenerate icons

```
pnpm icons
```
