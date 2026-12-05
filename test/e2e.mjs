// End-to-end smoke test: loads the unpacked extension in Chromium, saves from the bubble,
// checks dedupe/dismissal/edge cases, and screenshots popup + manager into test/screenshots/.
// Run: pnpm test            (English UI)
//      UI_LANG=tr pnpm test (Turkish UI)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EXT = new URL('../extension', import.meta.url).pathname;
const SHOTS = new URL('./screenshots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const OUT = SHOTS + (process.env.UI_LANG ? process.env.UI_LANG + '-' : '');
const log = (...a) => console.log('[e2e]', ...a);
// Chrome Web Store screenshots must be exactly 1280x800
const STORE = new URL('../store/screenshots/', import.meta.url).pathname;
mkdirSync(STORE, { recursive: true });
const storeShot = (pg, name) => (process.env.UI_LANG ? null : pg.screenshot({ path: STORE + name, clip: { x: 0, y: 0, width: 1280, height: 800 } }));

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="theme-color" content="#6d28d9"><title>Test doc — WordKeep</title>
<style>body{font:16px/1.6 Georgia,serif;max-width:720px;margin:40px auto;padding:0 20px;color:#222}</style></head>
<body><h1>Service workers</h1>
<p id="p1">A service worker is an event-driven worker registered against an origin and a path. It takes the form of a JavaScript file that can control the web page it is associated with, intercepting and modifying navigation and resource requests, and caching resources in a very granular fashion.</p>
<p id="p2">Service workers are ubiquitous in modern progressive web apps. They run in a separate thread and are therefore non-blocking.</p>
<div class="callout" style="display:flex;gap:10px;border:1px solid #cc9;border-radius:10px;padding:12px;margin:4px 0 12px"><div style="width:16px;height:79px;background:#cc9;flex:none"></div><div><span>Rate limits without billing: a callout that follows the paragraph, like the docs site.</span></div></div>
<div id="darkbox" style="background:#0f172a;color:#e2e8f0;padding:24px;border-radius:12px;font-family:Georgia,serif"><p id="p4">Inside this dark panel the card should turn dark and borrow the page's violet accent and serif font.</p><a href="#">a violet link</a></div>
<p id="ar" dir="rtl" lang="ar" style="font-size:18px">هذه جملة عربية للاختبار تُكتب من اليمين إلى اليسار.</p>
<textarea id="ta" rows="3" cols="60">Selecting text inside this textarea must not show the bubble.</textarea>
<p id="p5">Some sites show their own bubble after you select text, like asking an assistant; ours must step aside.</p>
<script>document.addEventListener('mouseup',()=>setTimeout(()=>{const s=getSelection();if(s.isCollapsed||!s.toString().includes('assistant'))return;const r=s.getRangeAt(0).getBoundingClientRect();let b=document.getElementById('rival');if(!b){b=document.createElement('div');b.id='rival';b.textContent='Ask assistant';b.style.cssText='position:fixed;z-index:9999;background:#333;color:#fff;padding:6px 10px;border-radius:8px;font:13px sans-serif';document.body.appendChild(b);}b.style.left=(r.right-20)+'px';b.style.top=(r.top-40)+'px';},100));document.addEventListener('mousedown',()=>document.getElementById('rival')?.remove());</script>
<p id="p3" style="margin-top:900px">Bottom paragraph: the bubble must flip above this selection near the viewport edge.</p>
</body></html>`;

const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(PAGE); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/doc`;

const userDir = mkdtempSync(join(tmpdir(), 'wk-prof-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--window-size=1280,900', `--lang=${process.env.UI_LANG || 'en-US'}`],
  viewport: { width: 1280, height: 860 },
  locale: 'en-US',
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;
log('extension id', extId);
const errors = [];
ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(`${p.url()}: ${e.message}`)));

/* ---- 1. translate via SW message (from an extension page) ---- */
const probe = await ctx.newPage();
await probe.goto(`chrome-extension://${extId}/panel/panel.html`);
const tr = await probe.evaluate(() => chrome.runtime.sendMessage({ type: 'TRANSLATE', text: 'ubiquitous' }));
log('translate(ubiquitous) ->', JSON.stringify(tr));
const trLong = await probe.evaluate(() => chrome.runtime.sendMessage({ type: 'TRANSLATE', text: 'x'.repeat(501) }));
log('translate(501 chars) ->', JSON.stringify(trLong));
await probe.close();

/* ---- 2. content bubble ---- */
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`page: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
await page.goto(url);
await page.waitForTimeout(500);

async function selectWord(selector, word) {
  await page.evaluate(({ selector, word }) => {
    const el = document.querySelector(selector);
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes(word));
    const i = node.textContent.indexOf(word);
    const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + word.length);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }, { selector, word });
  const box = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down(); await page.mouse.up();
  // mouseup collapses nothing since we re-select right after
  await page.evaluate(({ selector, word }) => {
    const el = document.querySelector(selector);
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes(word));
    const i = node.textContent.indexOf(word);
    const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + word.length);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
  }, { selector, word });
}

const bubble = page.locator('wordkeep-bubble .wk');
const triggerBtn = page.locator('wordkeep-bubble .trigger');
async function openCard(selector, word) {
  await selectWord(selector, word);
  // an already saved selection opens the card by itself; otherwise press the trigger
  await Promise.race([triggerBtn.waitFor({ state: 'visible', timeout: 3000 }), bubble.waitFor({ state: 'visible', timeout: 3000 })]);
  if (!(await bubble.isVisible())) await triggerBtn.click();
  await bubble.waitFor({ state: 'visible', timeout: 3000 });
}
await selectWord('#p1', 'granular');
await triggerBtn.waitFor({ state: 'visible', timeout: 3000 });
log('trigger shown, card hidden before click:', !(await bubble.isVisible()));
await page.screenshot({ path: OUT + '0-trigger.png' });
await triggerBtn.click();
await bubble.waitFor({ state: 'visible', timeout: 3000 });
await page.waitForFunction(() => { const el = document.querySelector('wordkeep-bubble')?.shadowRoot?.querySelector('.tr'); return el && !el.classList.contains('pending'); }, null, { timeout: 10000 });
log('bubble src:', await page.locator('wordkeep-bubble .src').innerText(), '| tr:', await page.locator('wordkeep-bubble .tr').innerText(), '| lang:', await page.locator('wordkeep-bubble .lang').innerText());
await page.screenshot({ path: OUT + '1-bubble-word.png' });
await storeShot(page, '1-translate.png');

await page.locator('wordkeep-bubble .save').click();
await page.waitForTimeout(400);
log('after save button:', await page.locator('wordkeep-bubble .save').getAttribute('title'));
await page.screenshot({ path: OUT + '2-bubble-saved.png' });
await storeShot(page, '2-save.png');
await page.waitForTimeout(1500);
log('bubble hidden after save:', !(await bubble.isVisible()));

// sentence selection
await openCard('#p2', 'They run in a separate thread and are therefore non-blocking.');
await page.waitForFunction(() => { const el = document.querySelector('wordkeep-bubble')?.shadowRoot?.querySelector('.tr'); return el && !el.classList.contains('pending'); }, null, { timeout: 10000 });
await page.screenshot({ path: OUT + '3-bubble-sentence.png' });
await page.locator('wordkeep-bubble .save').click();
await page.waitForTimeout(1800);

// dedupe: "granular" is saved now, so selecting it opens the card without the trigger
await selectWord('#p1', 'granular');
await bubble.waitFor({ state: 'visible', timeout: 3000 });
log('saved word opens card without trigger:', !(await triggerBtn.isVisible()));
await page.waitForTimeout(800);
log('dedupe chip:', await page.locator('wordkeep-bubble .chip').innerText().catch(() => '(none)'));
await page.locator('wordkeep-bubble .save').click();
await page.waitForTimeout(400);
log('dedupe save label:', await page.locator('wordkeep-bubble .save').getAttribute('title'));
await page.screenshot({ path: OUT + '4-bubble-dedupe.png' });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
log('hidden after Escape:', !(await bubble.isVisible()));

// textarea must not trigger
await page.click('#ta');
await page.evaluate(() => { const ta = document.querySelector('#ta'); ta.focus(); ta.setSelectionRange(0, 9); });
await page.mouse.move(300, 300);
await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })));
await page.waitForTimeout(300);
log('no trigger for textarea:', !(await triggerBtn.isVisible()));

// find the test tab id (no "tabs" permission: probe each tab for our content script)
const testTabId = await sw.evaluate(async () => {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) { try { const r = await chrome.tabs.sendMessage(tab.id, { type: 'GET_SELECTION' }); if (r) return tab.id; } catch {} }
  return null;
});
log('test tab id found:', testTabId !== null);

// re-injection (what happens on extension update): the new copy must replace the old one
await sw.evaluate((tabId) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] }), testTabId);
await page.waitForTimeout(200);
log('hosts after re-inject:', await page.evaluate(() => document.querySelectorAll('wordkeep-bubble').length));
await selectWord('#p1', 'origin');
await triggerBtn.waitFor({ state: 'visible', timeout: 3000 });
log('trigger works after re-inject:', await triggerBtn.isVisible());
await page.keyboard.press('Escape');

// article mode through the real handler (as the side panel switch does): card opens without the trigger
const probe2 = await ctx.newPage();
await probe2.goto(`chrome-extension://${extId}/panel/panel.html`);
log('SET_ARTICLE_MODE ->', JSON.stringify(await probe2.evaluate((tabId) => chrome.runtime.sendMessage({ type: 'SET_ARTICLE_MODE', tabId, on: true }), testTabId)));
await probe2.close();
await page.bringToFront();
await page.waitForTimeout(300);
log('article-mode toast:', await page.locator('wordkeep-bubble .toast').innerText().catch(() => '(none)'));
await selectWord('#p2', 'ubiquitous');
await bubble.waitFor({ state: 'visible', timeout: 3000 });
await page.waitForFunction(() => { const el = document.querySelector('wordkeep-bubble')?.shadowRoot?.querySelector('.tr'); return el && !el.classList.contains('pending'); }, null, { timeout: 10000 });
log('article mode instant card:', await page.locator('wordkeep-bubble .tr').innerText());
await page.screenshot({ path: OUT + '3b-article-mode.png' });
await page.keyboard.press('Escape');
await sw.evaluate(async (tabId) => {
  await chrome.storage.session.set({ articleTabs: {} });
  try { await chrome.tabs.sendMessage(tabId, { type: 'ARTICLE_MODE', on: false }); } catch {}
}, testTabId);

// trigger follows the end of the selection: forward drag -> right, backward drag -> left, RTL -> left
async function drag(selector, word, backward) {
  const b = await page.evaluate(({ selector, word }) => { const el = document.querySelector(selector); const n = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes(word)); const i = n.textContent.indexOf(word); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + word.length); const k = r.getBoundingClientRect(); return { l: k.left, r: k.right, y: k.top + k.height / 2 }; }, { selector, word });
  const [x0, x1] = backward ? [b.r - 1, b.l + 1] : [b.l + 1, b.r - 1];
  await page.mouse.click(30, 30); // clear any selection first: pressing on selected text starts a text drag, not a new selection
  await triggerBtn.waitFor({ state: 'hidden', timeout: 3000 });
  await page.mouse.move(x0, b.y); await page.mouse.down(); await page.mouse.move(x1, b.y, { steps: 6 }); await page.mouse.up();
  await triggerBtn.waitFor({ state: 'visible', timeout: 3000 });
  await page.waitForTimeout(350);
  const tb = await triggerBtn.boundingBox();
  return { triggerCenter: Math.round(tb.x + tb.width / 2), selLeft: Math.round(b.l), selRight: Math.round(b.r) };
}
let d = await drag('#p2', 'progressive', false); log('forward drag  -> trigger right of selection:', d.triggerCenter > d.selRight, JSON.stringify(d));
await page.keyboard.press('Escape');
d = await drag('#p2', 'progressive', true); log('backward drag -> trigger left of selection:', d.triggerCenter < d.selLeft, JSON.stringify(d));
await page.keyboard.press('Escape');
await triggerBtn.waitFor({ state: 'hidden', timeout: 3000 });
await selectWord('#ar', 'عربية'); await triggerBtn.waitFor({ state: 'visible', timeout: 3000 }); await page.waitForTimeout(350);
{ const tb = await triggerBtn.boundingBox(); const k = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { l: r.left, r: r.right }; }); log('RTL forward   -> trigger left of selection:', tb.x + tb.width / 2 < k.l, JSON.stringify({ t: Math.round(tb.x + tb.width / 2), l: Math.round(k.l), r: Math.round(k.r) })); }
await page.screenshot({ path: OUT + '0b-trigger-rtl.png' });
await page.keyboard.press('Escape');

