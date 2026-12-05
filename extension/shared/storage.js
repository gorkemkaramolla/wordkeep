// Single source of truth for persisted data. Used by the service worker and the
// extension pages directly (they share chrome.storage.local).
import { uuid, clean, normalize, classify, parseTags } from './util.js';

export const KEYS = Object.freeze({
  entries: 'wk_entries',
  settings: 'wk_settings',
  meta: 'wk_meta',
});
export const SCHEMA_VERSION = 2;

// translate into the language the browser is shown in; 'zh-TW' keeps its region, others do not
const UI_LANG = (() => {
  const ui = chrome.i18n?.getUILanguage?.() || 'en';
  if (/^zh\b/i.test(ui)) return /tw|hk|hant/i.test(ui) ? 'zh-TW' : 'zh-CN';
  return ui.split('-')[0].toLowerCase();
})();

export const DEFAULT_SETTINGS = Object.freeze({
  targetLang: UI_LANG,
  secondaryLang: UI_LANG === 'en' ? 'es' : 'en', // used when the selection is already in targetLang
  bubbleEnabled: true,
  adaptiveTheme: true, // card takes the page's background, accent and font
  autoTranslate: false, // false: show a trigger button; true: open the card instantly everywhere
  highlightSaved: true, // mark saved words on the pages you read
  maxChars: 500,
});

const area = chrome.storage.local;
const get = async (key) => (await area.get(key))[key];
const set = (obj) => area.set(obj);

// Serialize read-modify-write cycles within this JS context.
let queue = Promise.resolve();
const serialized = (fn) => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

/* ---------- settings ---------- */

export async function getSettings() {
  const s = (await get(KEYS.settings)) || {};
  return { ...DEFAULT_SETTINGS, ...s };
}

export async function setSettings(patch) {
  return serialized(async () => {
    const next = { ...(await getSettings()), ...patch };
    await set({ [KEYS.settings]: next });
    return next;
  });
}

/* ---------- entries ---------- */

export async function getAll() {
  const list = await get(KEYS.entries);
  return Array.isArray(list) ? list : [];
}

export async function getRecent(n = 10) {
  const all = await getAll();
  return all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, n);
}

export async function findByText(text) {
  const key = normalize(text);
  if (!key) return null;
  return (await getAll()).find((e) => e.normalized === key) || null;
}

export function makeEntry(input) {
  const text = clean(input.text);
  const now = Date.now();
  return {
    id: uuid(),
    text,
    normalized: normalize(text),
    translation: clean(input.translation),
    note: clean(input.note),
    tags: Array.isArray(input.tags) ? parseTags(input.tags.join(',')) : parseTags(input.tags),
    sourceUrl: String(input.sourceUrl || ''),
    sourceTitle: clean(input.sourceTitle).slice(0, 200),
    context: clean(input.context).slice(0, 300),
    type: classify(text),
    status: input.status === 'known' ? 'known' : 'learning',
    seenCount: 1,
    createdAt: now,
    updatedAt: now,
    srcLang: String(input.srcLang || ''),
    dstLang: String(input.dstLang || ''),
    info: null,
    srs: null,
  };
}

/**
 * Insert or bump. Returns { entry, deduped }.
 * On a duplicate: seenCount++, updatedAt, fill blank translation/context if we now have one.
 */
export async function upsert(input) {
  return serialized(async () => {
    const all = await getAll();
    const key = normalize(input.text);
    if (!key) throw new Error('Empty text');
    const idx = all.findIndex((e) => e.normalized === key);
    if (idx !== -1) {
      const cur = all[idx];
      const entry = {
        ...cur,
        seenCount: (cur.seenCount || 1) + 1,
        updatedAt: Date.now(),
        translation: cur.translation || clean(input.translation),
        context: cur.context || clean(input.context).slice(0, 300),
        sourceUrl: cur.sourceUrl || String(input.sourceUrl || ''),
        sourceTitle: cur.sourceTitle || clean(input.sourceTitle).slice(0, 200),
        srcLang: cur.srcLang || String(input.srcLang || ''),
        dstLang: cur.dstLang || String(input.dstLang || ''),
      };
      all[idx] = entry;
      await set({ [KEYS.entries]: all });
      return { entry, deduped: true };
    }
    const entry = makeEntry(input);
    all.push(entry);
    await set({ [KEYS.entries]: all });
    return { entry, deduped: false };
  });
}

/** touch: false keeps updatedAt, so the edit does not reorder the recent list. */
export async function update(id, patch, { touch = true } = {}) {
  return serialized(async () => {
    const all = await getAll();
    const idx = all.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const cur = all[idx];
    const next = { ...cur, ...patch, id, updatedAt: touch ? Date.now() : cur.updatedAt };
    if (patch.text != null) {
      next.text = clean(patch.text);
      next.normalized = normalize(next.text);
      next.type = classify(next.text);
    }
    if (patch.tags != null) next.tags = Array.isArray(patch.tags) ? parseTags(patch.tags.join(',')) : parseTags(patch.tags);
    if (patch.translation != null) next.translation = clean(patch.translation);
    if (patch.note != null) next.note = clean(patch.note);
    all[idx] = next;
    await set({ [KEYS.entries]: all });
    return next;
  });
}

