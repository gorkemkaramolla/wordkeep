// Practice screen end-to-end: seeds words at different memory stages, plays a whole session
// (answering one question wrong on purpose), and checks what was persisted.
// Screenshots: test/screenshots/practice-*.png
import { chromium } from 'playwright';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EXT = new URL('../extension', import.meta.url).pathname;
const SHOTS = new URL('./screenshots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const log = (...a) => console.log('[practice]', ...a);
const DAY = 86_400_000;
const now = Date.now();

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'wk-prac-')), {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--lang=${process.env.UI_LANG || 'en-US'}`],
  viewport: { width: 900, height: 820 },
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;
const errors = [];

const srs = (s, dueIn, state = 'review') => ({ state, s, d: 5, due: now + dueIn, last: now - Math.max(DAY, s * DAY), reps: 3, lapses: 0 });
let n = 0;
const W = (text, translation, extra = {}) => ({
  id: `seed-${++n}`, text, normalized: text.toLowerCase(), translation, note: '', tags: [], sourceUrl: 'https://example.com/a', sourceTitle: 'Service workers — MDN',
  context: '', type: text.split(' ').length <= 2 ? 'word' : 'sentence', status: 'learning', seenCount: 1, createdAt: now - n * 60000, updatedAt: now - n * 60000,
  srcLang: 'en', dstLang: 'tr', info: null, srs: null, ...extra,
});
const info = (pos, lemma, extra = {}) => ({ pos, lemma, phonetic: '', senses: [], definitions: [], examples: [], synonyms: [], fetchedAt: now, ...extra });
const entries = [
  W('granular', 'granüler', { context: 'Caching resources in a very granular fashion.', info: info('adjective', 'granular', { phonetic: 'ˈɡranyələr', senses: ['tanecikli', 'taneli'], definitions: [{ pos: 'adjective', text: 'resembling or consisting of small grains or particles.' }], examples: ['a <b>granular</b> database'] }) }),
  W('ubiquitous', 'her yerde bulunan', { context: 'Service workers are ubiquitous in modern web apps.', info: info('adjective', 'ubiquitous', { definitions: [{ pos: 'adjective', text: 'present, appearing, or found everywhere.' }] }), srs: srs(0.6, -1000, 'learning') }),
  W('intercept', 'yakalamak', { context: 'It can intercept network requests.', info: info('verb', 'intercept'), srs: srs(1.2, -2000) }),
  W('borrow', 'ödünç almak', { context: 'You can borrow the book.', info: info('verb', 'borrow', { definitions: [{ pos: 'verb', text: 'take and use something that belongs to someone else, intending to return it.' }] }), srs: srs(0.5, -3000, 'relearning') }),
  W('endpoints', 'uç noktalar', { context: 'A key is never sent to these endpoints.', info: info('noun', 'endpoint'), srs: srs(1.5, -4000) }),
  W('thread', 'iş parçacığı', { context: 'They run in a separate thread.', info: info('noun', 'thread'), srs: srs(4, -5000) }),
  W('fashion', 'tarz', { context: 'Caching resources in a very granular fashion.', info: info('noun', 'fashion'), srs: srs(12, -6000) }),
  W('origin', 'köken', { context: 'A worker registered against an origin and a path.', info: info('noun', 'origin', { examples: ['the <b>origin</b> of the word'] }), srs: srs(40, -7000) }),
  W('reconnect', 'yeniden bağlanmak', { info: info('verb', 'reconnect') }),
  W('cache', 'önbellek', { context: 'The cache is cleared on reload.', info: info('noun', 'cache'), srs: srs(0.4, -1500, 'learning') }),
  W('They run in a separate thread.', 'Ayrı bir iş parçacığında çalışırlar.', { srs: srs(10, -8000) }),
  W('The request was blocked by the browser.', 'İstek tarayıcı tarafından engellendi.'),
  W('Changes are saved automatically.', 'Değişiklikler otomatik olarak kaydedilir.'),
  W('Please try again later.', 'Lütfen daha sonra tekrar deneyin.'),
];
// let the install-time migration finish first, or it can write back the empty list after seeding
await sw.evaluate(async () => {
  for (let i = 0; i < 50; i++) {
    const { wk_meta } = await chrome.storage.local.get('wk_meta');
    if (wk_meta?.schemaVersion >= 2) return;
    await new Promise((r) => setTimeout(r, 100));
  }
});
await sw.evaluate(async (entries) => {
  await chrome.storage.local.set({ wk_entries: entries, wk_reviews: [], wk_stats: { days: {} }, wk_enrich_queue: [] });
}, entries);

const page = await ctx.newPage();
for (const p of ctx.pages()) if (p !== page) await p.close();
await page.bringToFront();
if (process.env.SCHEME === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
// the compositor under WSL occasionally refuses the first capture; retry briefly
const snap = async (path, opts = {}) => {
  for (let k = 0; k < 4; k++) {
    try { return await page.screenshot({ path, ...opts }); } catch (e) { if (k === 3) throw e; await page.waitForTimeout(300); }
  }
};
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`chrome-extension://${extId}/practice/practice.html?debug=1`);
await page.waitForFunction(() => window.__practice?.steps?.length > 0, null, { timeout: 8000 });
const plan = await page.evaluate(() => window.__practice.steps.map((s) => s.type));
log('plan:', plan.join(' '));

const shot = new Set();
const scheme = (process.env.UI_LANG ? process.env.UI_LANG + '-' : '') + (process.env.SCHEME === 'dark' ? 'dark-' : '');
let wrongDone = false;
const kinds = [];
for (let i = 0; i < 80; i++) {
  await page.waitForTimeout(250);
  const v = await page.evaluate(() => {
    const st = window.__practice;
    const view = st.view;
    if (!view) return null;
    const entry = view.entry ? { text: view.entry.text, translation: view.entry.translation } : null;
    return { kind: view.kind, answered: view.answered, ex: view.ex ? JSON.parse(JSON.stringify(view.ex)) : null, entry, cursor: st.cursor, total: st.steps.length };
  });
  if (await page.locator('.screen h1').count()) break;
  if (!v) continue;
  if (!shot.has(v.kind)) { shot.add(v.kind); await snap(`${SHOTS}practice-${scheme}${v.kind}.png`); }
  kinds.push(v.kind);
  if (v.kind === 'intro') { await page.click('#btn-continue'); continue; }
  if (v.kind === 'match') {
    const ids = v.ex?.entryIds || (await page.evaluate(() => [...document.querySelectorAll('.match .col:first-child .tile')].map((t) => t.dataset.id)));
    for (const id of ids) {
      await page.click(`.match .col:first-child .tile[data-id="${id}"]`);
      await page.click(`.match .col:last-child .tile[data-id="${id}"]`);
      await page.waitForTimeout(120);
    }
    await page.waitForSelector('#btn-continue', { timeout: 3000 });
    if (!shot.has('feedback-ok')) { shot.add('feedback-ok'); await snap(`${SHOTS}practice-${scheme}feedback-ok.png`); }
    await page.click('#btn-continue');
    continue;
  }
  const ex = v.ex;
  if (['mc_meaning', 'mc_term', 'mc_sentence', 'cloze_mc', 'definition_mc', 'listen_mc'].includes(v.kind)) {
    const pick = !wrongDone ? (ex.answerIndex + 1) % ex.options.length : ex.answerIndex;
    await page.keyboard.press(String(pick + 1));
    await page.keyboard.press('Enter');
    await page.waitForSelector('#btn-continue');
    if (!wrongDone) { wrongDone = true; await snap(`${SHOTS}practice-${scheme}feedback-wrong.png`); }
    await page.click('#btn-continue');
    continue;
  }
  if (['type_term', 'cloze_type', 'listen_type'].includes(v.kind)) {
    const answer = ex.accepted[0];
    const typed = !shot.has('typo') && answer.length > 5 ? answer.slice(0, -2) + answer.slice(-1) : answer; // one typo once
    if (typed !== answer) shot.add('typo');
    await page.fill('.answer-input', typed);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#btn-continue');
    if (typed !== answer) await snap(`${SHOTS}practice-${scheme}feedback-almost.png`);
    await page.click('#btn-continue');
    continue;
  }
  if (v.kind === 'build_sentence') {
    const used = new Set();
    for (const tok of ex.tokens) {
      const idx = ex.bank.findIndex((w, j) => w === tok && !used.has(j));
      used.add(idx);
      await page.locator('.build-bank .chip-word').nth(idx).click();
    }
    await snap(`${SHOTS}practice-${scheme}build-filled.png`);
    await page.click('#btn-check');
    await page.click('#btn-continue');
    continue;
  }
  if (v.kind === 'flash') { await page.click('#btn-reveal'); await page.click('#btn-knew'); await page.click('#btn-continue'); continue; }
}
await page.waitForSelector('.screen h1', { timeout: 5000 });
await snap(`${SHOTS}practice-${scheme}summary.png`, { fullPage: true });
log('kinds seen:', [...new Set(kinds)].join(', '));
log('summary:', await page.locator('.screen h1').innerText(), '|', (await page.locator('.tiles').innerText()).replace(/\n/g, ' '));

const after = await sw.evaluate(async () => {
  const { wk_entries, wk_reviews, wk_stats } = await chrome.storage.local.get(['wk_entries', 'wk_reviews', 'wk_stats']);
  return { scheduled: wk_entries.filter((e) => e.srs).length, newLeft: wk_entries.filter((e) => !e.srs).length, reviews: wk_reviews.length, again: wk_reviews.filter((r) => r.g === 1).length, days: Object.values(wk_stats.days) };
});
log('persisted:', JSON.stringify(after));
log('retry scheduled after wrong answer:', after.again >= 1);

// with no new-word budget left and everything reviewed, the next visit is "all caught up"
await sw.evaluate(async () => {
  const { wk_settings } = await chrome.storage.local.get('wk_settings');
  await chrome.storage.local.set({ wk_settings: { ...(wk_settings || {}), newPerDay: 0 } });
});
await page.goto(`chrome-extension://${extId}/practice/practice.html`);
await page.waitForSelector('.screen h1', { timeout: 8000 });
log('second visit:', await page.locator('.screen h1').innerText());
await snap(`${SHOTS}practice-${scheme}empty.png`);

// progress tab and side panel after a session
await page.goto(`chrome-extension://${extId}/options/options.html#progress`);
await page.waitForSelector('#progress-root .kpis', { timeout: 8000 });
await page.waitForTimeout(400);
log('progress kpis:', (await page.locator('.kpis').innerText()).replace(/\n/g, ' | '));
log('strength legend:', (await page.locator('.legend').innerText()).replace(/\n/g, ' '));
await snap(`${SHOTS}practice-${scheme}progress.png`, { fullPage: true });
const firstBar = page.locator('.chart-card .slot').last();
await firstBar.hover();
await page.waitForTimeout(200);
log('tooltip:', (await page.locator('.chart-tip').innerText()).replace(/\n/g, ' · '));
await page.goto(`chrome-extension://${extId}/options/options.html`);
await page.waitForSelector('#rows .row', { timeout: 8000 });
await page.waitForTimeout(300);
await snap(`${SHOTS}practice-${scheme}manager.png`);
await page.setViewportSize({ width: 380, height: 760 });
await page.goto(`chrome-extension://${extId}/panel/panel.html`);
await page.waitForSelector('#p-main', { timeout: 8000 });
await page.waitForTimeout(400);
log('panel practice card:', (await page.locator('#practice').innerText()).replace(/\n/g, ' | '));
await snap(`${SHOTS}practice-${scheme}panel.png`);

log('page errors:', errors.length ? errors : 'none');
if (errors.length) process.exitCode = 1;
await ctx.close();
