import * as store from '../shared/storage.js';
import { t, localizeDocument, uiLocale } from '../shared/i18n.js';
import { relativeTime, relativeFuture, truncate } from '../shared/util.js';
import { strengthOf } from '../shared/learn/fsrs.js';
import { dueItems, newItems, nextDue, dayKey, streak } from '../shared/learn/session.js';

localizeDocument();

const $ = (id) => document.getElementById(id);
const listEl = $('list'), emptyEl = $('empty'), qEl = $('q'), countEl = $('count');
const modeEl = $('mode'), modeToggle = $('article-toggle'), modeHint = $('mode-hint');
const locale = uiLocale();
const RECENT = 30;

let all = [];

const ICONS = {
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
  known: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 3h7v7M21 3l-9 9M10 5H5v14h14v-5"/></svg>',
};

function iconBtn(icon, label, cls = '') {
  const b = document.createElement('button');
  b.className = `icon-btn ${cls}`.trim();
  b.innerHTML = ICONS[icon];
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/* ---------- article mode for the active tab ---------- */
let tabState = { tabId: null, supported: false, articleMode: false };

async function refreshTabState() {
  const r = await chrome.runtime.sendMessage({ type: 'GET_TAB_STATE' }).catch(() => null);
  if (!r?.ok) return;
  tabState = r.data;
  modeToggle.checked = tabState.articleMode;
  modeToggle.disabled = !tabState.supported;
  modeEl.classList.toggle('on', tabState.articleMode);
  modeEl.classList.toggle('unsupported', !tabState.supported);
  modeHint.textContent = tabState.supported ? t('articleModeHint') : t('articleModeUnsupported');
}
modeToggle.addEventListener('change', async () => {
  modeEl.classList.toggle('on', modeToggle.checked);
  await chrome.runtime.sendMessage({ type: 'SET_ARTICLE_MODE', tabId: tabState.tabId, on: modeToggle.checked }).catch(() => {});
  refreshTabState();
});
chrome.tabs.onActivated.addListener(refreshTabState);
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.status === 'complete' || info.url) refreshTabState(); });
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'session' && changes.articleTabs) refreshTabState(); });
refreshTabState();

/* ---------- practice card ---------- */
const CHECK = '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';
let stats = { days: {} };
let settings = null;

async function renderPractice() {
  settings ||= await store.getSettings();
  const now = Date.now();
  const today = dayKey(now);
  const done = stats.days[today]?.reviews || 0;
  const goal = Math.max(1, settings.sessionSize);
  const due = dueItems(all, now).length;
  const fresh = Math.min(newItems(all).length, Math.max(0, settings.newPerDay - (stats.days[today]?.newLearned || 0)));
  const s = streak(stats.days, today);

  $('p-ring-value').style.strokeDashoffset = String(119.4 * (1 - Math.min(1, done / goal)));
  $('p-streak').hidden = !s;
  $('p-streak-count').textContent = s;
  const btn = $('btn-practice');
  const center = $('p-ring-center');
  const hasWords = all.some((e) => e.translation && e.status !== 'known');

  if (due || fresh) {
    center.textContent = String(due + fresh > 99 ? '99+' : due + fresh);
    $('p-main').textContent = due ? t('toReview', due) : t('newReady', fresh);
    $('p-sub').textContent = [due && fresh ? t('newReady', fresh) : '', todayText(done, goal)].filter(Boolean).join(' · ');
    btn.textContent = t('startPractice');
    btn.className = 'btn primary large full';
    btn.hidden = false;
    btn.onclick = () => openPractice('');
  } else if (hasWords) {
    center.innerHTML = CHECK;
    $('p-main').textContent = t('emptyCaughtUpTitle');
    const nd = nextDue(all, now);
    $('p-sub').textContent = [nd ? t('nextReview', relativeFuture(nd, locale)) : '', done ? todayText(done, goal) : ''].filter(Boolean).join(' · ');
    const canExtra = all.some((e) => e.srs && e.status !== 'known');
    btn.textContent = t('extraPractice');
    btn.className = 'btn large full';
    btn.hidden = !canExtra;
    btn.onclick = () => openPractice('?extra=1');
  } else {
    center.textContent = '';
    $('p-main').textContent = t('practiceTitle');
    $('p-sub').textContent = t('practiceEmptyHint');
    btn.hidden = true;
  }
}