export async function remove(ids) {
  const drop = new Set(Array.isArray(ids) ? ids : [ids]);
  return serialized(async () => {
    const all = await getAll();
    const kept = all.filter((e) => !drop.has(e.id));
    await set({ [KEYS.entries]: kept });
    return all.length - kept.length;
  });
}

export async function clearAll() {
  return serialized(() => set({ [KEYS.entries]: [] }));
}

export async function search(q) {
  const needle = normalize(q);
  const all = await getAll();
  if (!needle) return all;
  return all.filter(
    (e) =>
      e.normalized.includes(needle) ||
      normalize(e.translation).includes(needle) ||
      normalize(e.note).includes(needle) ||
      e.tags.some((t) => t.includes(needle)),
  );
}

/* ---------- import / export ---------- */

export async function exportJSON() {
  return {
    app: 'wordkeep',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    entries: await getAll(),
  };
}

export function isExportFile(obj) {
  return !!obj && typeof obj === 'object' && Array.isArray(obj.entries) && obj.entries.every((e) => e && typeof e.text === 'string');
}

/** Merge by normalized text; keeps the richer record. Returns { added, merged }. */
export async function importJSON(obj) {
  if (!isExportFile(obj)) throw new Error('invalid');
  return serialized(async () => {
    const all = await getAll();
    const byKey = new Map(all.map((e) => [e.normalized, e]));
    let added = 0, merged = 0;
    for (const raw of obj.entries) {
      const key = normalize(raw.text);
      if (!key) continue;
      const incoming = { ...makeEntry(raw), ...pickKnownFields(raw), normalized: key };
      const cur = byKey.get(key);
      if (!cur) {
        byKey.set(key, incoming);
        added++;
      } else {
        byKey.set(key, {
          ...cur,
          translation: cur.translation || incoming.translation,
          note: cur.note || incoming.note,
          context: cur.context || incoming.context,
          tags: [...new Set([...cur.tags, ...incoming.tags])],
          seenCount: Math.max(cur.seenCount || 1, incoming.seenCount || 1),
          createdAt: Math.min(cur.createdAt, incoming.createdAt || cur.createdAt),
          updatedAt: Date.now(),
        });
        merged++;
      }
    }
    await set({ [KEYS.entries]: [...byKey.values()] });
    return { added, merged };
  });
}

function pickKnownFields(raw) {
  const out = {};
  if (typeof raw.id === 'string') out.id = raw.id;
  if (typeof raw.seenCount === 'number') out.seenCount = raw.seenCount;
  if (typeof raw.createdAt === 'number') out.createdAt = raw.createdAt;
  if (typeof raw.updatedAt === 'number') out.updatedAt = raw.updatedAt;
  if (raw.status === 'known' || raw.status === 'learning') out.status = raw.status;
  if (raw.srs && typeof raw.srs === 'object') out.srs = raw.srs;
  if (raw.info && typeof raw.info === 'object') out.info = raw.info;
  if (typeof raw.srcLang === 'string') out.srcLang = raw.srcLang;
  if (typeof raw.dstLang === 'string') out.dstLang = raw.dstLang;
  return out;
}

/* ---------- migrations ---------- */

/** Cheap guess used only when no detection is available (old entries). */
function guessLang(text) {
  if (/[çğıöşüİ]/i.test(text)) return 'tr';
  if (/[\u0600-\u06ff]/.test(text)) return 'ar';
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru';
  return 'en';
}

export async function migrate() {
  return serialized(async () => {
    const meta = (await get(KEYS.meta)) || {};
    const from = meta.schemaVersion || 0;
    const settings = await getSettings();
    let all = await getAll();
    if (from < 2) {
      // v1 -> v2: languages recorded per entry
      all = all.map((e) => {
        const srcLang = e.srcLang || guessLang(e.text);
        const dstLang = e.dstLang || (srcLang === settings.targetLang ? settings.secondaryLang : settings.targetLang);
        return { ...e, srcLang, dstLang, info: e.info ?? null, srs: e.srs && typeof e.srs.s === 'number' ? e.srs : null };
      });
    }
    if (from < SCHEMA_VERSION) {
      await set({ [KEYS.meta]: { schemaVersion: SCHEMA_VERSION }, [KEYS.settings]: settings, [KEYS.entries]: all });
    }
  });
}

/* ---------- change subscription ---------- */

export function onEntriesChanged(cb) {
  const handler = (changes, areaName) => {
    if (areaName === 'local' && changes[KEYS.entries]) cb(changes[KEYS.entries].newValue || []);
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export function onSettingsChanged(cb) {
  const handler = (changes, areaName) => {
    if (areaName === 'local' && changes[KEYS.settings]) cb({ ...DEFAULT_SETTINGS, ...(changes[KEYS.settings].newValue || {}) });
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
