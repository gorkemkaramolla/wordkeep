import * as store from '../shared/storage.js';
import { t, localizeDocument, uiLocale } from '../shared/i18n.js';
import { formatDate, toCsv, truncate, relativeFuture } from '../shared/util.js';
import { stageOf } from '../shared/learn/fsrs.js';
import { renderProgress } from './progress.js';

localizeDocument();

const $ = (id) => document.getElementById(id);
const locale = uiLocale();

const ICONS = {
  edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
  translate: '<svg viewBox="0 0 24 24"><path d="M5 8h10M9 4v4M7 20l5-12 5 12M9 16h6"/></svg>',
  reset: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
};

/* ---------- languages (curated; Google supports all of these) ---------- */
const LANGS = [
  ['tr', 'Türkçe'], ['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['it', 'Italiano'],
  ['pt', 'Português'], ['nl', 'Nederlands'], ['ru', 'Русский'], ['uk', 'Українська'], ['pl', 'Polski'], ['cs', 'Čeština'],
  ['ro', 'Română'], ['el', 'Ελληνικά'], ['sv', 'Svenska'], ['da', 'Dansk'], ['nb', 'Norsk'], ['fi', 'Suomi'],
  ['hu', 'Magyar'], ['bg', 'Български'], ['sr', 'Српски'], ['hr', 'Hrvatski'], ['az', 'Azərbaycan'], ['kk', 'Қазақ'],
  ['ar', 'العربية'], ['fa', 'فارسی'], ['he', 'עברית'], ['hi', 'हिन्दी'], ['bn', 'বাংলা'], ['ur', 'اردو'], ['id', 'Bahasa Indonesia'],
  ['ms', 'Bahasa Melayu'], ['vi', 'Tiếng Việt'], ['th', 'ไทย'], ['ja', '日本語'], ['ko', '한국어'], ['zh-CN', '中文 (简体)'], ['zh-TW', '中文 (繁體)'],
];

/* ---------- state ---------- */
let all = [];
const selected = new Set();
let editingId = null;

/** Segmented control: exposes .value and fires 'input' like a form control. */
function segmented(el) {
  const buttons = [...el.querySelectorAll('button')];
  const api = {
    el,
    get value() { return el.dataset.value || ''; },
    set value(v) { el.dataset.value = v; buttons.forEach((b) => { const on = b.dataset.value === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }); },
    addEventListener: (type, fn) => el.addEventListener(type, fn),
  };
  buttons.forEach((b) => b.addEventListener('click', () => { if (api.value === b.dataset.value) return; api.value = b.dataset.value; el.dispatchEvent(new Event('input')); }));
  api.value = '';
  return api;
}

const els = {
  q: $('q'), fType: segmented($('f-type')), fStage: $('f-stage'), fTag: $('f-tag'), sort: $('sort'),
  rows: $('rows'), empty: $('empty'), noResults: $('no-results'), foot: $('foot'), navCount: $('nav-count'),
  bulk: $('bulk'), bulkCount: $('bulk-count'), checkAll: $('check-all'),
};

/* ---------- tabs ---------- */
function showTab(name) {
  for (const b of document.querySelectorAll('.nav-item')) b.classList.toggle('active', b.dataset.tab === name);
  for (const tab of ['manager', 'progress', 'settings']) $(`panel-${tab}`).hidden = name !== tab;
  history.replaceState(null, '', name === 'manager' ? '#' : `#${name}`);
  if (name === 'progress') renderProgress(all, stats, currentSettings);
}
for (const b of document.querySelectorAll('.nav-item')) b.addEventListener('click', () => showTab(b.dataset.tab));
const initialTab = ['settings', 'progress'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'manager';
let stats = { days: {} };
let currentSettings = { newPerDay: 8 };

/* ---------- filtering ---------- */
function visibleEntries() {
  const q = els.q.value.trim().toLowerCase();
  const type = els.fType.value, stage = els.fStage.value, tag = els.fTag.value;
  const now = Date.now();
  const stageMatch = (e) => {
    if (!stage) return true;
    if (stage === 'known') return e.status === 'known';
    if (e.status === 'known') return false;
    if (stage === 'due') return !!e.srs && e.srs.due <= now && !!e.translation;
    return stageOf(e.srs) === stage;
  };
  let items = all.filter((e) =>
    (!type || e.type === type) &&
    stageMatch(e) &&
    (!tag || e.tags.includes(tag)) &&
    (!q || e.normalized.includes(q) || e.translation.toLowerCase().includes(q) || e.note.toLowerCase().includes(q) || e.tags.some((x) => x.includes(q))));
  switch (els.sort.value) {
    case 'oldest': items.sort((a, b) => a.createdAt - b.createdAt); break;
    case 'alpha': items.sort((a, b) => a.normalized.localeCompare(b.normalized, locale)); break;
    case 'seen': items.sort((a, b) => (b.seenCount - a.seenCount) || (b.updatedAt - a.updatedAt)); break;
    default: items.sort((a, b) => b.createdAt - a.createdAt);
  }
  return items;
}

function refreshTagFilter() {
  const cur = els.fTag.value;
  const tags = [...new Set(all.flatMap((e) => e.tags))].sort((a, b) => a.localeCompare(b, locale));
  els.fTag.replaceChildren(option('', t('allTags')), ...tags.map((x) => option(x, x)));
  els.fTag.value = tags.includes(cur) ? cur : '';
  els.fTag.hidden = tags.length === 0;
}
function option(value, label) {
  const o = document.createElement('option'); o.value = value; o.textContent = label; return o;
}

/* ---------- render ---------- */
function render() {
  const items = visibleEntries();
  els.navCount.textContent = all.length || '';
  els.empty.hidden = all.length > 0;
  els.noResults.hidden = !(all.length > 0 && items.length === 0);
  $('head').hidden = items.length === 0;
  els.foot.textContent = all.length ? t('entriesCount', items.length === all.length ? all.length : `${items.length} / ${all.length}`) : '';

  for (const id of selected) if (!all.some((e) => e.id === id)) selected.delete(id);
  els.bulk.hidden = selected.size === 0;
  els.bulkCount.textContent = t('selectedCount', selected.size);
  const visIds = items.map((e) => e.id);
  const selVisible = visIds.filter((id) => selected.has(id)).length;
  els.checkAll.checked = visIds.length > 0 && selVisible === visIds.length;
  els.checkAll.indeterminate = selVisible > 0 && selVisible < visIds.length;

  const frag = document.createDocumentFragment();
  for (const e of items) frag.append(e.id === editingId ? editRow(e) : viewRow(e));
  els.rows.replaceChildren(frag);
}

function cell(cls, ...children) {
  const c = document.createElement('div');
  c.className = cls;
  c.append(...children.filter((x) => x != null));
  return c;
}
function iconBtn(icon, label, cls = '') {
  const b = document.createElement('button');
  b.className = `icon-btn ${cls}`.trim();
  b.innerHTML = ICONS[icon];
  b.title = label; b.setAttribute('aria-label', label);
  return b;
}
function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }

function viewRow(e) {
  const row = document.createElement('div');
  row.className = 'row';
  row.dataset.id = e.id;
  row.setAttribute('role', 'listitem');
  if (selected.has(e.id)) row.classList.add('selected');

  const cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'checkbox'; cb.checked = selected.has(e.id);
  cb.addEventListener('change', () => { cb.checked ? selected.add(e.id) : selected.delete(e.id); render(); });

  // text + context
  const textBody = document.createElement('span'); textBody.className = 'body'; textBody.textContent = e.text;
  const textCell = cell('c-text', textBody);
  if (e.seenCount > 1) { const s = document.createElement('span'); s.className = 'seen'; s.textContent = `${e.seenCount}×`; textBody.append(s); }
  if (e.context && e.context !== e.text) {
    const ctx = document.createElement('span'); ctx.className = 'ctx'; ctx.title = e.context;
    const i = e.context.indexOf(e.text);
    if (i >= 0) {
      const m = document.createElement('mark'); m.textContent = e.text;
      ctx.append(e.context.slice(0, i), m, e.context.slice(i + e.text.length));
    } else ctx.textContent = e.context;
    textCell.append(ctx);
  }

  // translation
  const trCell = cell('c-tr');
  if (e.translation) { const b = document.createElement('span'); b.className = 'body'; b.textContent = e.translation; trCell.append(b); }

  // note + tags
  const notesCell = cell('c-notes');
  if (e.note) { const n = document.createElement('div'); n.className = 'note'; n.textContent = e.note; notesCell.append(n); }
  if (e.tags.length) {
    const tags = document.createElement('div'); tags.className = 'tags';
    for (const tag of e.tags) { const t1 = document.createElement('span'); t1.className = 'tag'; t1.textContent = tag; tags.append(t1); }
    notesCell.append(tags);
  }

  // source · date · status
  const metaCell = cell('c-meta');
  if (e.sourceUrl) {
    const a = document.createElement('a'); a.href = e.sourceUrl; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = e.sourceTitle || hostOf(e.sourceUrl) || e.sourceUrl; a.title = e.sourceUrl;
    const host = document.createElement('span'); host.className = 'host'; host.textContent = hostOf(e.sourceUrl);
    metaCell.append(a, host);
  }
  const date = document.createElement('span'); date.className = 'date'; date.textContent = formatDate(e.createdAt, locale);
  const statusBtn = document.createElement('button');
  statusBtn.className = 'status-btn';
  const stage = e.status === 'known' ? 'known' : stageOf(e.srs);
  const STAGE_KEY = { known: 'statusKnown', new: 'stageNew', learning: 'stageLearning', young: 'stageYoung', mature: 'stageMature', mastered: 'stageMastered' };
  const badge = document.createElement('span'); badge.className = `badge stage-${stage}`; badge.textContent = t(STAGE_KEY[stage]);
  statusBtn.append(badge);
  statusBtn.title = e.status === 'known' ? t('markLearning') : t('markKnown');
  statusBtn.addEventListener('click', () => store.update(e.id, { status: e.status === 'known' ? 'learning' : 'known' }));
  metaCell.append(date, statusBtn);
  if (e.srs && e.status !== 'known') {
    const dueEl = document.createElement('span');
    dueEl.className = 'due' + (e.srs.due <= Date.now() ? ' now' : '');
    dueEl.textContent = e.srs.due <= Date.now() ? t('filterDue') : relativeFuture(e.srs.due, locale);
    metaCell.append(dueEl);
  }

  // actions
  const actions = cell('c-actions');
  const re = iconBtn('translate', t('retranslate'));
  re.addEventListener('click', async () => {
    re.disabled = true;
    const r = await chrome.runtime.sendMessage({ type: 'TRANSLATE', text: e.text });
    if (r?.ok) { await store.update(e.id, { translation: r.data.translation }); toast(t('optionSaved')); }
    else toast(t('translationUnavailable'));
  });
  const ed = iconBtn('edit', t('edit'));
  ed.addEventListener('click', () => { editingId = e.id; render(); });
  const del = iconBtn('trash', t('delete'), 'danger');
  del.addEventListener('click', () => store.remove(e.id));
  actions.append(re, ed);
  if (e.srs) {
    const reset = iconBtn('reset', t('resetProgress'));
    reset.addEventListener('click', async () => { await store.resetProgress(e.id); toast(t('resetProgress') + ' ✓'); });
    actions.append(reset);
  }
  actions.append(del);

  const long = e.text.length > 140 || e.translation.length > 140;
  if (long) {
    row.classList.add('clamp');
    const toggle = (ev) => { if (ev.target.closest('a, button, input')) return; row.classList.toggle('clamp'); };
    textCell.addEventListener('click', toggle);
    trCell.addEventListener('click', toggle);
    textCell.classList.add('expandable');
    trCell.classList.add('expandable');
  }
  row.append(cell('c-check', cb), textCell, trCell, notesCell, metaCell, actions);
  return row;
}

function editRow(e) {
  const row = document.createElement('div');
  row.className = 'row editing';
  row.dataset.id = e.id;

  const text = field('textarea', e.text);
  const translation = field('textarea', e.translation);
  const note = field('textarea', e.note, t('notePlaceholder'));
  const tags = field('input', e.tags.join(', '), t('tagsPlaceholder'));

  const save = async () => {
    editingId = null;
    await store.update(e.id, { text: text.value, translation: translation.value, note: note.value, tags: tags.value });
    render();
    toast(t('optionSaved'));
  };
  const cancel = () => { editingId = null; render(); };
  for (const f of [text, translation, note, tags]) {
    f.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); cancel(); }
      if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey || f.tagName === 'INPUT')) { ev.preventDefault(); save(); }
    });
  }
  const ok = document.createElement('button'); ok.className = 'btn primary'; ok.textContent = t('done'); ok.addEventListener('click', save);
  const no = document.createElement('button'); no.className = 'btn'; no.textContent = t('cancel'); no.addEventListener('click', cancel);

  const meta = cell('c-meta');
  if (e.sourceTitle) { const sp = document.createElement('span'); sp.textContent = truncate(e.sourceTitle, 40); meta.append(sp); }
  row.append(cell('c-check'), cell('c-text', text), cell('c-tr', translation), cell('c-notes', note, tags), meta, cell('c-actions', ok, no));
  setTimeout(() => text.focus(), 0);
  return row;
}
function field(tag, value, placeholder = '') {
  const f = document.createElement(tag);
  f.className = 'input'; f.value = value; f.placeholder = placeholder;
  if (tag === 'textarea') f.rows = 2;
  return f;
}