const todayText = (done, goal) => (done >= goal ? t('todayDone', done) : t('todayGoal', done, goal));

function openPractice(query) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`practice/practice.html${query}`) });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[store.KEYS.stats]) stats = changes[store.KEYS.stats].newValue || { days: {} };
  if (changes[store.KEYS.settings]) settings = null;
  if (changes[store.KEYS.stats] || changes[store.KEYS.settings]) renderPractice();
});
setInterval(renderPractice, 60_000);

function strengthBars(srs) {
  const n = strengthOf(srs);
  const b = document.createElement('span');
  b.className = 'bars';
  b.dataset.n = String(n);
  b.title = t('strengthLabel', n);
  b.setAttribute('aria-label', t('strengthLabel', n));
  b.append(...Array.from({ length: 4 }, () => document.createElement('i')));
  return b;
}

/* ---------- list ---------- */
function render() {
  const q = qEl.value.trim().toLowerCase();
  let items = [...all].sort((a, b) => b.updatedAt - a.updatedAt);
  if (q) {
    items = items.filter((e) =>
      e.normalized.includes(q) || e.translation.toLowerCase().includes(q) || e.note.toLowerCase().includes(q) || e.tags.some((x) => x.includes(q)));
  } else {
    items = items.slice(0, RECENT);
  }

  countEl.textContent = all.length ? all.length : '';
  emptyEl.hidden = all.length > 0;
  listEl.replaceChildren();

  if (all.length && !items.length) {
    const d = document.createElement('div');
    d.className = 'no-results';
    d.textContent = t('noResults');
    listEl.append(d);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const e of items) frag.append(row(e));
  listEl.append(frag);
}

function row(e) {
  const li = document.createElement('div');
  li.className = 'item' + (e.status === 'known' ? ' known' : '');
  li.setAttribute('role', 'listitem');

  const text = document.createElement('div'); text.className = 'text'; text.textContent = e.text;
  const tr = document.createElement('div'); tr.className = 'tr'; tr.textContent = e.translation; tr.title = e.translation;

  const meta = document.createElement('div'); meta.className = 'meta';
  const badge = document.createElement('span'); badge.className = `badge ${e.type}`; badge.textContent = t(e.type);
  meta.append(badge);
  if (e.status !== 'known' && e.translation) meta.append(strengthBars(e.srs));
  if (e.seenCount > 1) { const s = document.createElement('span'); s.textContent = `${e.seenCount}×`; meta.append(s); }
  const when = document.createElement('span'); when.textContent = relativeTime(e.updatedAt, locale); meta.append(when);
  const host = hostOf(e.sourceUrl);
  if (host) { const s = document.createElement('span'); s.className = 'src'; s.textContent = truncate(host, 28); s.title = e.sourceTitle || e.sourceUrl; meta.append(s); }

  const actions = document.createElement('div'); actions.className = 'actions';
  const known = iconBtn('known', e.status === 'known' ? t('markLearning') : t('markKnown'));
  known.addEventListener('click', () => store.update(e.id, { status: e.status === 'known' ? 'learning' : 'known' }));
  actions.append(known);
  if (e.sourceUrl) {
    const open = iconBtn('open', t('openSource'));
    open.addEventListener('click', () => chrome.tabs.create({ url: e.sourceUrl }));
    actions.append(open);
  }
  const del = iconBtn('trash', t('delete'), 'danger');
  del.addEventListener('click', async () => {
    li.style.opacity = '0.4';
    await store.remove(e.id);
    toast(t('delete') + ' ✓');
  });
  actions.append(del);

  li.append(text, tr, meta, actions);
  return li;
}

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
}

qEl.addEventListener('input', render);
$('btn-manager').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('btn-close').addEventListener('click', () => window.close()); // side panel pages may close themselves
$('btn-settings').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#settings') });
});

store.onEntriesChanged((entries) => { all = entries; render(); renderPractice(); });
Promise.all([store.getAll(), store.getStats()]).then(([entries, st]) => { all = entries; stats = st; render(); renderPractice(); });
