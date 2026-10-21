// Progress tab: KPI tiles, reviews per day (30 days), upcoming reviews (7 days) and the
// distribution of words by memory strength. Plain HTML/CSS marks; every value is also in a
// visually hidden table and on keyboard focus.
import { t, uiLocale } from '../shared/i18n.js';
import { dayKey, addDays, streak, stageCounts, dueItems, DAY } from '../shared/learn/session.js';

const locale = uiLocale();
const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style') node.setAttribute('style', v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

const fmtDay = (key, opts) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, opts).format(new Date(y, m - 1, d, 12));
};
const niceMax = (v) => {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};
const compact = (n) => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/* ---------- tooltip (one per page) ---------- */
let tip;
function tooltip() {
  tip ||= document.body.appendChild(el('div', { class: 'chart-tip', role: 'tooltip' }));
  return tip;
}
function bindTip(node, value, label) {
  const show = () => {
    const tt = tooltip();
    tt.replaceChildren(el('strong', { text: value }), el('span', { text: label }));
    const r = node.getBoundingClientRect();
    tt.classList.add('show');
    const w = tt.offsetWidth, h = tt.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const top = r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8;
    tt.style.left = `${left}px`;
    tt.style.top = `${top + window.scrollY}px`;
  };
  const hide = () => tip?.classList.remove('show');
  node.addEventListener('pointerenter', show);
  node.addEventListener('pointerleave', hide);
  node.addEventListener('focus', show);
  node.addEventListener('blur', hide);
  node.setAttribute('tabindex', '0');
  node.setAttribute('aria-label', `${label}: ${value}`);
}

/* ---------- column chart ---------- */
function columns({ data, labelEvery = 1, capLabels = false, emphasizeLast = false }) {
  const max = niceMax(Math.max(1, ...data.map((d) => d.value)));
  const plot = el('div', { class: 'plot' });
  const grid = el('div', { class: 'grid-lines', 'aria-hidden': 'true' },
    [1, 0.5, 0].map((f) => el('div', { class: 'gl', style: `bottom:${f * 100}%` }, el('span', { text: compact(Math.round(max * f)) }))));
  const bars = el('div', { class: 'bars-row', style: `grid-template-columns:repeat(${data.length}, minmax(0, 1fr))` });
  data.forEach((d, i) => {
    const h = d.value ? Math.max(2, (d.value / max) * 100) : 0;
    const slot = el('div', { class: 'slot' });
    const bar = el('div', { class: `bar${emphasizeLast && i === data.length - 1 ? ' current' : ''}`, style: `height:${h}%` });
    if (capLabels && d.value) bar.append(el('span', { class: 'cap', text: compact(d.value) }));
    slot.append(bar);
    bindTip(slot, d.tipValue ?? String(d.value), d.tipLabel);
    bars.append(slot);
  });
  plot.append(grid, bars);
  const axis = el('div', { class: 'x-axis', style: `grid-template-columns:repeat(${data.length}, minmax(0, 1fr))`, 'aria-hidden': 'true' },
    // labels anchored to the last (most recent) column, so the newest date is always named
    data.map((d, i) => el('span', { class: i === data.length - 1 && labelEvery > 1 ? 'end' : '', text: (data.length - 1 - i) % labelEvery === 0 ? d.axis : '' })));
  return el('div', { class: 'columns' }, plot, axis);
}

