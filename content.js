// WordKeep content script. Self-contained (no imports): shows a save bubble
// next to the current text selection and talks to the service worker.
(() => {
  if (window.__wordkeepInjected) return;
  window.__wordkeepInjected = true;
  if (!/^https?:|^file:/.test(location.protocol)) return;

  const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;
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

  /* ---------- settings ---------- */
  let settings = { bubbleEnabled: true, autoTranslate: true, maxChars: 500 };
  send({ type: 'GET_SETTINGS' }).then((r) => {
    if (r.ok) settings = { ...settings, ...r.data };
  });
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.wk_settings) {
        settings = { ...settings, ...(changes.wk_settings.newValue || {}) };
        if (!settings.bubbleEnabled) hide();
      }
    });
  } catch {
    /* extension context invalidated (reload); listeners above simply stop working */
  }

  /* ---------- shadow host ---------- */
  const CSS = `
    :host { all: initial; position: fixed; top: 0; left: 0; z-index: 2147483647; pointer-events: none; }
    * { box-sizing: border-box; }
    .wk, .toast {
      --bg: rgba(255, 255, 255, 0.78); --bg-solid: #ffffff; --fg: #1d1d1f; --fg-2: rgba(60, 60, 67, 0.6); --fg-3: rgba(60, 60, 67, 0.3);
      --line: rgba(0, 0, 0, 0.08); --edge: rgba(255, 255, 255, 0.7); --fill: rgba(120, 120, 128, 0.14); --fill-2: rgba(120, 120, 128, 0.22);
      --accent: #007aff; --accent-hover: #0071e3; --accent-press: #0062c4; --green: #34c759;
      --chip: rgba(0, 122, 255, 0.12); --chip-fg: #0066d6;
      --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 12px 36px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.06);
      color-scheme: light;
    }
    @media (prefers-color-scheme: dark) {
      .wk, .toast {
        --bg: rgba(44, 44, 46, 0.78); --bg-solid: #2c2c2e; --fg: #f5f5f7; --fg-2: rgba(235, 235, 245, 0.6); --fg-3: rgba(235, 235, 245, 0.3);
        --line: rgba(255, 255, 255, 0.08); --edge: rgba(255, 255, 255, 0.1); --fill: rgba(120, 120, 128, 0.28); --fill-2: rgba(120, 120, 128, 0.4);
        --accent: #0a84ff; --accent-hover: #2b95ff; --accent-press: #0070e0; --green: #30d158;
        --chip: rgba(10, 132, 255, 0.22); --chip-fg: #6fb4ff;
        --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.6), 0 12px 36px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.35);
        color-scheme: dark;
      }
    }
    .wk {
      position: fixed; pointer-events: auto;
      font: 400 13px/1.4 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI Variable", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      letter-spacing: -0.003em; -webkit-font-smoothing: antialiased;
      color: var(--fg); background: var(--bg);
      -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%);
      border-radius: 14px; box-shadow: var(--shadow), inset 0 0.5px 0 var(--edge);
      width: max-content; min-width: 224px; max-width: 340px; padding: 11px 11px 9px;
      opacity: 0; transform: scale(0.94); transform-origin: var(--origin, 50% 0%); visibility: hidden;
      transition: opacity 140ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 220ms;
    }
    .wk.show { opacity: 1; transform: none; visibility: visible; transition-delay: 0s; }
    .wk.measure { visibility: hidden; opacity: 0; transition: none; }
    .src { color: var(--fg-2); font-size: 12px; letter-spacing: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 3px; }
    .tr { margin-top: 2px; padding: 0 3px; font-weight: 600; font-size: 15px; letter-spacing: -0.012em; line-height: 1.35; max-height: 6.75em; overflow: auto; overflow-wrap: anywhere; }
    .tr.muted { color: var(--fg-2); font-weight: 500; font-size: 13px; letter-spacing: -0.003em; }
    .tr.pending { color: var(--fg-3); font-weight: 500; font-size: 13px; letter-spacing: -0.003em; }
    .tr.pending::after { content: ""; display: inline-block; width: 1em; text-align: left; animation: dots 1.2s steps(4, end) infinite; }
    @keyframes dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }
    .row { display: flex; align-items: center; gap: 4px; margin-top: 9px; }
    .chip { font-size: 11px; font-weight: 600; letter-spacing: 0.005em; color: var(--chip-fg); background: var(--chip); border-radius: 999px; padding: 3px 8px; white-space: nowrap; margin-right: 2px; }
    .spacer { flex: 1; }
    button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font: inherit; font-weight: 600; letter-spacing: -0.005em; line-height: 1; -webkit-user-select: none; user-select: none;
      transition: background 100ms cubic-bezier(0.22, 1, 0.36, 1), color 100ms, transform 100ms cubic-bezier(0.22, 1, 0.36, 1); will-change: transform; }
    button:focus-visible { box-shadow: 0 0 0 3.5px rgba(0, 122, 255, 0.4); }
    button:active { transform: scale(0.96); transition-duration: 60ms; }
    .save { background: var(--accent); color: #fff; height: 30px; padding: 0 14px; min-width: 78px; border-radius: 8px; margin-left: 4px; white-space: nowrap; }
    .save:hover { background: var(--accent-hover); }
    .save:active { background: var(--accent-press); }
    .save[disabled] { cursor: default; background: var(--green); transform: none; }
    .icon { width: 28px; height: 28px; border-radius: 50%; color: var(--fg-2); }
    .icon:hover { background: var(--fill); color: var(--fg); }
    .icon:active { background: var(--fill-2); transform: scale(0.92); }
    .icon svg { width: 15px; height: 15px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
    .toast {
      position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%) translateY(10px) scale(0.98);
      pointer-events: none; opacity: 0;
      transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
      font: 500 13px/1.4 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI", Roboto, sans-serif; letter-spacing: -0.005em;
      color: var(--fg); background: var(--bg); -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%);
      border-radius: 999px; padding: 9px 16px; max-width: 70vw;
      box-shadow: var(--shadow), inset 0 0.5px 0 var(--edge); display: flex; align-items: center; gap: 8px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .toast.show { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
    .toast b { font-weight: 600; color: var(--accent); }
    .toast .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--green); flex: none; box-shadow: 0 0 0 3px rgba(52, 199, 89, 0.2); }
    @media (prefers-reduced-motion: reduce) { .wk, .toast, button { transition: opacity 120ms ease !important; transform: none !important; } .tr.pending::after { animation: none; content: "…"; } }
    @media (prefers-reduced-transparency: reduce) { .wk, .toast { background: var(--bg-solid); -webkit-backdrop-filter: none; backdrop-filter: none; } }
  `;

  const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" style="stroke:currentColor;fill:none;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round"><path d="M20 6 9 17l-5-5"/></svg>';

  let host, root, card, srcEl, trEl, chipEl, saveBtn, copyBtn, toastEl;

  function ensureUI() {
    if (host) return;
    host = document.createElement('wordkeep-bubble');
    root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;

    card = document.createElement('div');
    card.className = 'wk';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'WordKeep');

    srcEl = document.createElement('div'); srcEl.className = 'src';
    trEl = document.createElement('div'); trEl.className = 'tr';
    const row = document.createElement('div'); row.className = 'row';
    chipEl = document.createElement('span'); chipEl.className = 'chip'; chipEl.hidden = true;
    const spacer = document.createElement('span'); spacer.className = 'spacer';

    copyBtn = iconButton(ICON_COPY, t('copy'));
    const closeBtn = iconButton(ICON_CLOSE, t('close'));
    saveBtn = document.createElement('button');
    saveBtn.className = 'save';
    saveBtn.textContent = t('save');

    row.append(chipEl, spacer, copyBtn, closeBtn, saveBtn);
    card.append(srcEl, trEl, row);

    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');

    root.append(style, card, toastEl);
    (document.documentElement || document.body).appendChild(host);

    saveBtn.addEventListener('click', onSave);
    copyBtn.addEventListener('click', onCopy);
    closeBtn.addEventListener('click', hide);
    card.addEventListener('mousedown', (e) => e.stopPropagation());
    card.addEventListener('mouseup', (e) => e.stopPropagation());
    card.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  }

  function iconButton(svg, label) {
    const b = document.createElement('button');
    b.className = 'icon';
    b.innerHTML = svg; // static markup, never user data
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  }

  /* ---------- state ---------- */
  let current = null; // { text, context, translation, rect }
  let seq = 0;
  let translateTimer = null;
  let hideTimer = null;
  let toastTimer = null;
  let suppressNextMouseup = false;

  function show(text, context, rect) {
    ensureUI();
    clearTimeout(hideTimer);
    current = { text, context, translation: '', rect };
    const mySeq = ++seq;

    srcEl.textContent = text;
    srcEl.title = text;
    chipEl.hidden = true;
    saveBtn.disabled = false;
    saveBtn.textContent = t('save');
    copyBtn.hidden = false;

    if (settings.autoTranslate) {
      setTranslation(t('translating'), 'pending');
      clearTimeout(translateTimer);
      translateTimer = setTimeout(async () => {
        const r = await send({ type: 'TRANSLATE', text });
        if (mySeq !== seq) return;
        if (r.ok) {
          current.translation = r.data.translation;
          setTranslation(r.data.translation);
        } else {
          setTranslation(r.code === 'too_long' ? t('selectionTooLong') : t('translationUnavailable'), 'muted');
        }
        place();
      }, 220);
    } else {
      setTranslation('', 'muted');
      trEl.hidden = true;
    }

    send({ type: 'EXISTS', text }).then((r) => {
      if (mySeq !== seq || !r.ok || !r.data.exists) return;
      chipEl.textContent = `${t('alreadySaved')} · ${t('seenTimes', r.data.entry.seenCount || 1)}`;
      chipEl.hidden = false;
      if (!current.translation && r.data.entry.translation) {
        current.translation = r.data.entry.translation;
        setTranslation(current.translation);
      }
      place();
    });

    place();
    card.classList.add('show');
  }

  function setTranslation(text, mode) {
    trEl.hidden = false;
    trEl.textContent = text;
    trEl.className = 'tr' + (mode ? ' ' + mode : '');
  }

  function place() {
    if (!current) return;
    const { rect } = current;
    card.classList.add('measure');
    const w = card.offsetWidth, h = card.offsetHeight;
    card.classList.remove('measure');
    const pad = 8, gap = 10;
    let top = rect.bottom + gap;
    if (top + h > window.innerHeight - pad) top = rect.top - h - gap;
    if (top < pad) top = Math.min(Math.max(pad, rect.bottom + gap), window.innerHeight - h - pad);
    let left = rect.left + rect.width / 2 - w / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
    const below = top >= rect.bottom;
    const anchorX = Math.max(12, Math.min(w - 12, rect.left + rect.width / 2 - left));
    card.style.setProperty('--origin', `${Math.round(anchorX)}px ${below ? '0%' : '100%'}`);
    card.style.top = `${Math.round(top)}px`;
    card.style.left = `${Math.round(left)}px`;
  }

  function hide() {
    if (!card) return;
    seq++;
    clearTimeout(translateTimer);
    clearTimeout(hideTimer);
    card.classList.remove('show');
    current = null;
  }

  async function onSave() {
    if (!current || saveBtn.disabled) return;
    const snapshot = current;
    saveBtn.disabled = true;
    saveBtn.textContent = '…';
    const r = await send({ type: 'SAVE', text: snapshot.text, translation: snapshot.translation, context: snapshot.context, ...pageMeta() });
    if (current !== snapshot) return;
    if (!r.ok) {
      saveBtn.disabled = false;
      saveBtn.textContent = t('save');
      setTranslation(r.code === 'too_long' ? t('selectionTooLong') : t('translationUnavailable'), 'muted');
      return;
    }
    const { entry, deduped } = r.data;
    if (entry.translation && !snapshot.translation) setTranslation(entry.translation);
    saveBtn.replaceChildren();
    saveBtn.insertAdjacentHTML('afterbegin', ICON_CHECK);
    saveBtn.append(document.createTextNode(' ' + t('saved')));
    if (deduped) {
      chipEl.textContent = `${t('alreadySaved')} · ${t('seenTimes', entry.seenCount)}`;
      chipEl.hidden = false;
    }
    place();
    hideTimer = setTimeout(hide, 1400);
  }

  async function onCopy() {
    if (!current) return;
    const text = current.translation ? `${current.text} — ${current.translation}` : current.text;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      ta.remove();
    }
    copyBtn.title = t('copied');
    setTimeout(() => { if (copyBtn) copyBtn.title = t('copy'); }, 1200);
  }

  /* ---------- selection handling ---------- */

  const pageMeta = () => ({
    sourceUrl: (window.top === window ? location.href : (document.referrer || location.href)),
    sourceTitle: (window.top === window ? document.title : '') || location.hostname,
  });

  const isEditable = (node) => {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el) return false;
    return !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]');
  };

  function readSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const range = sel.getRangeAt(0);
    if (isEditable(range.commonAncestorContainer)) return null;
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;
    return { text, rect, context: extractContext(range, text) };
  }

  function extractContext(range, text) {
    try {
      let node = range.commonAncestorContainer;
      if (node.nodeType !== 1) node = node.parentElement;
      const block = node?.closest('p, li, td, th, dd, dt, blockquote, h1, h2, h3, h4, h5, h6, figcaption, pre, div, article, section') || node;
      const full = (block?.innerText || block?.textContent || '').replace(/\s+/g, ' ').trim();
      if (!full || full.length <= text.length) return '';
      const i = full.indexOf(text);
      if (i === -1) return full.slice(0, 300);
      let start = i, end = i + text.length;
      while (start > 0 && !/[.!?]/.test(full[start - 1])) start--;
      while (end < full.length && !/[.!?]/.test(full[end])) end++;
      end = Math.min(full.length, end + 1);
      let s = full.slice(start, end).trim();
      if (s.length > 300) {
        const mid = Math.max(0, i - start - 120);
        s = (mid > 0 ? '…' : '') + s.slice(mid, mid + 300).trim() + '…';
      }
      return s === text ? '' : s;
    } catch {
      return '';
    }
  }

  function maybeShow() {
    if (!settings.bubbleEnabled) return;
    const s = readSelection();
    if (!s) { hide(); return; }
    if (s.text.length > settings.maxChars) { hide(); return; }
    if (current && current.text === s.text && card?.classList.contains('show')) { current.rect = s.rect; place(); return; }
    show(s.text, s.context, s.rect);
  }

  document.addEventListener('mousedown', (e) => {
    if (host && e.composedPath().includes(host)) { suppressNextMouseup = true; return; }
    suppressNextMouseup = false;
    if (current) hide();
  }, true);

  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    if (suppressNextMouseup) { suppressNextMouseup = false; return; }
    if (isEditable(e.target)) return;
    setTimeout(maybeShow, 0);
  }, true);

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Shift' && !isEditable(document.activeElement)) setTimeout(maybeShow, 0);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current) hide();
  }, true);

  document.addEventListener('selectionchange', () => {
    if (!current) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hide();
  });

  window.addEventListener('scroll', () => { if (current) hide(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (current) hide(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); });

  /* ---------- messages from the service worker ---------- */

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'GET_SELECTION') {
      const s = readSelection();
      sendResponse(s ? { text: s.text, context: s.context, ...pageMeta() } : { text: '', context: '' });
      return false;
    }
    if (msg?.type === 'SAVED_TOAST') {
      hide();
      if (msg.error) toast(msg.error === 'too_long' ? t('selectionTooLong') : t('translationUnavailable'));
      else toast(msg.deduped ? t('alreadySaved') : t('savedToast'), msg.entry);
      return false;
    }
    return false;
  });

  function toast(label, entry) {
    ensureUI();
    clearTimeout(toastTimer);
    toastEl.replaceChildren();
    const dot = document.createElement('span'); dot.className = 'dot';
    toastEl.append(dot, document.createTextNode(label));
    if (entry?.text) {
      const b = document.createElement('b');
      b.textContent = entry.translation ? `${entry.text} → ${entry.translation}` : entry.text;
      toastEl.append(document.createTextNode(' · '), b);
    }
    toastEl.classList.add('show');
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }
})();
