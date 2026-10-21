// WordKeep highlights. Self-contained (no imports), top frame only.
// Saved words are marked where they appear on the page with the CSS Custom Highlight API,
// which paints over text without touching the page's DOM. Hovering one shows its meaning.
// What the reader does with a marked word is a review: peeking at the meaning is a lapse,
// reading past a word that is due without peeking is a weak pass.
(() => {
  if (window.top !== window || !/^https?:|^file:/.test(location.protocol)) return;
  if (!globalThis.CSS?.highlights || typeof Highlight !== 'function') return;
  // pages where the reader mostly writes, or that render text on a canvas
  if (/^(mail\.google\.com|docs\.google\.com|outlook\.(live|office|office365)\.com)$/.test(location.hostname)) return;
  try { window.__wordkeepHighlight?.teardown?.(); } catch { /* ignore */ }
  const life = new AbortController();
  const signal = life.signal;
  window.__wordkeepHighlight = { teardown: () => life.abort() };

  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => resolve(chrome.runtime.lastError ? { ok: false } : res || { ok: false }));
      } catch {
        resolve({ ok: false }); // orphaned after an extension reload
      }
    });

  const NAME = 'wordkeep', NAME_DUE = 'wordkeep-due';
  const MAX_RANGES = 1500, MAX_PER_ENTRY = 20;
  const PEEK_DELAY = 350; // hover this long before the meaning shows
  const PEEK_COUNTS_AFTER = 700; // and this long with it showing before it counts as a lapse
  const SEEN_MS = 4500; // a due word in view this long while the reader is active...
  const PASS_AFTER = 20000; // ...and not peeked at for this long after that, is a pass
  const TOKEN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu;
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'input', 'select', 'option', 'code', 'pre', 'kbd', 'samp', 'svg', 'math', 'head', 'title']);
  const SKIP_SELECTOR = [...SKIP].join(',') + ',[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]';

  const hl = new Highlight(), hlDue = new Highlight();
  hlDue.priority = 1;

  /* ---------- lexicon ---------- */
  let byForm = new Map(); // lower-cased form -> entry
  let maxWords = 1;
  let signature = '';

  async function loadLexicon() {
    const r = await send({ type: 'GET_LEXICON' });
    if (!r.ok || signal.aborted) return;
    const list = r.data || [];
    const next = new Map();
    for (const e of list) for (const f of e.forms) if (!next.has(f)) next.set(f, e);
    const sig = [...next.keys()].sort().join('\n');
    if (sig === signature) {
      // same words, new review state: move ranges between the two highlights in place
      const byId = new Map(list.map((e) => [e.id, e]));
      for (const rec of live) {
        const e = byId.get(rec.entry.id);
        if (!e || e.due === rec.entry.due) { if (e) rec.entry = e; continue; }
        (rec.entry.due ? hlDue : hl).delete(rec.range);
        rec.entry = e;
        (e.due ? hlDue : hl).add(rec.range);
      }
      byForm = next;
      return;
    }
    signature = sig;
    byForm = next;
    maxWords = Math.min(4, Math.max(1, ...[...next.keys()].map((f) => f.split(' ').length)));
    rescanAll();
  }

  /* ---------- ranges ---------- */
  let rangesOf = new WeakMap(); // Text -> rec[]
  const live = new Set(); // rec: { range, entry, node }
  const perEntry = new Map(); // entry id -> Set<rec>

  function addRange(node, start, end, entry) {
    const set = perEntry.get(entry.id) || new Set();
    if (set.size >= MAX_PER_ENTRY || live.size >= MAX_RANGES) return;
    const range = new Range();
    range.setStart(node, start);
    range.setEnd(node, end);
    const rec = { range, entry, node };
    perEntry.set(entry.id, set.add(rec));
    live.add(rec);
    const list = rangesOf.get(node);
    if (list) list.push(rec); else rangesOf.set(node, [rec]);
    (entry.due ? hlDue : hl).add(range);
  }

  function dropRec(rec) {
    hl.delete(rec.range);
    hlDue.delete(rec.range);
    live.delete(rec);
    perEntry.get(rec.entry.id)?.delete(rec);
  }

  function clearNode(node) {
    const list = rangesOf.get(node);
    if (!list) return;
    list.forEach(dropRec);
    rangesOf.delete(node);
  }

  function clearAll() {
    hl.clear(); hlDue.clear(); live.clear(); perEntry.clear();
    rangesOf = new WeakMap();
  }

  /** Mark saved forms in one text node, longest phrase first. */
  function scanText(node) {
    clearNode(node);
    const text = node.data;
    const tokens = [];
    for (const m of text.matchAll(TOKEN)) tokens.push({ s: m.index, e: m.index + m[0].length, w: m[0].toLocaleLowerCase('en') });
    for (let i = 0; i < tokens.length; i++) {
      for (let n = Math.min(maxWords, tokens.length - i); n >= 1; n--) {
        if (n > 1 && !/^\s+$/.test(text.slice(tokens[i + n - 2].e, tokens[i + n - 1].s))) continue;
        const key = n === 1 ? tokens[i].w : tokens.slice(i, i + n).map((x) => x.w).join(' ');
        let entry = byForm.get(key), end = tokens[i + n - 1].e;
        if (!entry && n === 1 && /['’]s$/.test(key)) { entry = byForm.get(key.slice(0, -2)); end -= 2; } // possessive
        if (entry) { addRange(node, tokens[i].s, end, entry); i += n - 1; break; }
      }
    }
  }

  /* ---------- scanning, in idle time ---------- */
  let queue = [];
  let walker = null;
  let idleId = 0;

  const filter = {
    acceptNode(n) {
      if (n.nodeType === 1) return SKIP.has(n.localName) || n.isContentEditable || n.localName.startsWith('wordkeep-') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      return n.data.length > 1 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  };

  function enqueue(node) {
    queue.push(node);
    if (!idleId) idleId = requestIdleCallback(work, { timeout: 1000 });
  }

  function work(deadline) {
    idleId = 0;
    if (signal.aborted || !byForm.size) return;
    const until = performance.now() + (deadline.didTimeout ? 8 : Math.max(0, deadline.timeRemaining() - 1));
    while (performance.now() < until) {
      if (!walker) {
        const root = queue.shift();
        if (!root) return;
        if (!root.isConnected) continue;
        const el = root.nodeType === 1 ? root : root.parentElement;
        if (!el || el.closest(SKIP_SELECTOR) || el.closest('[contenteditable]')?.isContentEditable) continue;
        if (root.nodeType === 3) { scanText(root); continue; }
        walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
      }
      const node = walker.nextNode();
      if (node) scanText(node);
      else walker = null;
    }
    if (walker || queue.length) idleId = requestIdleCallback(work, { timeout: 1000 });
  }

  function rescanAll() {
    clearAll();
    walker = null;
    queue = [];
    if (byForm.size && document.body) enqueue(document.body);
    if (byForm.size) observer.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true });
    else observer.disconnect();
  }

  let pruneTimer = 0;
  const observer = new MutationObserver((mutations) => {
    let removed = false;
    for (const m of mutations) {
      if (m.type === 'characterData') { if (m.target.nodeType === 3) enqueue(m.target); continue; }
      for (const n of m.addedNodes) {
        if (n.nodeType === 3 || (n.nodeType === 1 && !n.localName.startsWith('wordkeep-'))) enqueue(n);
      }
      if (m.removedNodes.length) removed = true;
    }
    if (removed && !pruneTimer) {
      // ranges in removed text collapse but would be kept alive by the highlight
      pruneTimer = setTimeout(() => { pruneTimer = 0; for (const rec of live) if (!rec.node.isConnected) dropRec(rec); }, 2000);
    }
  });

  /* ---------- page style ---------- */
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
  /** First ancestor background that is opaque enough, else what the color scheme implies. */
  function backgroundBehind(node) {
    for (let el = node?.nodeType === 1 ? node : node?.parentElement; el; el = el.parentElement) {
      const c = parseColor(getComputedStyle(el).backgroundColor);
      if (c && c.a >= 0.5) return c;
    }
    const scheme = getComputedStyle(document.documentElement).colorScheme || '';
    const dark = scheme.includes('dark') || (!scheme.includes('light') && matchMedia('(prefers-color-scheme: dark)').matches);
    return dark ? { r: 28, g: 28, b: 30, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  }

  const sheet = new CSSStyleSheet();
  function paintStyle() {
    const dark = luminance(backgroundBehind(document.body)) < 0.4;
    const [line, due, tint] = dark
      ? ['rgba(100, 170, 255, 0.7)', 'rgba(100, 170, 255, 0.95)', 'rgba(10, 132, 255, 0.24)']
      : ['rgba(0, 122, 255, 0.55)', 'rgba(0, 122, 255, 0.85)', 'rgba(0, 122, 255, 0.11)'];
    sheet.replaceSync(`
      ::highlight(${NAME}) { text-decoration: underline dotted ${line}; text-decoration-thickness: 2px; }
      ::highlight(${NAME_DUE}) { background-color: ${tint}; text-decoration: underline solid ${due}; text-decoration-thickness: 1.5px; }
    `);
  }
  function mountStyle() {
    paintStyle();
    try {
      if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {
      const style = document.createElement('style');
      style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
      document.head?.append(style);
      signal.addEventListener('abort', () => style.remove());
    }
    CSS.highlights.set(NAME, hl);
    CSS.highlights.set(NAME_DUE, hlDue);
  }

  /* ---------- peek: the meaning on hover ---------- */
  const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI Variable", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const PEEK_CSS = `
    :host { all: initial; position: fixed; top: 0; left: 0; z-index: 2147483646; pointer-events: none; }
    .peek {
      --glass: rgba(255, 255, 255, 0.62); --sheen: rgba(255, 255, 255, 0.55); --fg: #1d1d1f; --fg-2: rgba(60, 60, 67, 0.7); --line: rgba(0, 0, 0, 0.08); --edge: rgba(255, 255, 255, 0.7);
      --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 10px 30px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.06);
      position: fixed; box-sizing: border-box; width: max-content; max-width: min(320px, calc(100vw - 24px)); padding: 9px 12px 10px;
      font: 400 13px/1.4 ${FONT}; letter-spacing: -0.006em; -webkit-font-smoothing: antialiased; color: var(--fg);
      border-radius: 13px; background: var(--glass) linear-gradient(180deg, var(--sheen), transparent 40px);
      -webkit-backdrop-filter: blur(30px) saturate(190%); backdrop-filter: blur(30px) saturate(190%);
      box-shadow: var(--shadow), inset 0 0 0 0.5px var(--line), inset 0 0.5px 0 var(--edge);
      opacity: 0; transform: translateY(var(--dy, 3px)) scale(0.97); transform-origin: var(--origin, 50% 100%);
      transition: opacity 120ms cubic-bezier(0.22, 1, 0.36, 1), transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .peek.dark {
      --glass: rgba(38, 38, 42, 0.62); --sheen: rgba(255, 255, 255, 0.07); --fg: #f5f5f7; --fg-2: rgba(235, 235, 245, 0.66); --line: rgba(255, 255, 255, 0.08); --edge: rgba(255, 255, 255, 0.1);
      --shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.6), 0 10px 30px rgba(0, 0, 0, 0.5), 0 2px 6px rgba(0, 0, 0, 0.3);
    }
    .peek.show { opacity: 1; transform: none; }
    .tr { font-weight: 600; font-size: 15px; letter-spacing: -0.014em; line-height: 1.3; overflow-wrap: anywhere; }
    .ctx { margin-top: 4px; color: var(--fg-2); font-size: 12.5px; line-height: 1.42; overflow-wrap: anywhere;
      display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .ctx b { color: var(--fg); font-weight: 600; }
    @media (prefers-reduced-motion: reduce) { .peek { transition: opacity 120ms ease; transform: none; } }
    @media (prefers-reduced-transparency: reduce) { .peek { background: var(--fg-solid, #fff); -webkit-backdrop-filter: none; backdrop-filter: none; } .peek.dark { --fg-solid: #2c2c2e; } }
  `;

  let peekHost, peekEl, trEl, ctxEl;
  function ensurePeek() {
    if (peekHost?.isConnected) return;
    peekHost = document.createElement('wordkeep-peek');
    const root = peekHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = PEEK_CSS;
    peekEl = document.createElement('div');
    peekEl.className = 'peek';
    peekEl.setAttribute('role', 'tooltip');
    trEl = document.createElement('div'); trEl.className = 'tr';
    ctxEl = document.createElement('div'); ctxEl.className = 'ctx';
    peekEl.append(trEl, ctxEl);
    root.append(style, peekEl);
    document.documentElement.append(peekHost);
  }
  signal.addEventListener('abort', () => peekHost?.remove());

  /** The saved sentence with the word in bold (text nodes only, never HTML). */
  function contextWithWord(ctx, word) {
    const frag = document.createDocumentFragment();
    const i = ctx.toLocaleLowerCase('en').indexOf(word.toLocaleLowerCase('en'));
    if (i < 0) { frag.append(ctx); return frag; }
    const b = document.createElement('b');
    b.textContent = ctx.slice(i, i + word.length);
    frag.append(ctx.slice(0, i), b, ctx.slice(i + word.length));
    return frag;
  }

  let shown = null; // rec whose meaning is showing
  let peekTimer = 0, hideTimer = 0, countTimer = 0;

  function showPeek(rec) {
    ensurePeek();
    clearTimeout(hideTimer);
    shown = rec;
    const { entry } = rec;
    trEl.textContent = entry.tr;
    ctxEl.replaceChildren(contextWithWord(entry.ctx, rec.range.toString()));
    ctxEl.hidden = !entry.ctx;
    const bg = backgroundBehind(rec.node);
    const dark = luminance(bg) < 0.4;
    peekEl.classList.toggle('dark', dark);
    peekEl.style.setProperty('--glass', `rgba(${bg.r}, ${bg.g}, ${bg.b}, ${dark ? 0.6 : 0.64})`);

    const rects = [...rec.range.getClientRects()];
    const r = rects[0] || rec.range.getBoundingClientRect();
    const w = peekEl.offsetWidth, h = peekEl.offsetHeight;
    const above = r.top - h - 8 >= 8;
    const top = above ? r.top - h - 8 : r.bottom + 8;
    const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    peekEl.style.top = `${Math.round(top)}px`;
    peekEl.style.left = `${Math.round(left)}px`;
    peekEl.style.setProperty('--dy', above ? '3px' : '-3px');
    peekEl.style.setProperty('--origin', `${Math.round(r.left + r.width / 2 - left)}px ${above ? '100%' : '0%'}`);
    peekEl.classList.add('show');

    clearTimeout(countTimer);
    countTimer = setTimeout(() => { if (shown === rec) recordPeek(entry); }, PEEK_COUNTS_AFTER);
  }

  function hidePeek() {
    clearTimeout(peekTimer);
    clearTimeout(countTimer);
    shown = null;
    peekEl?.classList.remove('show');
  }

  /** The marked word under the pointer, if any. */
  function recAt(x, y) {
    let node, offset;
    const pos = document.caretPositionFromPoint?.(x, y);
    if (pos) { node = pos.offsetNode; offset = pos.offset; }
    else { const r = document.caretRangeFromPoint?.(x, y); node = r?.startContainer; offset = r?.startOffset; }
    const list = node && rangesOf.get(node);
    if (!list) return null;
    for (const rec of list) {
      if (offset < rec.range.startOffset || offset > rec.range.endOffset) continue;
      for (const b of rec.range.getClientRects()) if (x >= b.left - 1 && x <= b.right + 1 && y >= b.top - 2 && y <= b.bottom + 2) return rec;
    }
    return null;
  }

  let hovered = null, mx = 0, my = 0, raf = 0;
  function hitTest() {
    raf = 0;
    const sel = getSelection();
    const rec = sel && !sel.isCollapsed ? null : recAt(mx, my);
    if (rec === hovered) return;
    hovered = rec;
    clearTimeout(peekTimer);
    if (rec) {
      if (shown) showPeek(rec); // moving from one marked word to the next: no second wait
      else peekTimer = setTimeout(() => { if (hovered === rec) showPeek(rec); }, PEEK_DELAY);
    } else if (shown) {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { if (!hovered) hidePeek(); }, 120);
    }
  }

  let lastActive = Date.now();
  const active = () => { lastActive = Date.now(); };
  document.addEventListener('mousemove', (e) => {
    active();
    if (!live.size || e.buttons) return;
    mx = e.clientX; my = e.clientY;
    if (!raf) raf = requestAnimationFrame(hitTest);
  }, { passive: true, signal });
  const dismiss = () => { hovered = null; hidePeek(); };
  document.addEventListener('mousedown', dismiss, { capture: true, signal });
  document.addEventListener('keydown', (e) => { active(); if (e.key === 'Escape') dismiss(); }, { capture: true, signal });
  window.addEventListener('scroll', () => { active(); if (shown) dismiss(); }, { capture: true, passive: true, signal });
  window.addEventListener('blur', dismiss, { signal });

  /* ---------- reviews observed while reading ---------- */
  const peeked = new Set(); // entry ids
  const passed = new Set();
  const seenMs = new Map();
  const passTimers = new Map();

  function recordPeek(entry) {
    if (peeked.has(entry.id)) return;
    peeked.add(entry.id);
    clearTimeout(passTimers.get(entry.id));
    passTimers.delete(entry.id);
    send({ type: 'REVIEW', id: entry.id, kind: 'peek' });
  }

  const inView = (rec) => {
    for (const b of rec.range.getClientRects()) if (b.width && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth) return true;
    return false;
  };

  const TICK = 1500;
  const tick = setInterval(() => {
    if (document.hidden || Date.now() - lastActive > 30000) return; // nobody is reading
    for (const [id, recs] of perEntry) {
      if (!recs.size || peeked.has(id) || passed.has(id) || passTimers.has(id)) continue;
      const entry = recs.values().next().value.entry;
      if (!entry.due || ![...recs].some(inView)) continue;
      const ms = (seenMs.get(id) || 0) + TICK;
      seenMs.set(id, ms);
      if (ms < SEEN_MS) continue;
      passTimers.set(id, setTimeout(() => {
        passTimers.delete(id);
        if (peeked.has(id)) return;
        passed.add(id);
        send({ type: 'REVIEW', id, kind: 'pass' });
      }, PASS_AFTER));
    }
  }, TICK);

  /* ---------- lifecycle ---------- */
  let reloadTimer = 0;
  try {
    const onStorage = (changes, area) => {
      if (area !== 'local' || !(changes.wk_entries || changes.wk_settings)) return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(loadLexicon, 600);
    };
    chrome.storage.onChanged.addListener(onStorage);
    signal.addEventListener('abort', () => { try { chrome.storage.onChanged.removeListener(onStorage); } catch { /* orphaned */ } });
  } catch {
    /* extension reloaded; this copy is orphaned */
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintStyle, { signal });

  signal.addEventListener('abort', () => {
    observer.disconnect();
    clearInterval(tick);
    clearTimeout(reloadTimer);
    clearTimeout(pruneTimer);
    for (const t of passTimers.values()) clearTimeout(t);
    if (idleId) cancelIdleCallback(idleId);
    if (CSS.highlights.get(NAME) === hl) CSS.highlights.delete(NAME);
    if (CSS.highlights.get(NAME_DUE) === hlDue) CSS.highlights.delete(NAME_DUE);
    try { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet); } catch { /* ignore */ }
  });

  if (document.designMode === 'on') return;
  mountStyle();
  loadLexicon();
})();
