# Chrome Web Store: privacy practices form

Paste these into the "Privacy practices" tab of the developer dashboard.

## Single purpose
WordKeep translates text the user selects on a web page or in a paused video, and saves
the translations the user chooses, so they can look them up again later.

## Permission justifications

**Host permission `<all_urls>` (and the content scripts on all pages)**
The user can select text on any site they read. The content script shows the translate
button next to the selection and underlines words the user saved earlier. It does not
read or send page content other than the text the user selects. When the user pauses a
video, the visible frame is read on the device to make its text selectable; if the
video's site blocks reading its pixels, a screenshot of the visible tab is used instead.
The frame is not stored and not sent anywhere.

**Host permissions `translate.googleapis.com`, `clients5.google.com`, `api.mymemory.translated.net`**
The service worker sends the selected text to these translation services and receives
the translation.

**storage**
Saved words, their translations, notes, tags and the user's settings are kept in
`chrome.storage.local`. Article mode is remembered per tab in `chrome.storage.session`.

**contextMenus**
Adds "Save to WordKeep" to the right-click menu for selected text.

**activeTab**
Lets the keyboard shortcut and the context menu read the current selection in the tab
the user is acting on.

**scripting**
Reads the selection when the shortcut or context menu is used on a tab that was open
before the extension was installed, and puts the content script into such tabs after an
install or update, so the user does not have to reload them.

**offscreen**
Text recognition (Tesseract, WebAssembly) needs web workers, which a service worker
cannot start. An offscreen document runs it. Reason to give: WORKERS.

**sidePanel**
The toolbar icon opens a side panel with the user's recent words and search.

## Remote code
No. All code is in the package, including the text-recognition engine (WebAssembly,
which is why the CSP has `wasm-unsafe-eval`). No remote scripts, no eval. For video text
that is not English, a language model (data, not code) is downloaded once from
cdn.jsdelivr.net and cached.

## Data usage
- Collected: "Website content" (the text the user selects, sent to the translation
  service to be translated). Saved words and page addresses stay on the device and are
  not collected by the developer.
- Not collected: personally identifiable information, health, financial, authentication,
  personal communications, location, web history, user activity.

Certify all three:
- Data is not sold or transferred to third parties, outside of the approved use cases.
- Data is not used or transferred for purposes unrelated to the single purpose.
- Data is not used or transferred to determine creditworthiness or for lending.

## Privacy policy URL
Host `PRIVACY.md` at a public address and paste the link here.

## Screenshots and promo tile
- `store/screenshots/*.png` (1280x800), written by `pnpm shots`.
- `store/promo-440x280.png`, written by `pnpm promo`.
