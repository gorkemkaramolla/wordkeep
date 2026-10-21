// WordKeep content script. Self-contained (no imports).
// Default: a small trigger button appears at the end of a text selection; pressing it
// opens the translation card. In article mode (per page) or with the global
// "translate instantly" setting, the card opens immediately.
(() => {
  if (!/^https?:|^file:/.test(location.protocol)) return;
  // A previous copy may be running (extension reloaded, or re-injected): hand over cleanly.
  try { window.__wordkeep?.teardown?.(); } catch { /* ignore */ }
  document.querySelectorAll('wordkeep-bubble').forEach((el) => el.remove());
  const life = new AbortController();
  const signal = life.signal;
  window.__wordkeep = { teardown() { life.abort(); document.querySelectorAll('wordkeep-bubble').forEach((el) => el.remove()); } };
  // An orphaned copy from before an extension reload has no teardown hook and may still
  // try to mount its own UI later; keep removing anything that is not ours.
  const sweeper = new MutationObserver(() => {
    document.querySelectorAll('wordkeep-bubble').forEach((el) => { if (el !== host) el.remove(); });
  });
  sweeper.observe(document.documentElement, { childList: true });
  signal.addEventListener('abort', () => sweeper.disconnect());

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
  let settings = { bubbleEnabled: true, adaptiveTheme: true, autoTranslate: false, maxChars: 500, articleMode: false };
  send({ type: 'GET_SETTINGS' }).then((r) => {
    if (r.ok) settings = { ...settings, ...r.data };
  });
  try {
    const onStorage = (changes, area) => {
      if (area === 'local' && changes.wk_settings) {
        settings = { ...settings, ...(changes.wk_settings.newValue || {}) };
        if (!settings.bubbleEnabled) hideAll();
      }
    };
    chrome.storage.onChanged.addListener(onStorage);
    signal.addEventListener('abort', () => { try { chrome.storage.onChanged.removeListener(onStorage); } catch { /* orphaned */ } });
  } catch {
    /* extension reloaded; this frame's script is orphaned */
  }

  /* ---------- styles ---------- */
  const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI Variable", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const CSS = `
    :host { all: initial; position: fixed; top: 0; left: 0; z-index: 2147483647; pointer-events: none; }
    * { box-sizing: border-box; }
    .wk, .trigger, .toast {
      --bg: rgba(255, 255, 255, 0.82); --bg-solid: #ffffff; --fg: #1d1d1f; --fg-2: rgba(60, 60, 67, 0.64); --fg-3: rgba(60, 60, 67, 0.32);
      --line: rgba(0, 0, 0, 0.08); --edge: rgba(255, 255, 255, 0.7); --fill: rgba(120, 120, 128, 0.14); --fill-2: rgba(120, 120, 128, 0.22);
      --accent: #007aff; --accent-hover: #0071e3; --accent-press: #0062c4; --green: #34c759;
      --chip: rgba(0, 122, 255, 0.12); --chip-fg: #0066d6;
      --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 12px 36px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.06);
      --shadow-sm: 0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 4px 14px rgba(0, 0, 0, 0.14), 0 1px 3px rgba(0, 0, 0, 0.08);
      color-scheme: light;
    }
    .wk.dark, .trigger.dark, .toast.dark {
      --bg: rgba(44, 44, 46, 0.82); --bg-solid: #2c2c2e; --fg: #f5f5f7; --fg-2: rgba(235, 235, 245, 0.64); --fg-3: rgba(235, 235, 245, 0.32);
      --line: rgba(255, 255, 255, 0.08); --edge: rgba(255, 255, 255, 0.1); --fill: rgba(120, 120, 128, 0.28); --fill-2: rgba(120, 120, 128, 0.4);
      --accent: #0a84ff; --accent-hover: #2b95ff; --accent-press: #0070e0; --green: #30d158;
      --chip: rgba(10, 132, 255, 0.22); --chip-fg: #6fb4ff;
      --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.6), 0 12px 36px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.35);
      --shadow-sm: 0 0 0 0.5px rgba(0, 0, 0, 0.6), 0 4px 14px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.3);
      color-scheme: dark;
    }
    @media (prefers-color-scheme: dark) {
      .wk:not(.light), .trigger:not(.light), .toast:not(.light) {
        --bg: rgba(44, 44, 46, 0.82); --bg-solid: #2c2c2e; --fg: #f5f5f7; --fg-2: rgba(235, 235, 245, 0.64); --fg-3: rgba(235, 235, 245, 0.32);
        --line: rgba(255, 255, 255, 0.08); --edge: rgba(255, 255, 255, 0.1); --fill: rgba(120, 120, 128, 0.28); --fill-2: rgba(120, 120, 128, 0.4);
        --accent: #0a84ff; --accent-hover: #2b95ff; --accent-press: #0070e0; --green: #30d158;
        --chip: rgba(10, 132, 255, 0.22); --chip-fg: #6fb4ff;
        --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.6), 0 12px 36px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.35);
        --shadow-sm: 0 0 0 0.5px rgba(0, 0, 0, 0.6), 0 4px 14px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.3);
        color-scheme: dark;
      }
    }
    .material { background: var(--bg); -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%); }

    /* trigger: small round button at the end of the selection */
    .trigger {
      position: fixed; pointer-events: auto; width: 32px; height: 32px; border-radius: 50%; padding: 0; border: 0; cursor: pointer;
      display: grid; place-content: center; color: var(--accent);
      box-shadow: var(--shadow-sm), inset 0 0.5px 0 var(--edge);
      opacity: 0; transform: scale(0.6); transform-origin: var(--origin, 0% 100%); visibility: hidden;
      transition: opacity 120ms cubic-bezier(0.22, 1, 0.36, 1), transform 200ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 200ms, box-shadow 120ms;
    }
    .trigger:not(.show) { pointer-events: none; }
    .trigger.show { opacity: 1; transform: none; visibility: visible; transition-delay: 0s; }
    .trigger:hover { transform: scale(1.06); }
    .trigger:active { transform: scale(0.94); transition-duration: 60ms; }
    .trigger:focus-visible { box-shadow: var(--shadow-sm), 0 0 0 3.5px rgba(0, 122, 255, 0.4); }
    .trigger svg { width: 18px; height: 18px; display: block; }

    /* card */
    .wk {
      position: fixed; pointer-events: auto;
      font: 400 14px/1.45 ${FONT}; letter-spacing: -0.006em;
      --page-font: ${FONT}; -webkit-font-smoothing: antialiased;
      color: var(--fg); border-radius: 16px; box-shadow: var(--shadow), inset 0 0.5px 0 var(--edge);
      width: max-content; min-width: 260px; max-width: min(440px, calc(100vw - 24px)); padding: 14px 14px 12px;
      opacity: 0; transform: scale(0.94); transform-origin: var(--origin, 50% 0%); visibility: hidden;
      transition: opacity 140ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 220ms;
    }
    .wk:not(.show) { pointer-events: none; }
    .wk.show { opacity: 1; transform: none; visibility: visible; transition-delay: 0s; }
    .wk.measure { visibility: hidden; opacity: 0; transition: none; }
    .head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 0 2px; }
    .src {
      color: var(--fg-2); font-size: 13px; line-height: 1.4; letter-spacing: -0.003em; min-width: 0;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere;
    }
    .alts { margin-top: 5px; padding: 0 2px; color: var(--fg-2); font-size: 13.5px; line-height: 1.45; letter-spacing: -0.003em; overflow-wrap: anywhere; }
    .alts span + span::before { content: '·'; color: var(--fg-3); margin: 0 6px; }
    .wk.word .src { font-size: 13px; }
    .src, .tr { font-family: var(--page-font); }
    .tr { margin-top: 6px; padding: 0 2px; overflow-wrap: anywhere; max-height: min(42vh, 320px); overflow: auto; overscroll-behavior: contain; }
    .wk.word .tr { font-size: 19px; font-weight: 600; letter-spacing: -0.018em; line-height: 1.25; }
    .wk.sentence .tr { font-size: 15px; font-weight: 400; letter-spacing: -0.008em; line-height: 1.5; }
    .tr.muted, .tr.pending { color: var(--fg-2) !important; font-size: 14px !important; font-weight: 500 !important; letter-spacing: -0.006em !important; line-height: 1.4 !important; }
    .tr.pending { color: var(--fg-3) !important; }
    .tr.pending::after { content: ""; display: inline-block; width: 1em; text-align: left; animation: dots 1.2s steps(4, end) infinite; }
    @keyframes dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }
    .row { display: flex; align-items: center; gap: 4px; margin-top: 12px; }
    .lang { font-size: 11px; font-weight: 600; letter-spacing: 0.06em; color: var(--fg-3); white-space: nowrap; flex: none; font-variant-numeric: tabular-nums; }
    .chip { font-size: 12px; font-weight: 600; letter-spacing: 0; color: var(--chip-fg); background: var(--chip); border-radius: 999px; padding: 4px 9px; white-space: nowrap; margin-right: 4px; }
    .spacer { flex: 1; }
    button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font: 600 14px/1 ${FONT}; letter-spacing: -0.006em; -webkit-user-select: none; user-select: none;
      transition: background 100ms cubic-bezier(0.22, 1, 0.36, 1), color 100ms, transform 100ms cubic-bezier(0.22, 1, 0.36, 1); }
    button:focus-visible { box-shadow: 0 0 0 3.5px rgba(0, 122, 255, 0.4); }
    button:active { transform: scale(0.96); transition-duration: 60ms; }
    .save { background: var(--accent); color: #fff; height: 34px; padding: 0 10px 0 9px; border-radius: 999px; margin-left: 6px; gap: 3px; white-space: nowrap; }
    .save:hover { background: var(--accent-hover); }
    .save:active { background: var(--accent-press); }
    .save[disabled] { cursor: default; background: var(--green); transform: none; }
    .save .mark { width: 18px; height: 18px; display: block; }
    .save .state { width: 14px; height: 14px; display: block; stroke: currentColor; fill: none; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
    .save.busy .state { animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .icon { width: 32px; height: 32px; border-radius: 50%; color: var(--fg-2); }
    .icon:hover { background: var(--fill); color: var(--fg); }
    .icon:active { background: var(--fill-2); transform: scale(0.92); }
    .icon svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }

    /* toast */
    .toast {
      position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%) translateY(10px) scale(0.98);
      pointer-events: none; opacity: 0;
      transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
      font: 500 14px/1.4 ${FONT}; letter-spacing: -0.006em; color: var(--fg);
      border-radius: 999px; padding: 10px 18px; max-width: 70vw;
      box-shadow: var(--shadow), inset 0 0.5px 0 var(--edge); display: flex; align-items: center; gap: 9px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .toast.show { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
    .toast b { font-weight: 600; color: var(--accent); }
    .toast .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); flex: none; box-shadow: 0 0 0 3px rgba(52, 199, 89, 0.2); }
    .toast .dot.off { background: var(--fg-3); box-shadow: none; }
    @media (prefers-reduced-motion: reduce) { .wk, .trigger, .toast, button { transition: opacity 120ms ease !important; transform: none !important; } .tr.pending::after { animation: none; content: "…"; } }
    @media (prefers-reduced-transparency: reduce) { .material { background: var(--bg-solid); -webkit-backdrop-filter: none; backdrop-filter: none; } }
  `;

  const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const ICON_MARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l3.2 12L12 9.5l4.8 8.5L20 6"/></svg>';
  const ICON_MARK_SMALL = '<svg class="mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l3.2 12L12 9.5l4.8 8.5L20 6"/></svg>';
  const ICON_PLUS = '<svg class="state" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
  const ICON_SPIN = '<svg class="state" viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
  const ICON_DONE = '<svg class="state" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';

  let host, root, card, trigger, srcEl, trEl, altsEl, chipEl, langEl, saveBtn, copyBtn, toastEl;

  function ensureUI() {
    if (host) return;
    host = document.createElement('wordkeep-bubble');
    root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;

    trigger = document.createElement('button');
    trigger.className = 'trigger material';
    trigger.type = 'button';
    trigger.innerHTML = ICON_MARK;
    trigger.title = t('triggerTitle');
    trigger.setAttribute('aria-label', t('triggerTitle'));

    card = document.createElement('div');
    card.className = 'wk material';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'WordKeep');

    const head = document.createElement('div'); head.className = 'head';
    srcEl = document.createElement('div'); srcEl.className = 'src';
    langEl = document.createElement('span'); langEl.className = 'lang'; langEl.hidden = true;
    head.append(srcEl, langEl);
    trEl = document.createElement('div'); trEl.className = 'tr';
    altsEl = document.createElement('div'); altsEl.className = 'alts'; altsEl.hidden = true;
    const row = document.createElement('div'); row.className = 'row';
    chipEl = document.createElement('span'); chipEl.className = 'chip'; chipEl.hidden = true;
    const spacer = document.createElement('span'); spacer.className = 'spacer';
    copyBtn = iconButton(ICON_COPY, t('copy'));
    const closeBtn = iconButton(ICON_CLOSE, t('close'));
    saveBtn = document.createElement('button');
    saveBtn.className = 'save';
    saveBtn.type = 'button';
    setSaveState('idle');
    row.append(chipEl, spacer, copyBtn, closeBtn, saveBtn);
    card.append(head, trEl, altsEl, row);

    toastEl = document.createElement('div');
    toastEl.className = 'toast material';
    toastEl.setAttribute('role', 'status');

    root.append(style, trigger, card, toastEl);
    (document.documentElement || document.body).appendChild(host);

    // keep the page selection alive while interacting with our UI
    for (const el of [trigger, card]) {
      el.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      el.addEventListener('mouseup', (e) => e.stopPropagation());
    }
    trigger.addEventListener('click', () => { if (current) openCard(); });
    saveBtn.addEventListener('click', onSave);
    copyBtn.addEventListener('click', onCopy);
    closeBtn.addEventListener('click', hideAll);
    card.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideAll(); });
  }

  function setSaveState(state) {
    const label = state === 'done' ? t('saved') : t('save');
    saveBtn.innerHTML = ICON_MARK_SMALL + (state === 'busy' ? ICON_SPIN : state === 'done' ? ICON_DONE : ICON_PLUS); // static markup
    saveBtn.classList.toggle('busy', state === 'busy');
    saveBtn.disabled = state !== 'idle';
    saveBtn.title = label;
    saveBtn.setAttribute('aria-label', label);
  }

  function iconButton(svg, label) {
    const b = document.createElement('button');
    b.className = 'icon';
    b.type = 'button';
    b.innerHTML = svg; // static markup, never user data
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  }

  /* ---------- state ---------- */
  let current = null; // { text, context, translation, rect, endRect, type }
  let seq = 0;
  let translateTimer = null;
  let hideTimer = null;
  let toastTimer = null;
  let cardOpen = false;

  const wordCount = (s) => s.split(' ').length;

  function showTrigger(sel) {
    ensureUI();
    clearTimeout(hideTimer);
    current = { ...sel, translation: '' };
    applyTheme(sel.theme);
    cardOpen = false;
    card.classList.remove('show');
    placeTrigger();
    trigger.classList.add('show');
    scheduleRecheck();
  }

  function openCard() {
    ensureUI();
    clearTimeout(hideTimer);
    const { text } = current;
    const mySeq = ++seq;
    cardOpen = true;
    trigger.classList.remove('show');

    card.classList.toggle('word', current.type === 'word');
    card.classList.toggle('sentence', current.type !== 'word');
    srcEl.textContent = text;
    srcEl.title = text;
    chipEl.hidden = true;
    langEl.hidden = true;
    altsEl.hidden = true;
    altsEl.replaceChildren();
    setSaveState('idle');

    setTranslation(t('translating'), 'pending');
    clearTimeout(translateTimer);
    translateTimer = setTimeout(async () => {
      const r = await send({ type: 'TRANSLATE', text });
      if (mySeq !== seq) return;
      if (r.ok) {
        current.translation = r.data.translation;
        setTranslation(r.data.translation);
        const from = (r.data.detectedLang || '').toUpperCase(), to = (r.data.to || '').toUpperCase();
        langEl.textContent = from && to ? `${from} → ${to}` : to;
        langEl.hidden = !to;
        const alts = (current.type === 'word' && Array.isArray(r.data.alternatives) ? r.data.alternatives : []).slice(0, 4);
        if (alts.length) {
          altsEl.replaceChildren(...alts.map((a) => { const sp = document.createElement('span'); sp.textContent = a; return sp; }));
          altsEl.hidden = false;
        }
      } else {
        setTranslation(r.code === 'too_long' ? t('selectionTooLong') : t('translationUnavailable'), 'muted');
      }
      placeCard();
    }, 120);

    send({ type: 'EXISTS', text }).then((r) => {
      if (mySeq !== seq || !r.ok || !r.data.exists) return;
      chipEl.textContent = `${t('alreadySaved')} · ${t('seenTimes', r.data.entry.seenCount || 1)}`;
      chipEl.hidden = false;
      if (!current.translation && r.data.entry.translation) {
        current.translation = r.data.entry.translation;
        setTranslation(current.translation);
      }
      placeCard();
    });

    placeCard();
    card.classList.add('show');
    scheduleRecheck();
  }

  function setTranslation(text, mode) {
    trEl.textContent = text;
    trEl.className = 'tr' + (mode ? ' ' + mode : '');
  }

  const PAD = 10;

  /** True when a floating layer that is not part of the selected text sits at (x, y). */
  function obstacleAt(x, y) {
    let stack;
    try { stack = document.elementsFromPoint(x, y); } catch { return false; }
    const anchor = current?.anchorEl;
    for (const el of stack) {
      if (el === host) continue;
      if (el === document.documentElement || el === document.body) return false;
      let n = el;
      while (n && n !== document.body && n !== document.documentElement) {
        const pos = getComputedStyle(n).position;
        if (pos === 'fixed' || pos === 'absolute' || pos === 'sticky') return !(anchor && n.contains(anchor));
        n = n.parentElement;
      }
      return false; // ordinary flow content (the page text itself)
    }
    return false;
  }
  const rectBlocked = (left, top, w, h) => {
    const i = Math.min(6, w / 4, h / 4);
    const pts = [[left + w / 2, top + h / 2], [left + i, top + i], [left + w - i, top + i], [left + i, top + h - i], [left + w - i, top + h - i]];
    return pts.some(([x, y]) => x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight && obstacleAt(x, y));
  };

  let recheckTimers = [];
  function scheduleRecheck() {
    // Other extensions and sites (e.g. "Ask ChatGPT") show their own bubble a moment after
    // mouseup; look again so we can step out of their way.
    recheckTimers.forEach(clearTimeout);
    recheckTimers = [180, 480].map((ms) => setTimeout(() => { if (current) (cardOpen ? placeCard() : placeTrigger()); }, ms));
  }

  function placeTrigger() {
    if (!current) return;
    const f = current.focus || { x: current.endRect.right, top: current.endRect.top, bottom: current.endRect.bottom, side: 'right' };
    const size = 32, gap = 6;
    const cy = (f.top + f.bottom) / 2;
    const horiz = (side) => (side === 'left'
      ? [[f.x - size - gap, f.top - size - 2, '100%', '100%'], [f.x - size - gap, cy - size / 2, '100%', '50%'], [f.x - size - gap, f.bottom + 2, '100%', '0%']]
      : [[f.x + gap, f.top - size - 2, '0%', '100%'], [f.x + gap, cy - size / 2, '0%', '50%'], [f.x + gap, f.bottom + 2, '0%', '0%']]);
    const vert = (side) => (side === 'above'
      ? [[f.x - size / 2, f.top - size - gap, '50%', '100%'], [f.x + gap, f.top - size - gap, '0%', '100%']]
      : [[f.x - size / 2, f.bottom + gap, '50%', '0%'], [f.x + gap, f.bottom + gap, '0%', '0%']]);
    let cands;
    if (f.side === 'above' || f.side === 'below') cands = [...vert(f.side), ...vert(f.side === 'above' ? 'below' : 'above')];
    else cands = [...horiz(f.side), ...horiz(f.side === 'left' ? 'right' : 'left'), [f.x - size / 2, f.top - size - gap, '50%', '100%'], [f.x - size / 2, f.bottom + gap, '50%', '0%']];
    const onScreen = ([l, tp]) => l >= PAD && tp >= PAD && l + size <= window.innerWidth - PAD && tp + size <= window.innerHeight - PAD;
    let pick = cands.find((c) => onScreen(c) && !rectBlocked(c[0], c[1], size, size))
      || cands.find(onScreen) || cands[0];
    let [left, top, originX, originY] = pick;
    left = Math.max(PAD, Math.min(left, window.innerWidth - size - PAD));
    top = Math.max(PAD, Math.min(top, window.innerHeight - size - PAD));
    trigger.style.setProperty('--origin', `${originX} ${originY}`);
    trigger.style.left = `${Math.round(left)}px`;
    trigger.style.top = `${Math.round(top)}px`;
  }

  function placeCard() {
    if (!current) return;
    const { rect } = current;
    card.classList.add('measure');
    const w = card.offsetWidth, h = card.offsetHeight;
    card.classList.remove('measure');
    const gap = 10;
    let left = rect.left + rect.width / 2 - w / 2;
    left = Math.max(PAD, Math.min(left, window.innerWidth - w - PAD));
    const above = rect.top - h - gap, below = rect.bottom + gap;
    const fitsAbove = above >= PAD, fitsBelow = below + h <= window.innerHeight - PAD;
    let top;
    if (fitsAbove && !rectBlocked(left, above, w, h)) top = above; // above by default: the text below stays selectable
    else if (fitsBelow && !rectBlocked(left, below, w, h)) top = below;
    else if (fitsAbove) top = above;
    else if (fitsBelow) top = below;
    else top = Math.max(PAD, Math.min(above, window.innerHeight - h - PAD));
    const isBelow = top >= rect.bottom;
    const anchorX = Math.max(14, Math.min(w - 14, rect.left + rect.width / 2 - left));
    card.style.setProperty('--origin', `${Math.round(anchorX)}px ${isBelow ? '0%' : '100%'}`);
    card.style.top = `${Math.round(top)}px`;
    card.style.left = `${Math.round(left)}px`;
  }

  function hideAll() {
    if (!host) return;
    seq++;
    recheckTimers.forEach(clearTimeout);
    clearTimeout(translateTimer);
    clearTimeout(hideTimer);
    card.classList.remove('show');
    trigger.classList.remove('show');
    current = null;
    cardOpen = false;
  }

  async function onSave() {
    if (!current || saveBtn.disabled) return;
    const snapshot = current;
    setSaveState('busy');
    const r = await send({ type: 'SAVE', text: snapshot.text, translation: snapshot.translation, context: snapshot.context, ...pageMeta() });
    if (current !== snapshot) return;
    if (!r.ok) {
      setSaveState('idle');
      setTranslation(r.code === 'too_long' ? t('selectionTooLong') : t('translationUnavailable'), 'muted');
      return;
    }
    const { entry, deduped } = r.data;
    if (entry.translation && !snapshot.translation) setTranslation(entry.translation);
    setSaveState('done');
    if (deduped) {
      chipEl.textContent = `${t('alreadySaved')} · ${t('seenTimes', entry.seenCount)}`;
      chipEl.hidden = false;
    }
    placeCard();
    hideTimer = setTimeout(hideAll, 1400);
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

  /* ---------- page-aware theme ---------- */

  const parseColor = (str) => {
    const m = /rgba?\(([^)]+)\)/.exec(str || '');
    if (!m) return null;
    const [r, g, b, a = '1'] = m[1].split(/[\s,/]+/).filter(Boolean);
    return { r: +r, g: +g, b: +b, a: +a };
  };
  const luminance = ({ r, g, b }) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (c1, c2) => { const a = luminance(c1), b = luminance(c2); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const rgbToHsl = ({ r, g, b }) => {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
    return { h, s, l };
  };
  const hslToRgb = ({ h, s, l }) => {
    const k = (n) => (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return { r: Math.round(f(0) * 255), g: Math.round(f(8) * 255), b: Math.round(f(4) * 255) };
  };
  const rgba = ({ r, g, b }, a) => `rgba(${r}, ${g}, ${b}, ${a})`;
  const WHITE = { r: 255, g: 255, b: 255 }, BLACK = { r: 29, g: 29, b: 31 };

  /** Effective background behind a node: first ancestor with an opaque-enough color. */
  function backgroundBehind(node) {
    let el = node?.nodeType === 1 ? node : node?.parentElement;
    let acc = null;
    while (el && el !== document.documentElement.parentNode) {
      const cs = getComputedStyle(el);
      const c = parseColor(cs.backgroundColor);
      if (c && c.a > 0) {
        if (!acc) acc = c;
        else acc = { r: acc.r + (c.r - acc.r) * (1 - acc.a) * c.a, g: acc.g + (c.g - acc.g) * (1 - acc.a) * c.a, b: acc.b + (c.b - acc.b) * (1 - acc.a) * c.a, a: acc.a + c.a * (1 - acc.a) };
        if (acc.a >= 0.95) return acc;
      }
      el = el.parentElement;
    }
    if (acc && acc.a >= 0.5) return acc;
    const scheme = getComputedStyle(document.documentElement).colorScheme || '';
    const dark = scheme.includes('dark') || (!scheme.includes('light') && matchMedia('(prefers-color-scheme: dark)').matches);
    return dark ? { r: 28, g: 28, b: 30, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  }

  /** The page's accent: theme-color meta, else the color of a nearby link. */
  function pageAccent(node, dark) {
    const candidates = [];
    const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
    const pick = metas.find((m) => !m.media || matchMedia(m.media).matches) || metas[0];
    if (pick?.content) {
      const probe = document.createElement('span');
      probe.style.color = pick.content;
      probe.style.display = 'none';
      document.documentElement.appendChild(probe);
      candidates.push(parseColor(getComputedStyle(probe).color));
      probe.remove();
    }
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const scope = el?.closest('article, main, [role="main"]') || document.body;
    const link = scope?.querySelector('a[href]:not([class*="logo" i])');
    if (link) candidates.push(parseColor(getComputedStyle(link).color));
    for (const c of candidates) {
      if (!c || c.a < 0.9) continue;
      const hsl = rgbToHsl(c);
      if (hsl.s < 0.25 || hsl.l < 0.08 || hsl.l > 0.92) continue; // grays, near-black, near-white: not an accent
      return { hsl, dark };
    }
    return null;
  }

  /** Normalise an accent so white text on it and the tinted chip text both stay legible. */
  function accentTokens(hsl, bg) {
    let btn = { ...hsl, s: Math.min(hsl.s, 0.9) };
    for (let i = 0; i < 12 && contrast(hslToRgb(btn), WHITE) < 3; i++) btn.l -= 0.04;
    let text = { ...hsl };
    const dark = luminance(bg) < 0.4;
    for (let i = 0; i < 14 && contrast(hslToRgb(text), bg) < 4.5; i++) text.l += dark ? 0.04 : -0.04;
    const b = hslToRgb(btn);
    return {
      accent: rgba(b, 1),
      hover: rgba(hslToRgb({ ...btn, l: Math.max(0, btn.l - 0.05) }), 1),
      press: rgba(hslToRgb({ ...btn, l: Math.max(0, btn.l - 0.1) }), 1),
      chip: rgba(hslToRgb(hsl), dark ? 0.24 : 0.14),
      chipFg: rgba(hslToRgb(text), 1),
    };
  }

  const MONO = /mono|courier|consolas|menlo|code|fira|jetbrains|source code|sfmono|ui-monospace/i;

  function detectTheme(range) {
    const node = range.commonAncestorContainer;
    const bg = backgroundBehind(node);
    const dark = luminance(bg) < 0.4;
    const el = node.nodeType === 1 ? node : node.parentElement;
    const family = el ? getComputedStyle(el).fontFamily : '';
    return { bg, dark, accent: pageAccent(node, dark), font: family && !MONO.test(family) ? family : '' };
  }

  function applyTheme(theme) {
    ensureUI();
    const els = [card, trigger, toastEl];
    const vars = ['--bg', '--bg-solid', '--fg', '--fg-2', '--fg-3', '--line', '--edge', '--fill', '--fill-2', '--accent', '--accent-hover', '--accent-press', '--chip', '--chip-fg', '--page-font'];
    for (const el of els) {
      el.classList.remove('light', 'dark');
      for (const v of vars) el.style.removeProperty(v);
    }
    if (!theme) return;
    const { bg, dark, accent, font } = theme;
    const fg = dark ? WHITE : BLACK;
    // Material tinted with the page's own background; text colors derived from it.
    const set = {
      '--bg': rgba(bg, 0.84),
      '--bg-solid': rgba(bg, 1),
      '--fg': rgba(fg, 1),
      '--fg-2': rgba(fg, 0.64),
      '--fg-3': rgba(fg, 0.34),
      '--line': rgba(fg, 0.08),
      '--edge': dark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(255, 255, 255, 0.7)',
      '--fill': rgba(fg, dark ? 0.16 : 0.1),
      '--fill-2': rgba(fg, dark ? 0.24 : 0.16),
    };
    if (accent) {
      const a = accentTokens(accent.hsl, bg);
      Object.assign(set, { '--accent': a.accent, '--accent-hover': a.hover, '--accent-press': a.press, '--chip': a.chip, '--chip-fg': a.chipFg });
    }
    if (font) set['--page-font'] = font;
    for (const el of els) {
      el.classList.add(dark ? 'dark' : 'light');
      for (const [k, v] of Object.entries(set)) el.style.setProperty(k, v);
    }
  }

  /* ---------- selection handling ---------- */

  const pageMeta = () => ({
    sourceUrl: window.top === window ? location.href : (document.referrer || location.href),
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
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
    const endRect = rects.length ? rects[rects.length - 1] : rect;
    const focus = focusPoint(sel, rects.length ? rects : [rect]);
    let theme = null;
    if (settings.adaptiveTheme) { try { theme = detectTheme(range); } catch { theme = null; } }
    const anchorNode = range.commonAncestorContainer;
    const anchorEl = anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement;
    return { text, rect, endRect, focus, theme, anchorEl, context: extractContext(range, text), type: wordCount(text) <= 2 ? 'word' : 'sentence' };
  }

  /**
   * Where the selection ended (the focus caret: where the pointer was released or the
   * keyboard stopped), and on which side of it the text is NOT. Works for backward
   * selections, right-to-left scripts and vertical writing modes alike, because it only
   * compares the caret with the line box that contains it.
   */
  function focusPoint(sel, rects) {
    let caret = null;
    try {
      const r = document.createRange();
      r.setStart(sel.focusNode, sel.focusOffset);
      r.collapse(true);
      const list = r.getClientRects();
      caret = list.length ? list[0] : r.getBoundingClientRect();
      if (!caret || (caret.width === 0 && caret.height === 0)) caret = null;
    } catch { caret = null; }

    let backward = false;
    try {
      const pos = sel.anchorNode.compareDocumentPosition(sel.focusNode);
      backward = pos === 0 ? sel.focusOffset < sel.anchorOffset : !!(pos & Node.DOCUMENT_POSITION_PRECEDING);
    } catch { /* keep forward */ }

    const el = sel.focusNode?.nodeType === 1 ? sel.focusNode : sel.focusNode?.parentElement;
    const vertical = /^vertical|^sideways/.test(el ? getComputedStyle(el).writingMode : '');

    if (!caret) {
      // No caret box (focus on an element boundary): use the first/last line box instead.
      const line = backward ? rects[0] : rects[rects.length - 1];
      const rtl = el && getComputedStyle(el).direction === 'rtl';
      const atStart = backward !== !!rtl; // start of a line is on the right in RTL
      caret = { left: atStart ? line.left : line.right, right: atStart ? line.left : line.right, top: line.top, bottom: line.bottom, width: 0, height: line.height };
    }
    const cy = (caret.top + caret.bottom) / 2, cx = (caret.left + caret.right) / 2;
    const line = rects.find((r) => cy >= r.top - 1 && cy <= r.bottom + 1 && cx >= r.left - 1 && cx <= r.right + 1)
      || rects.find((r) => cy >= r.top - 1 && cy <= r.bottom + 1) || rects[backward ? 0 : rects.length - 1];
    let side;
    if (vertical) side = cy >= (line.top + line.bottom) / 2 ? 'below' : 'above';
    else side = cx >= (line.left + line.right) / 2 ? 'right' : 'left';
    return { x: cx, top: caret.top, bottom: caret.bottom, side };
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
    if (!s || s.text.length > settings.maxChars) { hideAll(); return; }
    if (current && current.text === s.text) {
      // same selection: just follow it
      Object.assign(current, { rect: s.rect, endRect: s.endRect, focus: s.focus });
      cardOpen ? placeCard() : placeTrigger();
      return;
    }
    const instant = settings.autoTranslate || settings.articleMode;
    showTrigger(s);
    if (instant) openCard();
  }

  function reposition() {
    if (!current) return;
    const s = readSelection();
    if (!s || s.text !== current.text) { hideAll(); return; }
    Object.assign(current, { rect: s.rect, endRect: s.endRect, focus: s.focus });
    cardOpen ? placeCard() : placeTrigger();
  }

  document.addEventListener('mousedown', (e) => {
    if (host && e.composedPath().includes(host)) return;
    if (current) hideAll();
  }, { capture: true, signal });

  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    if (host && e.composedPath().includes(host)) return;
    if (isEditable(e.target)) return;
    setTimeout(maybeShow, 0);
  }, { capture: true, signal });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Shift' && !isEditable(document.activeElement)) setTimeout(maybeShow, 0);
  }, { capture: true, signal });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current) hideAll();
  }, { capture: true, signal });

  document.addEventListener('selectionchange', () => {
    if (!current) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hideAll();
  }, { signal });

  let raf = 0;
  const onViewportChange = () => {
    if (!current) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(reposition);
  };
  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true, signal });
  window.addEventListener('resize', onViewportChange, { signal });

  /* ---------- messages from the service worker ---------- */

  const onRuntimeMessage = (msg, _sender, sendResponse) => {
    if (msg?.type === 'GET_SELECTION') {
      const s = readSelection();
      sendResponse(s ? { text: s.text, context: s.context, ...pageMeta() } : { text: '', context: '' });
      return false;
    }
    if (msg?.type === 'SAVED_TOAST') {
      hideAll();
      if (msg.error) toast(msg.error === 'too_long' ? t('selectionTooLong') : t('translationUnavailable'));
      else toast(msg.deduped ? t('alreadySaved') : t('savedToast'), msg.entry);
      return false;
    }
    if (msg?.type === 'ARTICLE_MODE') {
      settings.articleMode = !!msg.on;
      if (window.top === window) toast(msg.on ? t('articleModeOn') : t('articleModeOff'), null, !msg.on);
      return false;
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  signal.addEventListener('abort', () => { try { chrome.runtime.onMessage.removeListener(onRuntimeMessage); } catch { /* orphaned */ } });

  function toast(label, entry, off = false) {
    ensureUI();
    clearTimeout(toastTimer);
    toastEl.replaceChildren();
    const dot = document.createElement('span'); dot.className = 'dot' + (off ? ' off' : '');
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
