// Service worker: message router, context menu, keyboard command.
// Keep it stateless; it is torn down when idle.
import * as store from './shared/storage.js';
import { translate, TranslateError } from './shared/translate.js';
import { fetchEnrichment } from './shared/enrich.js';
import { clean, cleanLines, truncate, uuid } from './shared/util.js';
import { createScheduler, GRADE } from './shared/learn/fsrs.js';
import { formsOf } from './shared/learn/forms.js';
import { modelForLang, modelForScript } from './shared/ocrlang.js';
import { passEligible, peekCounts } from './shared/learn/session.js';

const MENU_ID = 'wk-save';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Put the content scripts into tabs that were open before install/update (their old copy is orphaned). */
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => (tab.id ? injectInto(tab.id) : null)));
}

// same split as the manifest: the selection UI in every frame, highlights in the top frame only
const injectInto = (tabId) => Promise.all([
  chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js', 'videotext.js'] }).catch(() => {}),
  chrome.scripting.executeScript({ target: { tabId }, files: ['highlight.js'] }).catch(() => {}),
]);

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
  chrome.alarms.clear('wk-badge'); // the due-count badge went away with the practice screen
  chrome.action.setBadgeText({ text: '' });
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
  await chrome.action.setBadgeText({ tabId, text: on ? '●' : '' }).catch(() => {});
  await sendToTab(tabId, { type: 'ARTICLE_MODE', on });
  return on;
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const tabs = await articleTabs();
  if (tabs[tabId]) { delete tabs[tabId]; await chrome.storage.session.set({ articleTabs: tabs }); }
});

chrome.runtime.onStartup.addListener(() => {
  processEnrichQueue();
});

chrome.alarms.onAlarm.addListener((alarm) => {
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

  /** What highlight.js looks for on a page: compact, without enrichment or history. */
  async GET_LEXICON() {
    const [settings, all] = await Promise.all([store.getSettings(), store.getAll()]);
    if (!settings.highlightSaved) return [];
    const now = Date.now();
    return all
      .filter((e) => e.type === 'word' && e.status !== 'known' && e.translation)
      .map((e) => ({
        id: e.id,
        text: e.text,
        tr: truncate(e.translation, 160),
        ctx: truncate(e.context || '', 280),
        forms: formsOf(e),
        due: passEligible(e, now),
      }));
  },

  /** A review observed while reading: `peek` (looked at the meaning) or `pass` (read past it). */
  async REVIEW({ id, kind }) {
    const e = (await store.getAll()).find((x) => x.id === id);
    const now = Date.now();
    if (!e || !(kind === 'peek' ? peekCounts(e, now) : kind === 'pass' && passEligible(e, now))) return { recorded: false };
    const { retention } = await store.getSettings();
    const fsrs = createScheduler({ retention });
    // a peek is a lapse; reading past it is weak evidence, so the interval grows cautiously
    const grade = kind === 'peek' ? GRADE.AGAIN : GRADE.HARD;
    const srs = fsrs.review(e.srs, grade, now, e.id);
    await store.recordReviews([{ entryId: e.id, srs, grade, kind, ms: 0, r: fsrs.currentR(e.srs, now), isNew: !e.srs, correct: grade > GRADE.AGAIN }], now);
    return { recorded: true, srs };
  },

  /** Text in a paused video frame. No image: the frame is read from a screenshot of the tab. */
  async VIDEO_OCR({ image, crop, vw }, sender) {
    if (!image) {
      if (!sender.tab || sender.frameId !== 0) throw new Error('no frame');
      image = await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' });
    }
    await ensureOcrDocument();
    return readFrame({ image, crop, vw });
  },

  async OPEN_OPTIONS() {
    await chrome.runtime.openOptionsPage();
    return true;
  },
};

const ocr = async (msg) => {
  const res = await chrome.runtime.sendMessage(msg);
  if (!res?.ok) throw new Error(res?.error || 'ocr failed');
  return res.data;
};

/**
 * Read a frame in whatever language it is written in. The bundled English model reads any
 * Latin-script text well enough to name its language; other scripts come out as low-confidence
 * noise, so their script is detected instead. Then the frame is read again with that
 * language's model (downloaded once). A failed second pass keeps the first result.
 */
async function readFrame(frame) {
  const job = uuid();
  let best = await ocr({ type: 'OCR_RUN', job, ...frame, model: 'eng' });
  let model = 'eng';
  try {
    let next = null;
    if (best.confidence >= 60) next = await detectModel(best.text);
    else if (best.words >= 3) next = modelForScript((await ocr({ type: 'OCR_SCRIPT', job })).script);
    for (let pass = 0; next && next !== model && pass < 2; pass++) {
      const r = await ocr({ type: 'OCR_RUN', job, model: next });
      if (!r.paragraphs.length) break;
      best = r;
      model = next;
      next = await detectModel(r.text); // e.g. a Cyrillic frame read as Russian turns out to be Ukrainian
    }
  } catch (e) {
    console.warn('[WordKeep] video text: language pass failed', e);
  }
  return { paragraphs: best.paragraphs, model };
}

async function detectModel(text) {
  if (text.replace(/\s/g, '').length < 12) return null; // too little text to tell
  const { isReliable, languages } = await chrome.i18n.detectLanguage(text);
  const top = languages?.[0];
  return top && (isReliable || top.percentage >= 70) ? modelForLang(top.language) : null;
}

async function ensureOcrDocument() {
  if (await chrome.offscreen.hasDocument()) return;
  try {
    await chrome.offscreen.createDocument({ url: 'offscreen/ocr.html', reasons: ['WORKERS'], justification: 'Read text in paused video frames' });
  } catch (e) {
    if (!/single offscreen/i.test(e?.message || '')) throw e; // a parallel call created it first
  }
}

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
