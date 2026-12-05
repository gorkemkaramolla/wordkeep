// End-to-end test for text in videos: pause a video showing a slide, the frame is read on its
// own, select a word from the OCR layer and get the normal WordKeep card. Covers both frame
// paths: a same-origin video (pixels read from a canvas) and a cross-origin one without CORS
// (pixels read from a tab screenshot), the latter in fullscreen like a course player; and
// slides in Turkish, Russian and Japanese (their models download from the CDN: needs network).
// Run: pnpm test:e2e   (needs `pnpm install` to have vendored the OCR engine)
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
  console.log(`[video] ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failed++;
};

// slides like the course videos: a title and bullets on the left, a dark area on the right
const SLIDES = {
  en: ['DevOps defined', 'Recognition that working in', '  silos does not work', 'Development and operations', '  engineers working together'],
  tr: ['Çevik yazılım geliştirme', 'Küçük ekipler hızlı çalışır', 'Müşteriyle sürekli iletişim', 'Değişikliğe açık olmak önemlidir'],
  ru: ['Гибкая разработка', 'Небольшие команды работают быстро', 'Постоянное общение с клиентом', 'Готовность к изменениям'],
  ja: ['アジャイル開発', '小さなチームで素早く作業する', '顧客と継続的に話し合う', '変化を受け入れることが大切です'],
};
const DRAW = (lang) => `function drawSlide(c) {
  const lines = ${JSON.stringify(SLIDES[lang])};
  const g = c.getContext('2d');
  g.fillStyle = '#fbfdff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#123a8c'; g.font = 'bold 64px ${lang === 'en' ? 'monospace' : 'sans-serif'}'; g.fillText(lines[0], 70, 110);
  g.font = '40px ${lang === 'en' ? 'monospace' : 'sans-serif'}';
  lines.slice(1).forEach((s, i) => g.fillText(s, 70, 220 + i * 60));
  g.fillStyle = '#1e2a44'; g.fillRect(860, 200, 330, 470);
}`;

const PAGE1 = (lang) => `<!doctype html><meta charset="utf-8"><title>video same-origin</title>
<body style="margin:20px;background:#eee">
<canvas id="c" width="1280" height="720" hidden></canvas>
<video id="v" muted playsinline style="width:960px;height:540px;background:#000"></video>
<p id="below" style="font:20px sans-serif;margin:16px 0">Page text below the video that must stay out of a video selection.</p>
<script>${DRAW(lang)}
const c = document.getElementById('c'); drawSlide(c);
setInterval(() => drawSlide(c), 100); // keep frames flowing in the stream
const v = document.getElementById('v'); v.srcObject = c.captureStream(10);
window.recordWebm = () => new Promise((resolve) => {
  const rec = new MediaRecorder(c.captureStream(10), { mimeType: 'video/webm' }); const parts = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  rec.onstop = async () => { const b = new Blob(parts, { type: 'video/webm' }); const bytes = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const x of bytes) s += String.fromCharCode(x); resolve(btoa(s)); };
  rec.start(); setTimeout(() => rec.stop(), 1500);
});
</script></body>`;

let webm = null;
const PAGE2 = (src) => `<!doctype html><meta charset="utf-8"><title>video cross-origin</title>
<body style="margin:0;background:#fff">
<button id="fs" style="position:absolute;top:4px;right:4px;z-index:5">fullscreen</button>
<div id="player" style="position:relative;width:900px;height:506px;margin:60px 0 0 40px;background:#000;user-select:none">
  <video id="v" muted playsinline preload="auto" src="${src}" style="width:100%;height:100%"></video>
  <div id="bar" style="position:absolute;left:0;right:0;bottom:0;height:40px;background:rgba(0,0,0,.5)"></div>
</div>
<script>
document.getElementById('fs').onclick = () => document.getElementById('player').requestFullscreen();
// a player that toggles playback on a click anywhere in it
document.getElementById('player').addEventListener('click', () => { window.playerClicks = (window.playerClicks || 0) + 1; });
</script></body>`;

const server = http.createServer((req, res) => {
  if (req.url === '/v.webm') { res.setHeader('content-type', 'video/webm'); res.end(webm); return; }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  const lang = new URL(req.url, 'http://x').searchParams.get('lang') || 'en';
  res.end(req.url === '/two' ? PAGE2(`http://localhost:${server.address().port}/v.webm`) : PAGE1(lang));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'wk-video-')), {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--window-size=1280,900', '--autoplay-policy=no-user-gesture-required'],
  viewport: { width: 1280, height: 860 },
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const errors = [];
ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(`${p.url()}: ${e.message}`)));

