// WordKeep video text. Self-contained (no imports).
// When a video is paused, the frame is read (OCR in the offscreen document, in the language it
// is written in) and invisible, selectable text is laid over the words in the picture, so the
// normal selection card from content.js works on slides and captions inside videos. A small
// button on the picture shows progress and hides or brings back the text.
(() => {
  if (!/^https?:|^file:/.test(location.protocol)) return;
  try { window.__wordkeepVideo?.teardown?.(); } catch { /* ignore */ }
  const life = new AbortController();
  const signal = life.signal;
  window.__wordkeepVideo = { teardown() { life.abort(); clear(); } };

  const t = (key) => { try { return chrome.i18n.getMessage(key) || key; } catch { return key; } };
  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(res || { ok: false, error: 'no response' });
        });
      } catch (e) {
        resolve({ ok: false, error: String(e) });
      }
    });

  const MIN_W = 240, MIN_H = 135; // smaller players are thumbnails or previews
  const ICON_TEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h16v2M12 5v14M9 19h6"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const ICON_SPIN = '<svg class="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
  const BUTTON_CSS = `
    :host { all: initial; position: fixed; z-index: 2147483646; }
    button { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px 0 10px;
      border-radius: 15px; font: 500 13px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI", Roboto, sans-serif;
      color: #fff; background: rgba(28, 28, 30, 0.72); -webkit-backdrop-filter: blur(16px) saturate(180%); backdrop-filter: blur(16px) saturate(180%);
      box-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.18), 0 4px 14px rgba(0, 0, 0, 0.25); cursor: pointer; transition: background 0.15s; }
    button:hover { background: rgba(28, 28, 30, 0.86); }
    button:focus-visible { outline: 2px solid #0a84ff; outline-offset: 2px; }
    button[aria-busy="true"] { cursor: progress; }
    svg { width: 15px; height: 15px; flex: none; }
    .spin { animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation-duration: 2.4s; } }`;
  // light DOM on purpose: content.js reads window.getSelection(), which cannot see into shadow roots
  const LINE_STYLE = 'all:initial;position:absolute;white-space:pre;line-height:1;font-family:Arial,sans-serif;color:transparent;'
    + 'transform-origin:0 0;cursor:text;user-select:text;-webkit-user-select:text;pointer-events:auto;'
    + 'background:rgba(10,132,255,0.10);border-radius:3px;';

  let video = null;      // the paused video the button belongs to
  let host = null, btn = null;
  let layer = null;      // the selectable text over the frame
  let paragraphs = null; // [[{ text, x, y, w, h }]] in 0..1 of the video picture
  let lastW = -1, lastH = -1;
  let token = 0;

  /** Where the picture is drawn inside the element (letterboxing from object-fit). */
  function pictureRect(v) {
    const r = v.getBoundingClientRect();
    const vw = v.videoWidth, vh = v.videoHeight;
    const fit = getComputedStyle(v).objectFit;
    if (!vw || !vh || fit === 'fill') return { left: r.left, top: r.top, width: r.width, height: r.height };
    const s = (fit === 'cover' ? Math.max : Math.min)(r.width / vw, r.height / vh);
    const w = vw * s, h = vh * s;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h };
  }

  // in fullscreen only the fullscreen element and its subtree are painted
  function mountPoint() {
    const fs = document.fullscreenElement;
    return fs && fs !== video && fs.contains(video) ? fs : document.body || document.documentElement;
  }

  function ensureButton() {
    if (host) return;
    host = document.createElement('wordkeep-video');
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = BUTTON_CSS;
    btn = document.createElement('button');
    btn.type = 'button';
    root.append(style, btn);
    btn.addEventListener('click', () => (layer ? removeLayer() : read()));
    // the player must not treat a press on our button as play/pause
    for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) host.addEventListener(type, (e) => e.stopPropagation());
  }

  function setState(state) {
    if (!btn) return;
    const [icon, label] = {
      show: [ICON_TEXT, 'videoTextShow'], hide: [ICON_CLOSE, 'videoTextHide'], reading: [ICON_SPIN, 'videoTextReading'],
      none: [ICON_TEXT, 'videoTextNone'], error: [ICON_TEXT, 'videoTextError'],
    }[state];
    btn.innerHTML = icon;
    btn.append(t(label));
    btn.setAttribute('aria-busy', String(state === 'reading'));
  }

  function show(v) {
    const r = v.getBoundingClientRect();
    if (r.width < MIN_W || r.height < MIN_H || v.ended) return;
    send({ type: 'GET_SETTINGS' }).then((s) => {
      if ((s.ok && s.data.bubbleEnabled === false) || !v.paused || signal.aborted) return;
      if (v === video && host?.isConnected) return;
      clear();
      video = v;
      ensureButton();
      setState('reading');
      mountPoint().appendChild(host);
      resizeObserver.observe(v);
      place();
      // a short wait: pausing to scrub or a quick pause/play should not start a read
      const my = token;
      setTimeout(() => { if (my === token && v === video && v.paused) read(); }, 300);
    });
  }

  function clear() {
    token++;
    removeLayer();
    host?.remove();
    resizeObserver.disconnect();
    video = null;
  }

  async function read() {
    const v = video, my = ++token;
    setState('reading');
    const pic = pictureRect(v);
    let msg, crop = null;
    try {
      if (!v.videoWidth) throw new Error('no frame');
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      msg = { type: 'VIDEO_OCR', image: c.toDataURL('image/png') }; // throws on a cross-origin video without CORS
    } catch {
      // read the pixels off a screenshot of the tab instead, cropped to the visible picture
      const x = Math.max(0, pic.left), y = Math.max(0, pic.top);
      crop = { x, y, w: Math.min(innerWidth, pic.left + pic.width) - x, h: Math.min(innerHeight, pic.top + pic.height) - y };
      msg = { type: 'VIDEO_OCR', crop, vw: innerWidth };
      host.style.visibility = 'hidden'; // keep our own button out of the picture
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    const res = await send(msg);
    if (host) host.style.visibility = '';
    if (my !== token || v !== video) return;
    if (!res.ok) { flash('error', my); return; }
    let paras = res.data.paragraphs;
    // screenshot coordinates are relative to the crop; store them relative to the picture
    if (crop) {
      paras = paras.map((p) => p.map((l) => ({
        ...l,
        y: (crop.y + l.y * crop.h - pic.top) / pic.height, h: (l.h * crop.h) / pic.height,
        words: l.words.map((wd) => ({ text: wd.text, x: (crop.x + wd.x * crop.w - pic.left) / pic.width, w: (wd.w * crop.w) / pic.width })),
      })));
    }
    if (!paras.length) { flash('none', my); return; }
    paragraphs = paras;
    buildLayer();
    setState('hide');
  }

  function flash(state, my) {
    setState(state);
    setTimeout(() => { if (my === token && !layer) setState('show'); }, 2200);
  }

  function buildLayer() {
    layer = document.createElement('wordkeep-ocr');
    layer.setAttribute('style', 'all:initial;display:block;position:fixed;z-index:2147483645;overflow:hidden;pointer-events:none;');
    for (const para of paragraphs) {
      // one <p> per paragraph: content.js keeps the paragraph structure and takes context from it
      const p = document.createElement('p');
      p.setAttribute('style', 'all:initial;display:block;');
      for (const line of para) {
        for (const word of line.words) {
          const span = document.createElement('span');
          span.setAttribute('style', LINE_STYLE);
          span.textContent = word.text + line.gap; // the space keeps words apart in the selected text
          span._wk = { x: word.x, w: word.w, y: line.y, h: line.h, gap: line.gap.length };
          p.append(span);
        }
      }
      layer.append(p);
    }
    for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) layer.addEventListener(type, (e) => e.stopPropagation());
    ensureSelectionStyle();
    mountPoint().appendChild(layer);
    lastW = lastH = -1;
    place();
  }

  function removeLayer() {
    if (!layer) return;
    const sel = window.getSelection();
    if (sel?.anchorNode && layer.contains(sel.anchorNode)) sel.removeAllRanges();
    layer.remove();
    layer = null;
    paragraphs = null;
    setState('show');
  }

  function ensureSelectionStyle() {
    if (document.getElementById('wordkeep-ocr-style')) return;
    const st = document.createElement('style');
    st.id = 'wordkeep-ocr-style';
    // A drag that starts on video text stays in the video, and one that starts on the page
    // never picks up video text: without this the browser selects everything between them.
    st.textContent = 'wordkeep-ocr span::selection { background: rgba(10, 132, 255, 0.4); color: transparent; }'
      + 'html.wordkeep-ocr-drag *:not(wordkeep-ocr):not(wordkeep-ocr *) { user-select: none !important; -webkit-user-select: none !important; }'
      + 'html.wordkeep-page-drag wordkeep-ocr span { user-select: none !important; -webkit-user-select: none !important; pointer-events: none !important; }';
    (document.head || document.documentElement).appendChild(st);
  }

  function place() {
    if (!video) return;
    const pic = pictureRect(video);
    if (host) {
      host.style.left = Math.max(4, pic.left + 12) + 'px';
      host.style.top = Math.max(4, pic.top + 12) + 'px';
    }
    if (!layer) return;
    Object.assign(layer.style, { left: pic.left + 'px', top: pic.top + 'px', width: pic.width + 'px', height: pic.height + 'px' });
    if (pic.width === lastW && pic.height === lastH) return;
    lastW = pic.width;
    lastH = pic.height;
    const spans = [...layer.querySelectorAll('span')];
    for (const s of spans) {
      const b = s._wk;
      Object.assign(s.style, { left: b.x * pic.width + 'px', top: b.y * pic.height + 'px', fontSize: b.h * pic.height + 'px', transform: 'none' });
    }
    // stretch each word to its width in the picture (measure all, then write all)
    const range = document.createRange();
    const natural = spans.map((s) => {
      const node = s.firstChild;
      range.setStart(node, 0);
      range.setEnd(node, node.length - s._wk.gap);
      return range.getBoundingClientRect().width;
    });
    spans.forEach((s, i) => { if (natural[i] > 0) s.style.transform = `scaleX(${(s._wk.w * pic.width) / natural[i]})`; });
  }

  const resizeObserver = new ResizeObserver(() => place());
  let raf = 0;
  const onViewportChange = () => {
    if (!video) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(place);
  };

  const on = (type, fn, opts) => document.addEventListener(type, fn, { capture: true, signal, ...opts });
  // media events do not bubble, but they do pass through the document in the capture phase
  on('pause', (e) => { if (e.target.localName === 'video') show(e.target); });
  on('seeked', (e) => { if (e.target.localName === 'video' && e.target.paused) show(e.target); });
  for (const type of ['play', 'seeking', 'emptied']) on(type, (e) => { if (e.target === video) clear(); });
  on('fullscreenchange', () => {
    if (!video) return;
    if (host) mountPoint().appendChild(host);
    if (layer) mountPoint().appendChild(layer);
    lastW = -1;
    place();
  });
  on('mousedown', (e) => {
    if (!layer || e.button !== 0) return;
    document.documentElement.classList.add(layer.contains(e.target) ? 'wordkeep-ocr-drag' : 'wordkeep-page-drag');
  });
  const endDrag = () => document.documentElement.classList.remove('wordkeep-ocr-drag', 'wordkeep-page-drag');
  on('mouseup', endDrag);
  signal.addEventListener('abort', endDrag);
  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true, signal });
  window.addEventListener('resize', onViewportChange, { signal });
})();
