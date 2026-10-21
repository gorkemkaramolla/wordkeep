// Saved words are marked on pages: matching, exclusions, hover meaning, reviews from reading.
// Run: node test/highlight.e2e.mjs   (~40 s; screenshots go to test/screenshots/)
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EXT = new URL('../extension', import.meta.url).pathname;
const SHOTS = new URL('./screenshots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`[hl] ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failed++;
};

const PAGE = (dark) => `<!doctype html><html><head><meta charset="utf-8"><title>Highlights — WordKeep</title>
<style>body{font:17px/1.65 Georgia,serif;max-width:680px;margin:48px auto;padding:0 20px;${dark ? 'background:#111418;color:#d8dde3' : 'color:#222'}}</style></head>
<body><h1>Service workers</h1>
<p id="p1">Caching resources in a very granular fashion keeps an app fast. Each of the endpoints is cached separately, and the endpoint's response is ubiquitous across tabs.</p>
<p id="p2">Ubiquitous tooling makes it easy to intercept requests before they reach the network.</p>
<p id="p3">We had to borrow a few ideas, and the network stopped being a bottleneck.</p>
<pre id="code">const granular = true; // code is never marked</pre>
<textarea id="ta">granular inside a textarea</textarea>
<div id="ed" contenteditable="true">granular inside an editor</div>
</body></html>`;

