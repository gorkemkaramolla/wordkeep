# WordKeep

Save the English words and sentences you don't know while reading, with an instant
translation, and review them later. Chrome extension, Manifest V3, no build step.

## Install (developer mode)

1. Open `chrome://extensions`, turn on **Developer mode** (top right).
2. **Load unpacked** → pick this folder.
3. Pin WordKeep from the puzzle-piece menu.

## Use

- Select text on any page → a small **W** button appears at the end of the selection →
  press it to see the translation → **Save**.
- **Article mode** (switch in the side panel, or **Alt+Shift+A**) makes every selection on
  that page translate instantly, without the button. The toolbar icon shows a dot while it is on.
- Right-click a selection → **Save to WordKeep**, or press **Alt+Shift+S** to save silently.
- Click the toolbar icon to open the **side panel** with your recent words and search;
  **Open manager** gives the full table with filters, tags, notes, export/import.
- If the selected text is already in your target language it is translated into the
  secondary language instead (default: Turkish → English), so you can look up words in
  your own language too.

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
content.js             selection trigger + translation card (Shadow DOM), toast
shared/                storage, translate (provider chain), i18n, util, design tokens
panel/                 side panel (opens from the toolbar icon)
options/               manager + settings page
_locales/{en,tr}       UI strings
icons/                 PNG icons + generator script
```

## Regenerate icons

```
node icons/make-icons.mjs
```
