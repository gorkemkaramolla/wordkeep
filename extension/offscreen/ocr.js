// Offscreen document: runs Tesseract on video frames. Lives here because the service worker
// cannot start Web Workers and content scripts cannot start extension-origin workers.
// The service worker decides which language to read with (it has chrome.i18n); this page
// only reads the last frame with the model it is asked for.
/* global Tesseract */
const V = (p) => chrome.runtime.getURL('vendor/tesseract/' + p);
const IDLE_MS = 120_000; // each engine holds ~100 MB of WASM memory; drop them when unused
// the full core (LSTM + legacy): recognition uses LSTM, script detection (OSD) needs legacy
const CORE = V('tesseract-core-simd.wasm.js');

const workers = new Map(); // model name → Promise<worker>
let frame = null;          // the last prepared frame: { job, blob, w, h }
let idleTimer = 0;
let busy = 0;

function getWorker(model) {
  if (!workers.has(model)) {
    // English ships with the extension; other models come from the tesseract.js-data CDN
    // (Tesseract's default) and are cached in IndexedDB after the first download
    const opts = { workerPath: V('worker.min.js'), corePath: CORE, workerBlobURL: false };
    const w = model === 'osd'
      ? Tesseract.createWorker('osd', Tesseract.OEM.TESSERACT_ONLY, { ...opts, legacyCore: true, legacyLang: true })
      : Tesseract.createWorker(model, Tesseract.OEM.LSTM_ONLY, model === 'eng' ? { ...opts, langPath: V(''), cacheMethod: 'none' } : opts);
    w.catch(() => workers.delete(model)); // a failed download may work next time
    // keep English plus the last other language, so a second language does not pile up memory
    for (const [name, other] of workers) if (name !== 'eng') { workers.delete(name); other.then((o) => o.terminate()).catch(() => {}); }
    workers.set(model, w);
  }
  return workers.get(model);
}

/** Crop (screenshot path) and upscale small frames: Tesseract wants ~20px+ letters. */
async function prepare(dataUrl, crop, vw) {
  const blob = await (await fetch(dataUrl)).blob();
  const full = await createImageBitmap(blob);
  // crop arrives in CSS pixels; the screenshot is in device pixels (DPR and zoom)
  const k = crop ? full.width / vw : 1;
  const sx = crop ? Math.max(0, crop.x * k) : 0, sy = crop ? Math.max(0, crop.y * k) : 0;
  const sw = crop ? Math.min(full.width - sx, crop.w * k) : full.width, sh = crop ? Math.min(full.height - sy, crop.h * k) : full.height;
  if (sw < 8 || sh < 8) throw new Error('frame not visible');
  const scale = Math.min(3, Math.max(1, 1600 / sw));
  const canvas = new OffscreenCanvas(Math.round(sw * scale), Math.round(sh * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  full.close();
  return { blob: await canvas.convertToBlob({ type: 'image/png' }), w: canvas.width, h: canvas.height };
}

const BULLET = /^([•·●○◦▪■□◆►▸>*«»©@°✓✔-]+|e|o)$/;

/** Paragraphs of lines, each line with its text and box normalized to 0..1 of the frame. */
function toLines(blocks, w, h, cjk) {
  const out = [];
  for (const block of blocks || []) {
    for (const para of block.paragraphs || []) {
      const lines = [];
      for (const line of para.lines || []) {
        // Tesseract scores correct Chinese/Japanese characters low, so they get a lower bar
        let words = (line.words || []).filter((wd) => wd.confidence >= (cjk ? 10 : 45) && wd.text.trim());
        // a slide bullet is read as a symbol or a lone "e"/"o"; it is not text to learn
        if (!lines.length && words.length > 1 && BULLET.test(words[0].text)) words = words.slice(1);
        if (!words.length) continue;
        const conf = words.reduce((s, wd) => s + wd.confidence, 0) / words.length;
        if (conf < (cjk ? 40 : 50)) continue;
        const x0 = Math.min(...words.map((wd) => wd.bbox.x0)), x1 = Math.max(...words.map((wd) => wd.bbox.x1));
        const y0 = Math.min(...words.map((wd) => wd.bbox.y0)), y1 = Math.max(...words.map((wd) => wd.bbox.y1));
        // Chinese and Japanese are written without spaces; Tesseract splits them per character
        const gap = cjk ? '' : ' ';
        lines.push({
          text: words.map((wd) => wd.text).join(gap), gap, y: y0 / h, h: (y1 - y0) / h,
          // each word keeps its own box: stretching a whole line drifts off the letters on noisy frames
          words: words.map((wd) => ({ text: wd.text, x: wd.bbox.x0 / w, w: (wd.bbox.x1 - wd.bbox.x0) / w })),
        });
      }
      if (lines.length) out.push(lines);
    }
  }
  return out;
}

/** The frame of this job; a later pass of a job reuses it instead of sending it again. */
function frameOf(job) {
  if (frame?.job !== job) throw new Error('frame replaced'); // another tab started a read meanwhile
  return frame;
}

async function recognize({ job, image, crop, vw, model }) {
  if (image) frame = { job, ...(await prepare(image, crop, vw)) };
  const { blob, w, h } = frameOf(job);
  const { data } = await (await getWorker(model)).recognize(blob, {}, { text: false, blocks: true });
  const paragraphs = toLines(data.blocks, w, h, /^(chi|jpn)/.test(model));
  const words = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)));
  return {
    paragraphs,
    text: paragraphs.map((p) => p.map((l) => l.text).join(' ')).join('\n'),
    words: words.length,
    confidence: words.length ? words.reduce((s, wd) => s + wd.confidence, 0) / words.length : 0,
  };
}

async function detectScript({ job }) {
  const { data } = await (await getWorker('osd')).detect(frameOf(job).blob);
  return { script: data.script, confidence: data.script_confidence };
}

async function run(msg) {
  clearTimeout(idleTimer);
  busy++;
  try {
    return msg.type === 'OCR_SCRIPT' ? await detectScript(msg) : await recognize(msg);
  } finally {
    if (--busy === 0) {
      idleTimer = setTimeout(() => {
        for (const w of workers.values()) w.then((o) => o.terminate()).catch(() => {});
        workers.clear();
        frame = null;
      }, IDLE_MS);
    }
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'OCR_RUN' && msg?.type !== 'OCR_SCRIPT') return false;
  run(msg).then((data) => sendResponse({ ok: true, data }), (e) => sendResponse({ ok: false, error: e?.message || String(e) }));
  return true;
});
