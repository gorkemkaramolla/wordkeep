# WordKeep

Save the English words and sentences you don't know while reading, with an instant
translation, and review them later. Chrome extension, Manifest V3, no build step.

## Install (developer mode)

1. Open `chrome://extensions`, turn on **Developer mode** (top right).
2. **Load unpacked** → pick this folder.
3. Pin WordKeep from the puzzle-piece menu.

## Use

- Select text on any page → a bubble shows the translation → **Save**.
- Or right-click a selection → **Save to WordKeep**.
- Or press **Alt+Shift+S** (change it at `chrome://extensions/shortcuts`).
- Click the toolbar icon for your recent words; **Open manager** for the full list,
  filters, tags, notes, export/import.

## Translation

Default provider is the free Google Translate web endpoint with MyMemory as a fallback.
Neither needs an API key. Providers live in `shared/providers/` behind one interface,
so an official key-based provider (DeepL, Google Cloud Translation) can be added later.

## Data

Everything is stored in `chrome.storage.local` on this device. Export JSON from the
manager to back up or move between browsers. The export format is versioned
(`schemaVersion`) and imports merge by normalized text, so re-importing never duplicates.

## Layout

```
manifest.json          MV3 manifest
background.js          service worker: message router, context menu, shortcut
content.js             selection bubble (closed Shadow DOM), toast
shared/                storage, translate (provider chain), i18n, util, design tokens
popup/                 toolbar popup
options/               manager + settings page
_locales/{en,tr}       UI strings
icons/                 PNG icons + generator script
```

## Regenerate icons

```
node icons/make-icons.mjs
```
