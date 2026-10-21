// Service worker: message router, context menu, keyboard command.
// Keep it stateless; it is torn down when idle.
import * as store from './shared/storage.js';
import { translate, TranslateError } from './shared/translate.js';
import { clean } from './shared/util.js';

const MENU_ID = 'wk-save';

chrome.runtime.onInstalled.addListener(async () => {
  await store.migrate();
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU_ID,
    title: chrome.i18n.getMessage('ctxSave'),
    contexts: ['selection'],
  });
});

/* ---------- message handlers (content / pages -> SW) ---------- */

const handlers = {
  async GET_SETTINGS() {
    return store.getSettings();
  },

  async TRANSLATE({ text }) {
    const { targetLang, maxChars } = await store.getSettings();
    const t = clean(text);
    if (t.length > maxChars) throw new TranslateError('Selection too long', 'too_long');
    return translate(t, { to: targetLang });
  },

  async EXISTS({ text }) {
    const entry = await store.findByText(text);
    return { exists: !!entry, entry };
  },

  async SAVE(msg, sender) {
    return saveText(msg, sender?.tab);
  },

  async OPEN_OPTIONS() {
    await chrome.runtime.openOptionsPage();
    return true;
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fn = msg && handlers[msg.type];
  if (!fn) return false;
  fn(msg, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => sendResponse({ ok: false, error: e?.message || String(e), code: e?.code }));
  return true;
});

/* ---------- save pipeline ---------- */

async function saveText({ text, translation, context, sourceUrl, sourceTitle }, tab) {
  const t = clean(text);
  if (!t) throw new Error('Empty selection');
  const settings = await store.getSettings();
  if (t.length > settings.maxChars) throw new TranslateError('Selection too long', 'too_long');

  let tr = clean(translation);
  if (!tr) {
    try {
      tr = (await translate(t, { to: settings.targetLang })).translation;
    } catch {
      tr = ''; // never lose the word because the network is down
    }
  }
  return store.upsert({
    text: t,
    translation: tr,
    context,
    sourceUrl: sourceUrl || tab?.url || '',
    sourceTitle: sourceTitle || tab?.title || '',
  });
}

/* ---------- context menu & command (SW -> content) ---------- */

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  const sel = (await askSelection(tab.id, info.frameId)) || { text: info.selectionText, context: '' };
  await saveAndNotify(tab.id, info.frameId, sel);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'save-selection') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  const sel = await askSelection(tab.id);
  if (sel?.text) await saveAndNotify(tab.id, sel.frameId, sel);
});

async function saveAndNotify(tabId, frameId, sel) {
  try {
    const result = await saveText({ text: sel.text, context: sel.context, sourceUrl: sel.sourceUrl, sourceTitle: sel.sourceTitle });
    notify(tabId, frameId, { type: 'SAVED_TOAST', ...result });
  } catch (e) {
    notify(tabId, frameId, { type: 'SAVED_TOAST', error: e?.code || 'error' });
  }
}

function notify(tabId, frameId, message) {
  const opts = typeof frameId === 'number' ? { frameId } : {};
  chrome.tabs.sendMessage(tabId, message, opts).catch(() => {});
}

/**
 * Ask the content script for the live selection (+ context sentence).
 * Falls back to scripting.executeScript on pages where content.js is not present
 * (tabs opened before install, or pages without a content script yet).
 */
async function askSelection(tabId, frameId) {
  const target = typeof frameId === 'number' ? { frameId } : undefined;
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'GET_SELECTION' }, target);
    if (res?.text) return { ...res, frameId };
  } catch {
    /* no receiver in that frame */
  }
  // Search every frame for a non-empty selection.
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const sel = window.getSelection?.();
        const text = sel ? sel.toString().trim() : '';
        return text ? { text, context: '', sourceUrl: location.href, sourceTitle: document.title } : null;
      },
    });
    const hit = results.find((r) => r.result?.text);
    if (hit) return { ...hit.result, frameId: hit.frameId };
  } catch {
    /* restricted page (chrome://, web store) */
  }
  return null;
}
