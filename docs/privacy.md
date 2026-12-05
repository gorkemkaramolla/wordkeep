# WordKeep privacy policy

Last updated: 5 December 2026

WordKeep is a browser extension that translates text you select and saves the words
and sentences you choose to keep.

## What is stored, and where

- The text you save, its translation, your notes and tags, the sentence around it, and
  the address and title of the page it came from.
- Your settings.

All of it is stored locally in your browser (`chrome.storage.local`). WordKeep has no
server of its own, so none of it is sent to the developer.

## What leaves your device

- The text you select for translation is sent to Google Translate. If Google does not
  answer, it is sent to MyMemory (translated.net) instead. Only the selected text and
  the language pair are sent, to get the translation back.

- When you pause a video, WordKeep reads that one frame (from the video, or from a
  screenshot of the visible tab when the video's site does not allow reading its pixels)
  and recognizes the text on your device. The frame is not stored and is not sent
  anywhere. For text that is not English, the recognition model for that language is
  downloaded once from cdn.jsdelivr.net, which therefore sees which language model was
  requested (not the frame or the text).

Nothing else leaves your device. The page address, your saved words, notes and tags are
never sent anywhere.

## What WordKeep does not do

- No accounts, no analytics, no advertising, no tracking.
- Your data is not sold or shared with anyone.
- WordKeep reads the page only to find your selection and to underline words you saved.

## Your control

Export or delete all of your data at any time from the manager page. Removing the
extension deletes everything it stored.

## Contact

Open an issue at https://github.com/gorkemkaramolla/wordkeep/issues.