// triple-click selects the paragraph (Chrome extends it to the next block): trigger stays at the paragraph's last line
{
  await page.mouse.click(30, 30); await triggerBtn.waitFor({ state: 'hidden', timeout: 3000 });
  const pb = await page.locator('#p2').boundingBox();
  await page.mouse.click(pb.x + 40, pb.y + 10, { clickCount: 3 });
  await triggerBtn.waitFor({ state: 'visible', timeout: 3000 }); await page.waitForTimeout(350);
  const tb = await triggerBtn.boundingBox();
  const lastLine = await page.evaluate(() => { const rs = [...getSelection().getRangeAt(0).getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5); const l = rs[rs.length - 1]; return { right: l.right, top: l.top, bottom: l.bottom }; });
  const onSel = await page.evaluate(({ x, y, w, h }) => [...getSelection().getRangeAt(0).getClientRects()].some((r) => x < r.right - 2 && x + w > r.left + 2 && y < r.bottom - 2 && y + h > r.top + 2), { x: tb.x, y: tb.y, w: tb.width, h: tb.height });
  const ok = tb.x >= lastLine.right - 2 && tb.y + tb.height >= lastLine.top - 40 && tb.y <= lastLine.bottom + 10 && !onSel;
  log('triple-click -> trigger at paragraph end:', ok, JSON.stringify({ trigger: [Math.round(tb.x), Math.round(tb.y)], lastLine: [Math.round(lastLine.right), Math.round(lastLine.top)] }));
  await page.screenshot({ path: OUT + '0d-trigger-triple.png' });
  await page.keyboard.press('Escape');
}
// drag released far from the text (into empty space to the right): trigger must stay on the selection
{
  await page.mouse.click(30, 30); await triggerBtn.waitFor({ state: 'hidden', timeout: 3000 });
  const b = await page.evaluate(() => { const n = document.querySelector('#p2').firstChild; const i = n.textContent.indexOf('ubiquitous'); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 10); const k = r.getBoundingClientRect(); return { l: k.left, r: k.right, y: k.top + k.height / 2, bottom: k.bottom }; });
  await page.mouse.move(b.l + 1, b.y); await page.mouse.down(); await page.mouse.move(b.r - 1, b.y, { steps: 4 }); await page.mouse.move(1200, b.y + 6, { steps: 4 }); await page.mouse.up();
  await triggerBtn.waitFor({ state: 'visible', timeout: 3000 }); await page.waitForTimeout(350);
  const tb = await triggerBtn.boundingBox();
  const selR = await page.evaluate(() => { const rs = [...getSelection().getRangeAt(0).getClientRects()].filter((r) => r.width > 0.5); return Math.max(...rs.map((r) => r.right)); });
  log('far release -> trigger hugs the selection end:', Math.abs(tb.x - selR) < 40, JSON.stringify({ triggerX: Math.round(tb.x), selRight: Math.round(selR) }));
  await page.keyboard.press('Escape');
}