/* ---------- bulk ---------- */
els.checkAll.addEventListener('change', () => {
  const ids = visibleEntries().map((e) => e.id);
  if (els.checkAll.checked) ids.forEach((id) => selected.add(id)); else ids.forEach((id) => selected.delete(id));
  render();
});
$('bulk-known').addEventListener('click', async () => {
  for (const id of selected) await store.update(id, { status: 'known' });
  selected.clear();
});
$('bulk-delete').addEventListener('click', async () => {
  if (!confirm(t('deleteConfirm', selected.size))) return;
  await store.remove([...selected]);
  selected.clear();
});

/* ---------- export / import / clear ---------- */
function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);

async function exportJson() {
  const data = await store.exportJSON();
  download(`wordkeep-${stamp()}.json`, new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
}
async function exportCsv() {
  const rows = (await store.getAll()).map((e) => ({ ...e, createdAt: new Date(e.createdAt).toISOString(), updatedAt: new Date(e.updatedAt).toISOString() }));
  const headers = ['text', 'translation', 'note', 'tags', 'type', 'status', 'seenCount', 'context', 'sourceTitle', 'sourceUrl', 'createdAt', 'updatedAt'];
  download(`wordkeep-${stamp()}.csv`, new Blob([toCsv(rows, headers)], { type: 'text/csv;charset=utf-8' }));
}
async function importFile(file) {
  try {
    const obj = JSON.parse(await file.text());
    const { added, merged } = await store.importJSON(obj);
    toast(t('importResult', added, merged));
  } catch {
    toast(t('importInvalid'));
  }
}
const fileInput = $('file-import');
fileInput.addEventListener('change', () => { if (fileInput.files[0]) importFile(fileInput.files[0]); fileInput.value = ''; });
for (const id of ['btn-export-json', 'btn-export-json-2']) $(id).addEventListener('click', exportJson);
$('btn-export-csv').addEventListener('click', exportCsv);

/** Anki "Notes in Plain Text": tab separated, HTML allowed, tags in the last column. */
async function exportAnki() {
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\t\r\n]+/g, ' ');
  const rows = (await store.getAll()).filter((e) => e.translation).map((e) => {
    const senses = (e.info?.senses || []).filter((x) => x.toLowerCase() !== e.translation.toLowerCase()).slice(0, 4);
    const back = esc(e.translation) + (senses.length ? `<br><small>${senses.map(esc).join(' · ')}</small>` : '');
    let ctx = esc(e.context);
    if (e.context) {
      const i = e.context.toLowerCase().indexOf(e.text.toLowerCase());
      if (i >= 0) ctx = esc(e.context.slice(0, i)) + `<b>${esc(e.context.slice(i, i + e.text.length))}</b>` + esc(e.context.slice(i + e.text.length));
    }
    const tags = ['wordkeep', e.type, ...e.tags].map((x) => x.replace(/\s+/g, '_')).join(' ');
    return [esc(e.text), back, ctx, esc(e.info?.phonetic ? `/${e.info.phonetic}/` : ''), esc(e.sourceTitle), tags].join('\t');
  });
  const body = ['#separator:tab', '#html:true', '#tags column:6', ...rows].join('\n');
  download(`wordkeep-anki-${stamp()}.txt`, new Blob([body], { type: 'text/plain;charset=utf-8' }));
}
for (const id of ['btn-export-anki', 'btn-export-anki-2']) $(id).addEventListener('click', exportAnki);
$('btn-progress-practice').addEventListener('click', (e) => chrome.tabs.create({ url: chrome.runtime.getURL(`practice/practice.html${e.currentTarget.dataset.query || ''}`) }));
for (const id of ['btn-import', 'btn-import-2']) $(id).addEventListener('click', () => fileInput.click());
$('btn-clear').addEventListener('click', async () => {
  if (!all.length) return;
  if (!confirm(t('clearAllConfirm', all.length))) return;
  await store.clearAll();
  toast(t('done'));
});

