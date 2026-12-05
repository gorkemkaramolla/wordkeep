// Chrome Web Store screenshots (exactly 1280x800). Run: pnpm shots (writes store/screenshots/*.png)
// Drives the real extension on a sample article with a seeded word list. Needs the network
// for the translation shown on the card.
import { chromium } from 'playwright';
import http from 'node:http';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EXT = new URL('../extension', import.meta.url).pathname;
const OUT = new URL('../store/screenshots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>The slow return of the night train</title>
<style>
  body { margin: 0; background: #fbfaf7; color: #1f1d1a; font: 19px/1.65 Charter, Cambria, Georgia, serif; }
  main { max-width: 680px; margin: 0 auto; padding: 56px 24px; }
  .kicker { font: 600 13px/1 system-ui, sans-serif; color: #8a5a2b; margin: 0 0 14px; }
  h1 { font-size: 40px; line-height: 1.12; letter-spacing: -0.02em; margin: 0 0 12px; }
  .by { font: 14px/1.4 system-ui, sans-serif; color: #77726a; margin: 0 0 30px; }
  p { margin: 0 0 20px; }
</style></head><body><main>
<p class="kicker">Travel</p>
<h1>The slow return of the night train</h1>
<p class="by">A long read, about nine minutes</p>
<p id="p1">For decades the sleeper carriage looked obsolete, a relic kept alive by nostalgia and a few stubborn timetables. Then fares for short flights climbed, and travellers began to reconsider the unhurried journey.</p>
<p id="p2">The appeal is partly practical. You board in the evening, wake in another country, and skip the hotel. But it is also sentimental: the corridor conversations, the meticulous ritual of folding down a bunk, the dawn arriving over unfamiliar fields.</p>
<p id="p3">Operators remain cautious. New carriages are scarce, and the infrastructure they depend on is shared with freight that runs through the night.</p>
</main></body></html>`;

const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(PAGE); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/night-train`;

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'wk-shots-')), {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--window-size=1280,900', '--lang=en-US'],
  viewport: { width: 1280, height: 800 },
  locale: 'en-US',
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;

const DAY = 86_400_000;
const now = Date.now();
const entry = (text, translation, ago, extra = {}) => ({
  id: 'e-' + text.slice(0, 12).replace(/\W/g, ''), text, normalized: text.toLowerCase(), translation, note: '', tags: [],
  sourceUrl: url, sourceTitle: 'The slow return of the night train', context: '', type: text.split(' ').length <= 2 ? 'word' : 'sentence',
  status: 'learning', seenCount: 1, createdAt: now - ago * DAY, updatedAt: now - ago * DAY, srcLang: 'en', dstLang: 'tr', info: null, srs: null, ...extra,
});
const seed = [
  entry('obsolete', 'modası geçmiş', 0, { context: 'For decades the sleeper carriage looked obsolete.', seenCount: 3 }),
  entry('meticulous', 'titiz', 0, { context: 'The meticulous ritual of folding down a bunk.', tags: ['travel'] }),
  entry('You board in the evening, wake in another country, and skip the hotel.', 'Akşam binersiniz, başka bir ülkede uyanırsınız ve oteli atlarsınız.', 0),
  entry('scarce', 'kıt', 1, { context: 'New carriages are scarce.', note: 'opposite of abundant' }),
  entry('stubborn', 'inatçı', 1, { context: 'A few stubborn timetables.', status: 'known' }),
  entry('freight', 'yük', 3, { context: 'Shared with freight that runs through the night.', tags: ['travel', 'trade'] }),
  entry('unhurried', 'telaşsız', 3, { context: 'Travellers began to reconsider the unhurried journey.' }),
];
await sw.evaluate(async (entries) => {
  const { wk_settings = {} } = await chrome.storage.local.get('wk_settings');
  await chrome.storage.local.set({ wk_entries: entries, wk_settings: { ...wk_settings, targetLang: 'tr', secondaryLang: 'en' } });
}, seed);

const page = await ctx.newPage();
await page.goto(url);
await page.waitForFunction(() => CSS.highlights.get('wordkeep')?.size > 0, null, { timeout: 5000 });

const centerOf = (id, word) => page.evaluate(({ id, word }) => {
  const node = [...document.getElementById(id).childNodes].find((n) => n.nodeType === 3 && n.data.includes(word));
  const i = node.data.indexOf(word);
  const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + word.length);
  const s = getSelection(); s.removeAllRanges();
  const b = r.getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
}, { id, word });

// 1. a saved word, underlined on the page, shows its meaning on hover
let at = await centerOf('p2', 'meticulous');
await page.mouse.move(at.x - 60, at.y + 50);
await page.mouse.move(at.x, at.y, { steps: 4 });
await page.waitForTimeout(700);
await page.screenshot({ path: OUT + '2-saved-word.png' });
await page.mouse.move(40, 700);
await page.waitForTimeout(300);

// 2. select a new word and translate it in place
await page.evaluate(() => {
  const node = [...document.getElementById('p2').childNodes].find((n) => n.nodeType === 3 && n.data.includes('sentimental'));
  const i = node.data.indexOf('sentimental');
  const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 'sentimental'.length);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
});
const trigger = page.locator('wordkeep-bubble .trigger');
await trigger.waitFor({ state: 'visible', timeout: 3000 });
await trigger.click();
await page.waitForFunction(() => { const el = document.querySelector('wordkeep-bubble')?.shadowRoot?.querySelector('.tr'); return el && el.textContent && !el.classList.contains('pending'); }, null, { timeout: 10000 });
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '1-translate.png' });

// 3-5. the word list, light and dark, and settings
const opts = await ctx.newPage();
await opts.goto(`chrome-extension://${extId}/options/options.html`);
await opts.waitForTimeout(500);
await opts.mouse.move(640, 330);
await opts.waitForTimeout(200);
await opts.screenshot({ path: OUT + '3-word-list.png' });
await opts.emulateMedia({ colorScheme: 'dark' });
await opts.reload();
await opts.waitForTimeout(400);
await opts.screenshot({ path: OUT + '4-word-list-dark.png' });
await opts.emulateMedia({ colorScheme: 'light' });
await opts.reload();
await opts.locator('#tab-settings').click();
await opts.waitForTimeout(300);
await opts.screenshot({ path: OUT + '5-settings.png' });

// not a store size: the side panel, for design review only
const panel = await ctx.newPage();
await panel.setViewportSize({ width: 380, height: 760 });
await panel.goto(`chrome-extension://${extId}/panel/panel.html`);
await panel.waitForTimeout(500);
await panel.screenshot({ path: new URL('../test/screenshots/panel-review.png', import.meta.url).pathname });

await ctx.close();
server.close();
console.log('wrote', OUT);