function srTable(caption, headers, rows) {
  return el('table', { class: 'sr-only' }, el('caption', { text: caption }),
    el('thead', {}, el('tr', {}, headers.map((h) => el('th', { text: h })))),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', { text: String(c) }))))));
}

/* ---------- render ---------- */
export function renderProgress(entries, stats, settings = { newPerDay: 8 }) {
  const root = $('progress-root');
  if (!root) return;
  const now = Date.now();
  const today = dayKey(now);
  const days = stats.days || {};

  // last 30 days
  const last30 = Array.from({ length: 30 }, (_, i) => addDays(today, i - 29));
  const reviews30 = last30.reduce((s, k) => s + (days[k]?.reviews || 0), 0);
  const correct30 = last30.reduce((s, k) => s + (days[k]?.correct || 0), 0);
  const s = streak(days, today);
  const due = dueItems(entries, now).length;

  const tile = (value, label) => el('div', { class: 'kpi' }, el('div', { class: 'kpi-v', text: value }), el('div', { class: 'kpi-k', text: label }));
  const kpis = el('div', { class: 'kpis' },
    tile(String(s), t('statStreak')),
    tile(compact(due), t('statDue')),
    tile(compact(reviews30), t('statReviews30')),
    tile(reviews30 ? new Intl.NumberFormat(locale, { style: 'percent' }).format(correct30 / reviews30) : '–', t('statAccuracy30')));

  const activity = last30.map((k) => {
    const d = days[k] || {};
    const acc = d.reviews ? Math.round((d.correct / d.reviews) * 100) : null;
    return {
      value: d.reviews || 0,
      axis: fmtDay(k, { day: 'numeric', month: 'short' }),
      tipValue: t('tipReviews', d.reviews || 0),
      tipLabel: `${fmtDay(k, { weekday: 'short', day: 'numeric', month: 'short' })}${acc != null ? ` · ${t('tipAccuracy', acc)}` : ''}`,
    };
  });

  // next 7 days (today includes everything overdue)
  const eligible = entries.filter((e) => e.status !== 'known' && e.translation && e.srs);
  const forecastKeys = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const forecast = forecastKeys.map((k, i) => {
    const count = eligible.filter((e) => (i === 0 ? dayKey(e.srs.due) <= k : dayKey(e.srs.due) === k)).length;
    const name = i === 0 ? t('today') : fmtDay(k, { weekday: 'short' });
    return { value: count, axis: name, tipValue: t('tipDue', count), tipLabel: i === 0 ? t('today') : fmtDay(k, { weekday: 'long', day: 'numeric', month: 'short' }) };
  });

  // strength distribution (ordinal)
  const counts = stageCounts(entries);
  const stages = [['new', 'stageNew'], ['learning', 'stageLearning'], ['young', 'stageYoung'], ['mature', 'stageMature'], ['mastered', 'stageMastered']];
  const totalStaged = stages.reduce((sum, [k]) => sum + counts[k], 0);
  const stack = el('div', { class: 'stack' });
  stages.forEach(([k, label], i) => {
    if (!counts[k]) return;
    const seg = el('div', { class: `seg ord-${i + 1}`, style: `flex-grow:${counts[k]}` });
    bindTip(seg, String(counts[k]), t(label));
    stack.append(seg);
  });
  const legend = el('ul', { class: 'legend' }, stages.map(([k, label], i) =>
    el('li', {}, el('i', { class: `sw ord-${i + 1}` }), el('span', { text: t(label) }), el('b', { text: String(counts[k]) }))));

  const card = (title, sub, body, table) => el('section', { class: 'card chart-card' },
    el('header', {}, el('h3', { text: title }), sub ? el('p', { text: sub }) : null), body, table);

  const hasActivity = reviews30 > 0;
  const startBtn = $('btn-progress-practice');
  if (startBtn) {
    const budget = settings.newPerDay - (days[today]?.newLearned || 0);
    const fresh = budget > 0 && entries.some((e) => e.status !== 'known' && e.translation && !e.srs);
    const ready = due > 0 || fresh;
    startBtn.querySelector('span').textContent = t(ready ? 'startPractice' : 'extraPractice');
    startBtn.dataset.query = ready ? '' : '?extra=1';
    startBtn.hidden = !entries.some((e) => e.status !== 'known' && e.translation);
  }
  root.replaceChildren(
    kpis,
    el('div', { class: 'chart-grid' },
      card(t('chartActivity'), t('chartActivitySub'),
        hasActivity ? columns({ data: activity, labelEvery: 7, emphasizeLast: false }) : el('p', { class: 'chart-empty', text: t('progressEmpty') }),
        srTable(t('chartActivity'), [t('colDate'), t('summaryReviewed')], last30.map((k) => [k, days[k]?.reviews || 0]))),
      card(t('chartForecast'), t('chartForecastSub'),
        columns({ data: forecast, capLabels: true }),
        srTable(t('chartForecast'), [t('colDate'), t('statDue')], forecast.map((f) => [f.axis, f.value]))),
    ),
    card(t('chartStrength'), null,
      totalStaged ? el('div', {}, stack, legend) : el('p', { class: 'chart-empty', text: t('progressEmpty') }),
      srTable(t('chartStrength'), [t('colStatus'), t('entriesCountShort')], stages.map(([k, label]) => [t(label), counts[k]]))),
  );
}

export { DAY };