let dark = false;
const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(PAGE(dark)); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/doc`;

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'wk-hl-')), {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--window-size=1100,800', '--lang=en-US'],
  viewport: { width: 1100, height: 760 },
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const errors = [];

const DAY = 86_400_000;
const now = Date.now();
const entry = (text, translation, extra = {}) => ({
  id: `e-${text.replace(/\W+/g, '-')}`, text, normalized: text.toLowerCase(), translation, type: 'word', status: 'learning',
  context: '', note: '', tags: [], seenCount: 1, createdAt: now - 2 * DAY, updatedAt: now - 2 * DAY, srcLang: 'en', dstLang: 'tr', srs: null, ...extra,
});
const seed = [
  entry('granular', 'tanecikli', { context: 'Caching resources in a very granular fashion.', srs: { state: 'review', s: 20, d: 5, due: now + 10 * DAY, last: now - 5 * DAY, reps: 3, lapses: 0 } }),
  entry('endpoints', 'uç noktalar', { info: { lemma: 'endpoint' }, srs: { state: 'review', s: 20, d: 5, due: now + 10 * DAY, last: now - 5 * DAY, reps: 3, lapses: 0 } }),
  entry('ubiquitous', 'her yerde bulunan', { context: 'Service workers are ubiquitous in modern apps.', srs: { state: 'review', s: 3, d: 5, due: now - DAY, last: now - 4 * DAY, reps: 2, lapses: 0 } }),
  entry('borrow', 'ödünç almak', { status: 'known' }),
  entry('stop', 'durmak', { srs: { state: 'review', s: 20, d: 5, due: now + 10 * DAY, last: now - 5 * DAY, reps: 3, lapses: 0 } }),
  entry('They run in a separate thread.', 'Ayrı bir iş parçacığında çalışırlar.', { type: 'sentence' }),
];
await sw.evaluate((entries) => chrome.storage.local.set({ wk_entries: entries }), seed);

const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(url);

const marked = (name) => page.evaluate((n) => [...(CSS.highlights.get(n) || [])].map((r) => r.toString()), name);
const markedIn = (name, id) => page.evaluate(({ n, id }) => [...(CSS.highlights.get(n) || [])].filter((r) => r.startContainer.parentElement?.closest('#' + id)).map((r) => r.toString()), { n: name, id });
await page.waitForFunction(() => CSS.highlights.get('wordkeep')?.size > 0, null, { timeout: 5000 }).catch(() => {});

/* ---- matching ---- */
const plain = await marked('wordkeep');
const due = await marked('wordkeep-due');
check('saved word is marked', plain.includes('granular'), JSON.stringify(plain));
check('inflected save matches its base form', plain.includes('endpoints') && plain.includes('endpoint'), 'possessive "endpoint\'s" marks "endpoint"');
check('inflection of the base form matches', plain.includes('stopped'));
check('due word is in the due highlight, any case', due.filter((w) => w.toLowerCase() === 'ubiquitous').length === 2, JSON.stringify(due));
check('known words are not marked', !plain.includes('borrow') && !due.includes('borrow'));
check('sentences are not marked', ![...plain, ...due].some((w) => w.includes('thread')));
check('code, textarea and editors are skipped', !(await markedIn('wordkeep', 'code')).length && !(await markedIn('wordkeep', 'ed')).length);

/* ---- new content ---- */
await page.evaluate(() => { const p = document.createElement('p'); p.id = 'late'; p.textContent = 'Content loaded later is granular too.'; document.body.append(p); });
await page.waitForTimeout(1200);
check('text added later is marked', (await markedIn('wordkeep', 'late')).includes('granular'));

/* ---- hover shows the meaning ---- */
const rectOf = (id, word) => page.evaluate(({ id, word }) => {
  const el = document.getElementById(id);
  const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.includes(word));
  const i = node.data.indexOf(word);
  const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + word.length);
  const b = r.getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
}, { id, word });
const peek = page.locator('wordkeep-peek .peek');
let at = await rectOf('p1', 'granular');
await page.mouse.move(at.x - 80, at.y + 60);
await page.mouse.move(at.x, at.y, { steps: 4 });
// timed inside the page: a round trip from the test can take longer than the hover delay
const early = await page.evaluate(() => new Promise((r) => setTimeout(() => r(!!document.querySelector('wordkeep-peek')?.shadowRoot.querySelector('.peek.show')), 120)));
check('meaning waits for a deliberate hover', !early);
await page.waitForTimeout(500);
check('hover shows the meaning', (await peek.locator('.tr').innerText().catch(() => '')) === 'tanecikli');
check('hover shows the saved sentence with the word in bold', (await peek.locator('.ctx b').innerText().catch(() => '')) === 'granular');
await page.screenshot({ path: SHOTS + 'h1-peek-light.png' });
await page.waitForTimeout(700);

const reviews = () => sw.evaluate(async () => (await chrome.storage.local.get('wk_reviews')).wk_reviews || []);
const srsOf = (id) => sw.evaluate(async (id) => (await chrome.storage.local.get('wk_entries')).wk_entries.find((e) => e.id === id)?.srs, id);
let log = await reviews();
check('a peek is recorded as a lapse', log.some((r) => r.id === 'e-granular' && r.k === 'peek' && r.g === 1), JSON.stringify(log));
check('the peeked word becomes due again', ((await srsOf('e-granular'))?.due ?? Infinity) < Date.now() + DAY);

await page.mouse.move(at.x, at.y + 120);
await page.waitForTimeout(400);
check('moving away hides the meaning', !(await peek.evaluate((el) => el.classList.contains('show'))));
// peeking again on the same page is the same lapse
await page.mouse.move(at.x, at.y, { steps: 3 });
await page.waitForTimeout(1400);
log = await reviews();
check('peeking twice records one lapse', log.filter((r) => r.id === 'e-granular').length === 1);
await page.mouse.move(at.x, at.y + 120);
check('a lapse puts the word back into relearning', (await srsOf('e-granular'))?.state === 'relearning');

/* ---- reading past a due word ---- */
await page.mouse.move(20, 700);
console.log('[hl] waiting for a pass on a due word (~26 s)…');
for (let i = 0; i < 18; i++) { await page.mouse.move(20 + (i % 2) * 4, 700); await page.waitForTimeout(1500); }
await page.waitForTimeout(1000);
log = await reviews();
check('reading past a due word is a pass', log.some((r) => r.id === 'e-ubiquitous' && r.k === 'pass' && r.g === 2), JSON.stringify(log.map((r) => [r.id, r.k])));
check('after the pass it is no longer due', ((await srsOf('e-ubiquitous'))?.due ?? 0) > Date.now());
await page.waitForTimeout(1000);
check('the passed word leaves the due highlight', !(await marked('wordkeep-due')).some((w) => w.toLowerCase() === 'ubiquitous'));

/* ---- saving a new word marks it right away ---- */
await sw.evaluate(async () => {
  const { wk_entries } = await chrome.storage.local.get('wk_entries');
  wk_entries.push({ ...wk_entries[0], id: 'e-network', text: 'network', normalized: 'network', translation: 'ağ', srs: null, createdAt: Date.now(), updatedAt: Date.now(), info: null });
  await chrome.storage.local.set({ wk_entries });
});
await page.waitForTimeout(1500);
check('a newly saved word is marked without a reload', (await marked('wordkeep')).includes('network'));

/* ---- dark page ---- */
dark = true;
await page.reload();
await page.waitForFunction(() => CSS.highlights.get('wordkeep')?.size > 0, null, { timeout: 5000 }).catch(() => {});
at = await rectOf('p2', 'intercept');
await page.mouse.move(at.x, at.y + 40);
const ub = await rectOf('p2', 'Ubiquitous');
await page.mouse.move(ub.x, ub.y, { steps: 3 });
await page.waitForTimeout(600);
check('dark page gets a dark meaning card', await peek.evaluate((el) => el.classList.contains('dark') && el.classList.contains('show')));
await page.screenshot({ path: SHOTS + 'h2-peek-dark.png' });

/* ---- setting off ---- */
await sw.evaluate(async () => {
  const { wk_settings = {} } = await chrome.storage.local.get('wk_settings');
  await chrome.storage.local.set({ wk_settings: { ...wk_settings, highlightSaved: false } });
});
await page.waitForTimeout(1500);
check('turning the setting off clears the marks', (await marked('wordkeep')).length === 0 && (await marked('wordkeep-due')).length === 0);

check('no page errors', errors.length === 0, errors.join(' | '));
await ctx.close();
server.close();
console.log(failed ? `[hl] ${failed} failed` : '[hl] all passed');
process.exitCode = failed ? 1 : 0;