// collision: a rival bubble appears 100 ms after mouseup where our trigger would sit
{
  const d2 = await drag('#p5', 'assistant', false);
  await page.waitForTimeout(600);
  const r = await page.evaluate(() => { const a = document.getElementById('rival').getBoundingClientRect(); const t = document.querySelector('wordkeep-bubble').shadowRoot.querySelector('.trigger').getBoundingClientRect(); const overlap = !(t.right < a.left || t.left > a.right || t.bottom < a.top || t.top > a.bottom); return { overlap, rival: [Math.round(a.left), Math.round(a.top), Math.round(a.right), Math.round(a.bottom)], trigger: [Math.round(t.left), Math.round(t.top), Math.round(t.right), Math.round(t.bottom)] }; });
  log('rival bubble -> trigger moved out of the way:', !r.overlap, JSON.stringify(r));
  await page.screenshot({ path: OUT + '0c-trigger-rival.png' });
  await page.keyboard.press('Escape');
}

// page-aware theme: dark section with a violet theme-color
await openCard('#p4', 'borrow');
await page.waitForTimeout(500);
const themed = await page.evaluate(() => { const c = document.querySelector('wordkeep-bubble').shadowRoot.querySelector('.wk'); const cs = getComputedStyle(c); return { dark: c.classList.contains('dark'), bg: c.style.getPropertyValue('--bg'), accent: c.style.getPropertyValue('--accent'), font: cs.getPropertyValue('--page-font').slice(0, 20), saveBg: getComputedStyle(c.querySelector('.save')).backgroundColor }; });
log('adaptive theme:', JSON.stringify(themed));
await page.screenshot({ path: OUT + '3c-adaptive-dark.png' });
await page.keyboard.press('Escape');
await openCard('#p1', 'registered');
await page.waitForTimeout(400);
log('adaptive on light page:', JSON.stringify(await page.evaluate(() => { const c = document.querySelector('wordkeep-bubble').shadowRoot.querySelector('.wk'); return { light: c.classList.contains('light'), accent: c.style.getPropertyValue('--accent') }; })));
await page.screenshot({ path: OUT + '3d-adaptive-light.png' });
await page.keyboard.press('Escape');