/* ---------- settings ---------- */
const sLang = $('s-lang'), sLang2 = $('s-lang2'), sAdaptive = $('s-adaptive'), sBubble = $('s-bubble'), sAuto = $('s-auto'), sMax = $('s-max');
sLang.replaceChildren(...LANGS.map(([code, name]) => option(code, name)));
sLang2.replaceChildren(option('', t('none')), ...LANGS.map(([code, name]) => option(code, name)));

const sSession = $('s-session'), sNewDay = $('s-newday'), sRetention = $('s-retention'), sSpeak = $('s-speak'), sSounds = $('s-sounds');
const ensureOption = (select, value) => { if (![...select.options].some((o) => o.value === String(value))) select.append(option(String(value), String(value))); };
sSession.addEventListener('change', () => saveSetting({ sessionSize: Number(sSession.value) }));
sNewDay.addEventListener('change', () => saveSetting({ newPerDay: Number(sNewDay.value) }));
sRetention.addEventListener('change', () => saveSetting({ retention: Number(sRetention.value) }));
sSpeak.addEventListener('change', () => saveSetting({ autoSpeak: sSpeak.checked }));
sSounds.addEventListener('change', () => saveSetting({ sounds: sSounds.checked }));

async function loadSettings() {
  const s = await store.getSettings();
  currentSettings = s;
  if (!$('panel-progress').hidden) renderProgress(all, stats, currentSettings);
  ensureOption(sSession, s.sessionSize); sSession.value = String(s.sessionSize);
  ensureOption(sNewDay, s.newPerDay); sNewDay.value = String(s.newPerDay);
  sRetention.value = String(s.retention);
  sSpeak.checked = s.autoSpeak;
  sSounds.checked = s.sounds;
  if (!LANGS.some(([c]) => c === s.targetLang)) sLang.append(option(s.targetLang, s.targetLang));
  sLang.value = s.targetLang;
  if (s.secondaryLang && !LANGS.some(([c]) => c === s.secondaryLang)) sLang2.append(option(s.secondaryLang, s.secondaryLang));
  sLang2.value = s.secondaryLang || '';
  sAdaptive.checked = s.adaptiveTheme;
  sBubble.checked = s.bubbleEnabled;
  sAuto.checked = s.autoTranslate;
  sMax.value = s.maxChars;
}
const saveSetting = async (patch) => { await store.setSettings(patch); toast(t('optionSaved')); };
sLang.addEventListener('change', () => saveSetting({ targetLang: sLang.value }));
sLang2.addEventListener('change', () => saveSetting({ secondaryLang: sLang2.value }));
sBubble.addEventListener('change', () => saveSetting({ bubbleEnabled: sBubble.checked }));
sAdaptive.addEventListener('change', () => saveSetting({ adaptiveTheme: sAdaptive.checked }));
sAuto.addEventListener('change', () => saveSetting({ autoTranslate: sAuto.checked }));
sMax.addEventListener('change', () => {
  const v = Math.max(20, Math.min(2000, Number(sMax.value) || 500));
  sMax.value = v;
  saveSetting({ maxChars: v });
});
$('btn-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
$('version').textContent = chrome.runtime.getManifest().version;
$('version-about').textContent = chrome.runtime.getManifest().version;

/* ---------- misc ---------- */
let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
}

for (const el of [els.q, els.fType, els.fStage, els.fTag, els.sort]) el.addEventListener('input', render);

const progressVisible = () => !$('panel-progress').hidden;
store.onEntriesChanged((entries) => { all = entries; refreshTagFilter(); render(); if (progressVisible()) renderProgress(all, stats, currentSettings); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[store.KEYS.stats]) { stats = changes[store.KEYS.stats].newValue || { days: {} }; if (progressVisible()) renderProgress(all, stats, currentSettings); }
});
store.onSettingsChanged(loadSettings);
Promise.all([store.getAll(), store.getStats()]).then(([entries, st]) => { all = entries; stats = st; refreshTagFilter(); render(); showTab(initialTab); });
loadSettings();
