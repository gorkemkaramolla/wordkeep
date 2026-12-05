# WordKeep privacy

- WordKeep stores the text you save, its translation, your notes and tags, and the
  page URL/title it came from, locally in your browser (`chrome.storage.local`).
- The only data that leaves your device is the text you select for translation,
  which is sent to the translation provider (Google Translate or MyMemory) to get
  the translation back.
- When you pause a video, WordKeep reads that one frame (from the video, or from a
  screenshot of the visible tab when the video's site does not allow reading its pixels)
  and recognizes the text on your device. The frame is not stored and is not sent
  anywhere. For text that is not English, the recognition model for that language is
  downloaded once from cdn.jsdelivr.net, which therefore sees which language model was
  requested (not the frame or the text).
- WordKeep has no accounts, no analytics, no tracking, and no server of its own.
- You can export or delete all of your data at any time from the manager page.