// bottom edge flip
await page.evaluate(() => document.querySelector('#p3').scrollIntoView({ block: 'end' }));
await page.waitForTimeout(200);
await openCard('#p3', 'viewport edge');
await page.waitForTimeout(900);
const pos = await page.evaluate(() => { const c = document.querySelector('wordkeep-bubble').shadowRoot.querySelector('.wk').getBoundingClientRect(); const s = getSelection().getRangeAt(0).getBoundingClientRect(); return { bubbleBottom: Math.round(c.bottom), bubbleTop: Math.round(c.top), selTop: Math.round(s.top), vh: innerHeight }; });
log('edge position:', JSON.stringify(pos));
await page.screenshot({ path: OUT + '5-bubble-edge.png' });
await page.keyboard.press('Escape');

// GET_SELECTION path (used by context menu/shortcut)
await selectWord('#p1', 'intercepting');
await page.keyboard.press('Escape');
const viaSw = await sw.evaluate(async () => {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    try { const sel = await chrome.tabs.sendMessage(tab.id, { type: 'GET_SELECTION' }); if (sel?.text) return sel; } catch {}
  }
  return null;
});
log('GET_SELECTION ->', JSON.stringify(viaSw));

await sw.evaluate(async () => {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) { try { await chrome.tabs.sendMessage(tab.id, { type: 'SAVED_TOAST', entry: { text: 'intercepting', translation: 'yakalama' }, deduped: false }); } catch {} }
});
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '5b-toast.png' });
{
  const lang = await sw.evaluate(() => chrome.storage.local.get('wk_entries').then((r) => (r.wk_entries || []).map((e) => `${e.srcLang}>${e.dstLang}`)));
  log('languages stored:', JSON.stringify(lang));
}
const entries = await sw.evaluate(() => chrome.storage.local.get('wk_entries').then((r) => r.wk_entries));
log('entries:', JSON.stringify(entries.map((e) => ({ text: e.text, tr: e.translation, type: e.type, seen: e.seenCount, ctx: e.context.slice(0, 60), src: e.sourceTitle }))));

