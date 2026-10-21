// Service worker: message router, context menu, keyboard command.
// Keep it stateless; it is torn down when idle.
import * as store from './shared/storage.js';
import { translate, TranslateError } from './shared/translate.js';
import { fetchEnrichment } from './shared/enrich.js';
import { dueItems } from './shared/learn/session.js';
import { clean, cleanLines } from './shared/util.js';

const MENU_ID = 'wk-save';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Put content.js into tabs that were open before install/update (their old copy is orphaned). */
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) =>
    tab.id ? chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content.js'] }).catch(() => {}) : null));
}

/** Send to a tab; if nothing answers, inject the content script and try once more. */
async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
      return await chrome.tabs.sendMessage(tabId, message);
    } catch {
      return null;
    }
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const pending = await store.migrate();
  await store.enqueueEnrich(pending);
  processEnrichQueue();
  chrome.alarms.create('wk-badge', { periodInMinutes: 15 });
  refreshBadge();
  injectIntoOpenTabs();
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: '#007aff' });
  chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU_ID,
    title: chrome.i18n.getMessage('ctxSave'),
    contexts: ['selection'],
  });
});

/* ---------- message handlers (content / pages -> SW) ---------- */

/* ---------- article mode (per tab, session only) ---------- */

async function articleTabs() {
  return (await chrome.storage.session.get('articleTabs')).articleTabs || {};
}

async function setArticleMode(tabId, on) {
  const tabs = await articleTabs();
  if (on) tabs[tabId] = true; else delete tabs[tabId];
  await chrome.storage.session.set({ articleTabs: tabs });
  await refreshBadge();
  await sendToTab(tabId, { type: 'ARTICLE_MODE', on });
  return on;
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const tabs = await articleTabs();
  if (tabs[tabId]) { delete tabs[tabId]; await chrome.storage.session.set({ articleTabs: tabs }); }
  const touched = (await chrome.storage.session.get('badgeTabs')).badgeTabs || {};
  if (touched[tabId]) { delete touched[tabId]; await chrome.storage.session.set({ badgeTabs: touched }); }
});

/* ---------- toolbar badge: words due for practice ---------- */

// A tab-specific badge cannot be cleared back to the global one, so tabs that ever showed
// the article-mode dot are remembered and kept in sync with the due count.
async function refreshBadge() {
  const n = dueItems(await store.getAll(), Date.now()).length;
  const text = n ? (n > 99 ? '99+' : String(n)) : '';
  await chrome.action.setBadgeText({ text });
  const article = await articleTabs();
  const touched = (await chrome.storage.session.get('badgeTabs')).badgeTabs || {};
  for (const id of Object.keys(article)) touched[id] = true;
  await chrome.storage.session.set({ badgeTabs: touched });
  await Promise.all(Object.keys(touched).map((id) =>
    chrome.action.setBadgeText({ tabId: Number(id), text: article[id] ? '●' : text }).catch(() => {})));
}

let badgeTimer = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[store.KEYS.entries]) return;
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(refreshBadge, 400);
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('wk-badge', { periodInMinutes: 15 });
  refreshBadge();
  processEnrichQueue();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'wk-badge') refreshBadge();
  if (alarm.name === 'wk-enrich') processEnrichQueue();
});

/* ---------- enrichment queue ---------- */

let enriching = false;
async function processEnrichQueue() {
  if (enriching) return;
  enriching = true;
  try {
    const { targetLang } = await store.getSettings();
    for (let guard = 0; guard < 1000; guard++) {
      const id = await store.peekEnrich();
      if (!id) break;
      const entry = (await store.getAll()).find((e) => e.id === id);
      if (!entry || entry.info || entry.type !== 'word') { await store.dropEnrich(id); continue; }
      try {
        const res = await fetchEnrichment(entry.text, { to: entry.dstLang || targetLang, signal: AbortSignal.timeout(8000) });
        const patch = { info: res.info };
        if (res.detectedLang) patch.srcLang = res.detectedLang;
        if (!entry.translation && res.translation) patch.translation = res.translation;
        await store.update(id, patch, { touch: false });
        await store.dropEnrich(id);
      } catch (e) {
        if (e.status && e.status !== 429 && e.status < 500) { await store.dropEnrich(id); continue; }
        // offline or rate limited: try again later, without hammering the endpoint
        chrome.alarms.create('wk-enrich', { delayInMinutes: e.status === 429 ? 10 : 2 });
        break;
      }
      await sleep(1200);
    }
  } finally {
    enriching = false;
  }
}

const handlers = {
  async GET_SETTINGS(_msg, sender) {
    const settings = await store.getSettings();
    const tabId = sender?.tab?.id;
    const articleMode = typeof tabId === 'number' ? !!(await articleTabs())[tabId] : false;
    return { ...settings, articleMode };
  },

  async GET_TAB_STATE() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return { tabId: null, supported: false, articleMode: false };
    const supported = /^(https?|file):/.test(tab.url || tab.pendingUrl || '');
    return { tabId: tab.id, supported, articleMode: !!(await articleTabs())[tab.id] };
  },

  async SET_ARTICLE_MODE({ tabId, on }) {
    if (typeof tabId !== 'number') {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = tab?.id;
    }
    if (typeof tabId !== 'number') throw new Error('No tab');
    return setArticleMode(tabId, !!on);
  },

  async TRANSLATE({ text }) {
    const { targetLang, secondaryLang, maxChars } = await store.getSettings();
    const t = cleanLines(text); // a selection across list items / paragraphs arrives one block per line
    if (t.length > maxChars) throw new TranslateError('Selection too long', 'too_long');
    return translate(t, { to: targetLang, secondary: secondaryLang });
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

async function saveText({ text, translation, context, sourceUrl, sourceTitle, srcLang, dstLang }, tab) {
  const t = clean(text);
  if (!t) throw new Error('Empty selection');
  const settings = await store.getSettings();
  if (t.length > settings.maxChars) throw new TranslateError('Selection too long', 'too_long');

  let tr = clean(translation);
  if (!tr) {
    try {
      const r = await translate(t, { to: settings.targetLang, secondary: settings.secondaryLang });
      tr = r.translation;
      srcLang = srcLang || r.detectedLang;
      dstLang = dstLang || r.to;
    } catch {
      tr = ''; // never lose the word because the network is down
    }
  }
  const result = await store.upsert({
    text: t,
    translation: tr,
    context,
    srcLang,
    dstLang,
    sourceUrl: sourceUrl || tab?.url || '',
    sourceTitle: sourceTitle || tab?.title || '',
  });
  if (!result.deduped && result.entry.type === 'word') {
    await store.enqueueEnrich([result.entry.id]);
    processEnrichQueue();
  } else if (result.deduped && result.entry.srs) {
    // looked it up again while reading: it was not as known as the schedule thought
    result.entry = (await store.markDueNow(result.entry.id)) || result.entry;
  }
  return result;
}

/* ---------- context menu & command (SW -> content) ---------- */

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  const sel = (await askSelection(tab.id, info.frameId)) || { text: info.selectionText, context: '' };
  await saveAndNotify(tab.id, info.frameId, sel);
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (command === 'toggle-article-mode') {
    await setArticleMode(tab.id, !(await articleTabs())[tab.id]);
    return;
  }
  if (command !== 'save-selection') return;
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
