// Single source of truth for persisted data. Used by the service worker and the
// extension pages directly (they share chrome.storage.local).
import { uuid, clean, normalize, classify, parseTags } from './util.js';

export const KEYS = Object.freeze({ entries: 'wk_entries', settings: 'wk_settings', meta: 'wk_meta' });
export const SCHEMA_VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
  targetLang: 'tr',
  secondaryLang: 'en', // used when the selection is already in targetLang
  bubbleEnabled: true,
  adaptiveTheme: true, // card takes the page's background, accent and font
  autoTranslate: false, // false: show a trigger button; true: open the card instantly everywhere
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

export async function update(id, patch) {
  return serialized(async () => {
    const all = await getAll();
    const idx = all.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const cur = all[idx];
    const next = { ...cur, ...patch, id, updatedAt: Date.now() };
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
  return out;
}

/* ---------- migrations ---------- */

export async function migrate() {
  const meta = (await get(KEYS.meta)) || {};
  const from = meta.schemaVersion || 0;
  if (from >= SCHEMA_VERSION) return;
  // v0 -> v1: nothing to transform yet; seed defaults.
  await set({
    [KEYS.meta]: { schemaVersion: SCHEMA_VERSION },
    [KEYS.settings]: await getSettings(),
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