/* ---- 3. popup ---- */
const popup = await ctx.newPage();
await popup.setViewportSize({ width: 380, height: 760 });
await popup.goto(`chrome-extension://${extId}/panel/panel.html`);
await popup.waitForTimeout(500);
await popup.screenshot({ path: OUT + '6-popup.png' });
log('popup items:', await popup.locator('.item').count());

/* ---- 4. options ---- */
const opts = await ctx.newPage();
await opts.goto(`chrome-extension://${extId}/options/options.html`);
await opts.waitForTimeout(500);
await opts.screenshot({ path: OUT + '7-options.png', fullPage: true });
log('options rows:', await opts.locator('#rows .row').count());
// inline edit
await opts.locator('#rows .row').first().hover();
await opts.locator('#rows .row').first().locator('.icon-btn').nth(1).click();
await opts.locator('.row.editing input.input').fill('docs, mdn');
await opts.locator('.row.editing textarea.input').nth(2).fill('a note');
await opts.locator('.row.editing .btn.primary').click();
await opts.waitForTimeout(400);
log('after edit tags:', await opts.locator('#rows .row').first().locator('.tag').allInnerTexts());
await opts.setViewportSize({ width: 480, height: 900 });
await opts.waitForTimeout(300);
await opts.screenshot({ path: OUT + '8b-options-narrow.png', fullPage: true });
await opts.setViewportSize({ width: 1000, height: 860 });
await opts.waitForTimeout(300);
await opts.screenshot({ path: OUT + '8c-options-medium.png', fullPage: true });
await opts.setViewportSize({ width: 1280, height: 860 });
await opts.screenshot({ path: OUT + '8-options-edited.png', fullPage: true });
await storeShot(opts, '3-manager.png');
await opts.locator('#tab-settings').click();
await opts.waitForTimeout(200);
await opts.screenshot({ path: OUT + '9-settings.png', fullPage: true });
await storeShot(opts, '4-settings.png');

// dark mode
await opts.emulateMedia({ colorScheme: 'dark' });
await opts.reload(); // Chromium keeps stale computed custom properties after a live scheme switch
await opts.waitForTimeout(300);
await opts.locator('#tab-manager').click();
await opts.waitForTimeout(200);
await opts.screenshot({ path: OUT + '10-options-dark.png', fullPage: true });
await storeShot(opts, '5-manager-dark.png');
await popup.emulateMedia({ colorScheme: 'dark' });
await popup.reload();
await popup.waitForTimeout(300);
log('dark popup computed:', JSON.stringify(await popup.evaluate(() => {
  const cs = (sel, prop) => getComputedStyle(document.querySelector(sel)).getPropertyValue(prop);
  return { scheme: matchMedia('(prefers-color-scheme: dark)').matches, body: cs('body', 'background-color'), q: cs('#q', 'background-color'), qColor: cs('#q', 'color'), gear: cs('#btn-settings', 'color'), focused: document.activeElement?.id };
})));
await popup.screenshot({ path: OUT + '11-popup-dark.png' });

log('page errors:', errors.length ? errors : 'none');
if (errors.length) process.exitCode = 1;
await ctx.close();
server.close();