const button = (page) => page.locator('wordkeep-video button');
const layerText = (page) => page.evaluate(() => document.querySelector('wordkeep-ocr')?.innerText || '');
/** Double-click a word in the OCR layer, like a reader would. */
async function dblclickWord(page, word) {
  const pt = await page.evaluate((w) => {
    for (const s of document.querySelectorAll('wordkeep-ocr span')) {
      const i = s.textContent.indexOf(w);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(s.firstChild, i); r.setEnd(s.firstChild, i + w.length);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    return null;
  }, word);
  if (pt) await page.mouse.dblclick(pt.x, pt.y);
  return pt;
}

/* ---- 1. same-origin video: frame read from a canvas ---- */
const page = await ctx.newPage();
await page.goto(base + '/one');
await page.evaluate(() => { const v = document.getElementById('v'); return v.play().then(() => new Promise((r) => setTimeout(r, 400))).then(() => v.pause()); });
let t0 = Date.now();
await button(page).waitFor({ state: 'visible', timeout: 5000 });
check('pausing starts reading by itself', (await button(page).innerText()).includes('Reading'));
await page.waitForSelector('wordkeep-ocr span', { timeout: 30000 });
const text1 = await layerText(page);
check('OCR finds the slide text', /silos/i.test(text1) && /DevOps/i.test(text1), `${Date.now() - t0}ms: ${JSON.stringify(text1.slice(0, 120))}`);
check('dark area produces no text', !(await page.evaluate(() => [...document.querySelectorAll('wordkeep-ocr span')].some((s) => parseFloat(s.style.left) > 640))));
check('button now hides the text', (await button(page).innerText()).includes('Hide text'));
await dblclickWord(page, 'silos');
await page.locator('wordkeep-bubble .trigger').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
check('selecting a word shows the WordKeep trigger', await page.locator('wordkeep-bubble .trigger').isVisible(), await page.evaluate(() => getSelection().toString()));
await page.screenshot({ path: SHOTS + 'v1-video-select.png' });
// drags: inside the video, from the video out to the page, and from the page into the video
const wordAt = (w) => page.evaluate((w) => { const s = [...document.querySelectorAll('wordkeep-ocr span')].find((x) => x.textContent.trim() === w); const b = s.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, l: b.left + 2, r: b.right - 2 }; }, w);
const drag = async (from, to) => { await page.mouse.click(5, 5); await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 }); await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up(); return page.evaluate(() => getSelection().toString().replace(/\s+/g, ' ').trim()); };
const silos = await wordAt('silos'), work = await wordAt('work');
const below = await page.evaluate(() => { const b = document.getElementById('below').getBoundingClientRect(); return { x: b.left + 200, y: b.top + b.height / 2 }; });
let got = await drag({ x: silos.l, y: silos.y }, { x: work.r, y: work.y });
check('dragging across words selects exactly them', got === 'silos does not work', got);
got = await drag({ x: silos.l, y: silos.y }, below);
check('a drag from the video does not pick up page text', got.startsWith('silos') && !/Page text/.test(got), got.slice(0, 80));
got = await drag({ x: below.x, y: below.y }, { x: silos.x, y: silos.y });
check('a drag from the page does not pick up video text', !/silos|DevOps|engineers/.test(got), got.slice(0, 80));
await page.mouse.click(5, 5);
await page.evaluate(() => document.getElementById('v').play());
await page.waitForTimeout(300);
check('playing removes the layer and the button', await page.evaluate(() => !document.querySelector('wordkeep-ocr') && !document.querySelector('wordkeep-video')?.isConnected));
webm = Buffer.from(await page.evaluate(() => window.recordWebm()), 'base64');

/* ---- 2. cross-origin video without CORS, in fullscreen: frame read from a screenshot ---- */
const page2 = await ctx.newPage();
await page2.goto(base + '/two');
await page2.click('#fs');
await page2.waitForFunction(() => document.fullscreenElement?.id === 'player');
await page2.evaluate(() => { const v = document.getElementById('v'); return v.play().then(() => new Promise((r) => setTimeout(r, 500))).then(() => v.pause()); });
await button(page2).waitFor({ state: 'visible', timeout: 5000 });
const tainted = await page2.evaluate(() => { const v = document.getElementById('v'); const c = document.createElement('canvas'); c.width = 8; c.height = 8; c.getContext('2d').drawImage(v, 0, 0); try { c.toDataURL(); return false; } catch { return true; } });
check('cross-origin frame taints the canvas', tainted);
check('button lives inside the fullscreen player', await page2.evaluate(() => document.fullscreenElement.contains(document.querySelector('wordkeep-video'))));
t0 = Date.now();
await page2.waitForSelector('wordkeep-ocr span', { timeout: 30000 });
const text2 = await layerText(page2);
check('screenshot path finds the slide text', /silos/i.test(text2), `${Date.now() - t0}ms: ${JSON.stringify(text2.slice(0, 120))}`);
await dblclickWord(page2, 'engineers');
await page2.locator('wordkeep-bubble .trigger').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
check('card UI is shown inside fullscreen', await page2.evaluate(() => document.fullscreenElement.contains(document.querySelector('wordkeep-bubble'))) && await page2.locator('wordkeep-bubble .trigger').isVisible());
check('selecting on the layer did not reach the player', !(await page2.evaluate(() => window.playerClicks)));
await page2.screenshot({ path: SHOTS + 'v2-video-fullscreen.png' });
await button(page2).click();
check('hide removes the layer', await page2.evaluate(() => !document.querySelector('wordkeep-ocr')));
check('pressing the button did not reach the player', !(await page2.evaluate(() => window.playerClicks)));

/* ---- 3. other languages: read again with the language's own model ---- */
const EXPECT = { tr: /Değişikliğe|Müşteriyle|Küçük/, ru: /команды|клиентом|изменениям/, ja: /チーム|顧客|変化/ };
for (const lang of Object.keys(EXPECT)) {
  const p = await ctx.newPage();
  await p.goto(base + '/one?lang=' + lang);
  t0 = Date.now();
  await p.evaluate(() => { const v = document.getElementById('v'); return v.play().then(() => new Promise((r) => setTimeout(r, 400))).then(() => v.pause()); });
  await p.waitForSelector('wordkeep-ocr span', { timeout: 60000 }).catch(() => {});
  const text = await layerText(p);
  check(`${lang} slide is read in its own script`, EXPECT[lang].test(text), `${Date.now() - t0}ms: ${JSON.stringify(text.slice(0, 100))}`);
  if (lang === 'ja') await p.screenshot({ path: SHOTS + 'v3-video-ja.png' });
  await p.close();
}

check('no page errors', errors.length === 0, errors.join(' | '));
await ctx.close();
server.close();
console.log(failed ? `[video] ${failed} failed` : '[video] all passed');
process.exitCode = failed ? 1 : 0;
