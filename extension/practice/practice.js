// Practice session: plans from storage, runs exercises one by one, grades automatically,
// persists every answer immediately (closing the tab never loses progress).
import * as store from '../shared/storage.js';
import { t, localizeDocument, uiLocale } from '../shared/i18n.js';
import { createScheduler, GRADE } from '../shared/learn/fsrs.js';
import { checkTyped, checkTiles, gradeOf, normalizeAnswer } from '../shared/learn/grading.js';
import { exerciseFor, buildMatch, mulberry32, baseLang, findSpan } from '../shared/learn/exercises.js';
import { planSession, dayKey, streak as streakOf, nextDue, retryPosition } from '../shared/learn/session.js';
import { relativeFuture } from '../shared/util.js';

localizeDocument();

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const locale = uiLocale();
const MAX_RETRIES = 2;

/* ---------- tiny DOM helper ---------- */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v; // static markup only
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

const ICON = {
  speak: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>',
  slow: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  cross: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  almost: '<svg viewBox="0 0 24 24"><path d="M12 8v5M12 16.5v.5"/></svg>',
  calm: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  flame: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 3.5-1.5 5-1.5 7.5 0 1.4 1 2.5 2.3 2.5 1.5 0 2.2-1.2 2.2-2.6 1.9 1.6 3 3.9 3 6.1A6 6 0 0 1 12 21.5 6 6 0 0 1 6 15.5c0-4.6 4-7.3 6-13.5z"/></svg>',
};

/* ---------- speech ---------- */
const speech = {
  voices: [],
  enabled: true,
  async init() {
    if (!('speechSynthesis' in window)) return;
    this.voices = speechSynthesis.getVoices();
    if (!this.voices.length) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1200);
        speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
      this.voices = speechSynthesis.getVoices();
    }
  },
  voiceFor(lang) {
    const b = baseLang(lang || 'en');
    const list = this.voices.filter((v) => baseLang(v.lang) === b);
    return list.find((v) => /natural|enhanced|premium|neural/i.test(v.name)) || list.find((v) => /google/i.test(v.name)) || list.find((v) => v.default) || list[0] || null;
  },
  can(entry) { return this.enabled && !!this.voiceFor(entry.srcLang || 'en'); },
  say(text, lang, rate = 1) {
    const v = this.voiceFor(lang || 'en');
    if (!v || !text) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = v; u.lang = v.lang; u.rate = rate;
    speechSynthesis.speak(u);
  },
};

/* ---------- sound effects (generated, no assets) ---------- */
const sfx = {
  ctx: null,
  tone(freq, start, dur, type = 'sine', gain = 0.05) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, c.currentTime + start);
    g.gain.setValueAtTime(0.0001, c.currentTime + start);
    g.gain.exponentialRampToValueAtTime(gain, c.currentTime + start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
    o.connect(g).connect(c.destination);
    o.start(c.currentTime + start); o.stop(c.currentTime + start + dur + 0.02);
  },
  play(kind) {
    if (!state.settings?.sounds) return;
    try {
      this.ctx ||= new AudioContext();
      if (kind === 'ok') { this.tone(659, 0, 0.12); this.tone(988, 0.09, 0.18); }
      else if (kind === 'bad') { this.tone(220, 0, 0.16, 'triangle', 0.06); this.tone(165, 0.1, 0.2, 'triangle', 0.05); }
      else if (kind === 'done') { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, i * 0.09, 0.22, 'sine', 0.045)); }
      else if (kind === 'tap') { this.tone(880, 0, 0.05, 'sine', 0.02); }
    } catch { /* audio blocked */ }
  },
};

/* ---------- state ---------- */
const state = {
  settings: null,
  fsrs: null,
  entries: new Map(),
  steps: [],
  cursor: 0,
  results: [],
  recentKinds: [],
  retries: new Map(),
  startedAt: Date.now(),
  rng: mulberry32((Date.now() ^ 0x9e3779b9) >>> 0),
  view: null, // per-exercise interaction state
  streakBefore: 0,
};

if (params.has('debug')) window.__practice = state; // test hook

const pool = () => [...state.entries.values()].filter((e) => e.translation);
const entryOf = (id) => state.entries.get(id);

/* ---------- boot ---------- */
async function boot() {
  showLoading();
  const [entries, settings, stats] = await Promise.all([store.getAll(), store.getSettings(), store.getStats()]);
  state.settings = settings;
  state.fsrs = createScheduler({ retention: settings.retention });
  for (const e of entries) state.entries.set(e.id, e);
  const today = dayKey(Date.now());
  state.streakBefore = streakOf(stats.days, today);
  renderStreak(state.streakBefore);
  await speech.init();

  const plan = planSession(entries, {
    now: Date.now(),
    fsrs: state.fsrs,
    sessionSize: settings.sessionSize,
    newPerDay: settings.newPerDay,
    newToday: stats.days[today]?.newLearned || 0,
    extra: params.has('extra'),
    rng: state.rng,
  });
  state.steps = plan.steps;
  if (!state.steps.length) return showEmpty(entries);
  state.startedAt = Date.now();
  next();
}

function renderStreak(n) {
  $('streak-chip').hidden = !n;
  $('streak-count').textContent = n;
}

/* ---------- step loop ---------- */
function updateProgress() {
  const pct = state.steps.length ? Math.round((state.cursor / state.steps.length) * 100) : 0;
  $('progress-fill').style.width = `${pct}%`;
  $('progress').setAttribute('aria-valuenow', pct);
}

function next() {
  updateProgress();
  if (state.cursor >= state.steps.length) return finish();
  const step = state.steps[state.cursor];
  clearFeedback();
  if (step.type === 'intro') return renderIntro(entryOf(step.entryId));
  if (step.type === 'match') {
    const items = step.entryIds.map(entryOf).filter(Boolean);
    const ex = buildMatch(items, state.rng);
    if (ex) return renderMatch(ex);
    // fewer than three usable pairs: quiz them one by one instead
    state.steps.splice(state.cursor, 1, ...items.map((e) => ({ type: 'quiz', entryId: e.id })));
    return next();
  }
  const entry = entryOf(step.entryId);
  if (!entry) { state.cursor++; return next(); }
  const ex = exerciseFor(entry, { pool: pool(), rng: state.rng, canSpeak: (e) => speech.can(e), recentKinds: state.recentKinds }, { easier: !!step.easier });
  state.recentKinds.push(ex.kind);
  render(ex, entry, step);
}

function advance() {
  state.cursor++;
  next();
}

/* ---------- grading & persistence ---------- */
async function record(entry, { kind, correct, verdict = 'exact', hints = 0, ms }) {
  const now = Date.now();
  const prev = entry.srs;
  const grade = gradeOf({ correct, verdict, hints, ms, kind, length: entry.text.length });
  const r = state.fsrs.currentR(prev, now);
  const srs = state.fsrs.review(prev, grade, now, entry.id);
  entry.srs = srs;
  const res = { entryId: entry.id, srs, grade, kind, ms, r, isNew: !prev, correct };
  state.results.push(res);
  if (grade === GRADE.AGAIN) {
    const n = (state.retries.get(entry.id) || 0) + 1;
    if (n <= MAX_RETRIES) {
      state.retries.set(entry.id, n);
      state.steps.splice(retryPosition(state.steps.length, state.cursor) + 1, 0, { type: 'quiz', entryId: entry.id, easier: true, retry: n });
    }
  }
  await store.recordReviews([res], now);
  return grade;
}

/* ---------- dock & feedback ---------- */
function setActions(...buttons) {
  $('dock-actions').replaceChildren(...buttons);
}
function primary(label, onClick, { disabled = false, id } = {}) {
  return el('button', { class: 'btn primary', id, disabled, onclick: onClick }, label);
}
function secondary(label, onClick) {
  return el('button', { class: 'btn', onclick: onClick }, label);
}
function clearFeedback() {
  $('dock').className = 'dock';
  $('feedback').hidden = true;
}
function showFeedback(kind, title, detailNodes = []) {
  $('dock').className = `dock ${kind}`;
  $('fb-icon').innerHTML = kind === 'ok' ? ICON.check : kind === 'almost' ? ICON.almost : ICON.cross;
  $('fb-title').textContent = title;
  $('fb-detail').replaceChildren(...detailNodes);
  $('feedback').hidden = false;
  sfx.play(kind === 'bad' ? 'bad' : 'ok');
  setActions(primary(t('continue'), advance, { id: 'btn-continue' }));
  setTimeout(() => $('btn-continue')?.focus(), 0);
}
const praise = () => t(['fbCorrect1', 'fbCorrect2', 'fbCorrect3'][Math.floor(state.rng() * 3)]);
const pair = (entry) => [el('b', { text: entry.text }), el('span', { class: 'muted', text: ` — ${entry.translation}` })];

/* ---------- shared pieces ---------- */
function speakButton(entry, { big = false, slow = false, text } = {}) {
  if (!speech.voiceFor(entry.srcLang || 'en')) return null;
  return el('button', {
    class: `speak${big ? ' big' : ''}${slow ? ' slow' : ''}`, html: slow ? ICON.slow : ICON.speak,
    title: t(slow ? 'speakSlow' : 'speak'), 'aria-label': t(slow ? 'speakSlow' : 'speak'),
    onclick: () => speech.say(text || entry.text, entry.srcLang, slow ? 0.6 : 1),
  });
}
const posLabel = (pos) => {
  if (!pos) return '';
  const key = `pos_${pos.replace(/\s+/g, '_')}`;
  const label = t(key);
  return label === key ? pos : label;
};
function hero(entry, { speak = true } = {}) {
  const meta = el('div', { class: 'meta' },
    entry.info?.phonetic ? el('span', { class: 'phonetic', text: `/${entry.info.phonetic}/` }) : null,
    entry.info?.pos ? el('span', { class: 'badge', text: posLabel(entry.info.pos) }) : null);
  return el('div', { class: 'hero' },
    speak ? speakButton(entry) : null,
    el('div', {}, el('div', { class: `term${entry.type === 'sentence' ? ' sentence' : ''}`, text: entry.text }), meta.childNodes.length ? meta : null));
}
function contextBlock(entry) {
  if (!entry.context) return null;
  const span = findSpan(entry.context, entry.text);
  const p = el('div', { class: 'context' });
  if (span) p.append(span.before, el('mark', { text: span.match }), span.after);
  else p.append(entry.context);
  if (entry.sourceTitle) p.append(el('span', { class: 'src', text: entry.sourceTitle }));
  return p;
}
function stage(...children) {
  const wrap = el('section', { class: 'ex' }, ...children);
  $('stage').replaceChildren(wrap);
  return wrap;
}
const autoSpeak = (entry) => { if (state.settings.autoSpeak && entry.type === 'word') speech.say(entry.text, entry.srcLang); };

/* ---------- intro (new item) ---------- */
function renderIntro(entry) {
  const senses = entry.info?.senses?.filter((s) => normalizeAnswer(s) !== normalizeAnswer(entry.translation)).slice(0, 4) || [];
  const def = entry.info?.definitions?.[0];
  stage(
    el('div', { class: 'tag-new', text: t(entry.type === 'word' ? 'exNewWord' : 'exNewSentence') }),
    hero(entry),
    el('div', { class: 'meaning', text: entry.translation }),
    senses.length ? el('div', { class: 'senses' }, senses.map((s) => el('span', { text: s }))) : null,
    def ? el('div', { class: 'definition' }, def.pos ? el('span', { class: 'pos', text: posLabel(def.pos) }) : null, def.text) : null,
    contextBlock(entry),
  );
  autoSpeak(entry);
  setActions(primary(t('continue'), advance, { id: 'btn-continue' }));
  setTimeout(() => $('btn-continue')?.focus(), 0);
  state.view = { kind: 'intro' };
}

/* ---------- dispatcher ---------- */
function render(ex, entry, step) {
  state.view = { kind: ex.kind, ex, entry, step, startedAt: Date.now(), hints: 0, selected: -1, answered: false };
  const map = {
    mc_meaning: () => renderChoice(ex, entry, t('exChooseMeaning'), hero(entry)),
    mc_sentence: () => renderChoice(ex, entry, t('exChooseTranslation'), hero(entry), true),
    mc_term: () => renderChoice(ex, entry, t('exChooseWord'), el('div', { class: 'meaning', text: entry.translation })),
    definition_mc: () => renderChoice(ex, entry, t('exFromDefinition'), el('div', { class: 'definition' }, ex.definition)),
    listen_mc: () => renderChoice(ex, entry, t('exListenChoose'), listenRow(entry), false, true),
    cloze_mc: () => renderChoice(ex, entry, t('exFillBlank'), clozeBlock(ex, entry)),
    cloze_type: () => renderTyping(ex, entry, t('exFillBlank'), clozeBlock(ex, entry)),
    type_term: () => renderTyping(ex, entry, t('exTypeWord'), typePrompt(entry)),
    listen_type: () => renderTyping(ex, entry, t('exListenType'), listenRow(entry), true),
    build_sentence: () => renderBuild(ex, entry),
    flash: () => renderFlash(entry),
  };
  map[ex.kind]();
}

function listenRow(entry) {
  setTimeout(() => speech.say(entry.text, entry.srcLang), 250);
  return el('div', { class: 'listen-row' }, speakButton(entry, { big: true }), speakButton(entry, { slow: true }));
}

function typePrompt(entry) {
  const def = entry.info?.definitions?.[0];
  return el('div', {},
    el('div', { class: 'meaning', text: entry.translation }),
    def && entry.srs?.s >= 7 ? el('div', { class: 'definition', style: 'margin-top:14px' }, def.text) : null);
}

function clozeBlock(ex, entry) {
  const blank = el('span', { class: 'blank', id: 'blank', text: ' '.repeat(Math.max(4, Math.min(14, (ex.accepted?.[0] || entry.text).length))) });
  const label = ex.sentence.source === 'context' ? (entry.sourceTitle ? `${t('fromYourReading')} · ${entry.sourceTitle}` : t('fromYourReading')) : t('dictionaryExample');
  return el('div', {},
    el('p', { class: 'cloze' }, ex.sentence.before, blank, ex.sentence.after),
    el('div', { class: 'cloze-src', text: label }));
}

function cantListen() {
  return el('button', { class: 'btn plain skip-link', onclick: () => {
    speech.enabled = false;
    state.recentKinds.pop();
    next(); // same step, new exercise without audio
  } }, t('cantListen'));
}

/* ---------- multiple choice ---------- */
function renderChoice(ex, entry, prompt, top, single = false, listening = false) {
  const buttons = ex.options.map((opt, i) => el('button', {
    class: 'choice', role: 'radio', 'aria-checked': 'false',
    onclick: () => select(i),
  }, el('span', { class: 'key', text: String(i + 1) }), el('span', { class: 'label', text: opt })));
  const grid = el('div', { class: `choices${single || ex.kind === 'mc_sentence' ? ' single' : ''}`, role: 'radiogroup' }, buttons);
  stage(el('h1', { class: 'prompt', text: prompt }), top, grid, listening ? cantListen() : null);

  const checkBtn = primary(t('check'), check, { disabled: true, id: 'btn-check' });
  setActions(checkBtn);
  function select(i) {
    if (state.view.answered) return;
    state.view.selected = i;
    sfx.play('tap');
    buttons.forEach((b, j) => { b.classList.toggle('selected', i === j); b.setAttribute('aria-checked', String(i === j)); });
    checkBtn.disabled = false;
  }
  state.view.select = select;
  state.view.optionCount = ex.options.length;

  async function check() {
    if (state.view.answered || state.view.selected < 0) return;
    state.view.answered = true;
    const correct = state.view.selected === ex.answerIndex;
    const ms = Date.now() - state.view.startedAt;
    buttons.forEach((b, j) => {
      b.disabled = true;
      b.classList.remove('selected');
      if (j === ex.answerIndex) b.classList.add('correct');
      else if (j === state.view.selected) b.classList.add('wrong');
    });
    const blank = $('blank');
    if (blank) { blank.textContent = ex.options[ex.answerIndex]; blank.classList.add(correct ? 'ok' : 'bad'); }
    await record(entry, { kind: ex.kind, correct, ms });
    if (correct) { showFeedback('ok', praise(), pair(entry)); autoSpeak(entry); }
    else showFeedback('bad', t('fbWrong'), pair(entry));
  }
}

/* ---------- typing ---------- */
function renderTyping(ex, entry, prompt, top, listening = false) {
  const answer = ex.accepted[0];
  const input = el('input', {
    class: 'answer-input', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    placeholder: t('typePlaceholder'), 'aria-label': prompt, lang: entry.srcLang || 'en',
  });
  const letters = el('div', { class: 'letters', 'aria-hidden': 'true' });
  const paintLetters = () => {
    const shown = state.view.hints + (ex.kind === 'listen_type' ? 0 : 1); // first letter is free except in dictation
    letters.replaceChildren(...[...answer].map((ch, i) => (ch === ' ' ? ' ' : i < shown ? el('b', { text: ch }) : '_')));
  };
  paintLetters();
  const hintBtn = el('button', { class: 'btn plain', onclick: () => {
    if (state.view.answered || state.view.hints >= answer.length - 1) return;
    state.view.hints++;
    paintLetters();
    input.focus();
  } }, t('hint'));
  stage(el('h1', { class: 'prompt', text: prompt }), top, input, el('div', { class: 'hint-row' }, letters, hintBtn), listening ? cantListen() : null);

  const checkBtn = primary(t('check'), check, { disabled: true, id: 'btn-check' });
  setActions(checkBtn);
  input.addEventListener('input', () => {
    checkBtn.disabled = !input.value.trim();
    const blank = $('blank');
    if (blank) blank.textContent = input.value || ' '.repeat(Math.max(4, Math.min(14, answer.length)));
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); check(); } });
  setTimeout(() => input.focus(), 60);

  async function check() {
    if (state.view.answered || !input.value.trim()) return;
    state.view.answered = true;
    input.disabled = true;
    hintBtn.disabled = true;
    let { verdict, closest } = checkTyped(input.value, ex.accepted);
    if (verdict === 'wrong' && ex.near?.length) {
      const near = checkTyped(input.value, ex.near);
      if (near.verdict !== 'wrong') { verdict = 'typo'; closest = answer; } // right word, wrong form
    }
    const correct = verdict !== 'wrong';
    const ms = Date.now() - state.view.startedAt;
    const tone = !correct ? 'bad' : verdict === 'exact' && !state.view.hints ? 'ok' : 'almost';
    input.classList.add(tone);
    const blank = $('blank');
    if (blank) { blank.textContent = answer; blank.classList.add(tone); }
    await record(entry, { kind: ex.kind, correct, verdict, hints: state.view.hints, ms });
    if (!correct) showFeedback('bad', t('fbWrong'), [el('b', { text: answer }), el('span', { class: 'muted', text: ` — ${entry.translation}` })]);
    else if (verdict === 'exact' && !state.view.hints) showFeedback('ok', praise(), pair(entry));
    else showFeedback('almost', t(verdict === 'accent' ? 'fbAccent' : verdict === 'typo' ? 'fbAlmost' : 'fbWithHint'), [el('b', { text: answer }), el('span', { class: 'muted', text: ` — ${entry.translation}` })]);
    if (correct) autoSpeak(entry);
  }
}

/* ---------- build the sentence ---------- */
function renderBuild(ex, entry) {
  const answerZone = el('div', { class: 'build-answer', 'aria-label': t('exBuildSentence') });
  const bank = el('div', { class: 'build-bank' });
  const chosen = []; // indices into ex.bank
  const bankChips = ex.bank.map((word, i) => el('button', { class: 'chip-word', onclick: () => place(i) }, word));
  bank.append(...bankChips);
  stage(el('h1', { class: 'prompt', text: t('exBuildSentence') }), el('div', { class: 'meaning', text: entry.translation }), answerZone, bank);
  const checkBtn = primary(t('check'), check, { disabled: true, id: 'btn-check' });
  setActions(checkBtn);

  function paint() {
    answerZone.replaceChildren(...chosen.map((i, pos) => el('button', { class: 'chip-word', onclick: () => unplace(pos) }, ex.bank[i])));
    bankChips.forEach((c, i) => c.classList.toggle('ghost', chosen.includes(i)));
    checkBtn.disabled = !chosen.length;
  }
  function place(i) { if (state.view.answered || chosen.includes(i)) return; sfx.play('tap'); chosen.push(i); paint(); }
  function unplace(pos) { if (state.view.answered) return; chosen.splice(pos, 1); paint(); }
  state.view.undo = () => { if (chosen.length) unplace(chosen.length - 1); };

  async function check() {
    if (state.view.answered || !chosen.length) return;
    state.view.answered = true;
    const correct = checkTiles(chosen.map((i) => ex.bank[i]), ex.tokens);
    answerZone.classList.add(correct ? 'ok' : 'bad');
    await record(entry, { kind: ex.kind, correct, ms: Date.now() - state.view.startedAt });
    const detail = [el('b', { text: entry.text })];
    if (correct) showFeedback('ok', praise(), detail); else showFeedback('bad', t('fbWrong'), detail);
    speech.say(entry.text, entry.srcLang);
  }
}

/* ---------- flashcard (fallback) ---------- */
function renderFlash(entry) {
  const wrap = stage(el('h1', { class: 'prompt', text: t('exFlash') }), hero(entry));
  autoSpeak(entry);
  setActions(primary(t('showAnswer'), reveal, { id: 'btn-reveal' }));
  setTimeout(() => $('btn-reveal')?.focus(), 0);
  state.view.reveal = reveal;
  function reveal() {
    if (state.view.revealed) return;
    state.view.revealed = true;
    wrap.append(el('div', { class: 'flash-answer' }, el('div', { class: 'meaning', text: entry.translation }), contextBlock(entry)));
    setActions(secondary(t('forgot'), () => grade(false)), primary(t('knewIt'), () => grade(true), { id: 'btn-knew' }));
  }
  state.view.grade = grade;
  async function grade(knew) {
    if (state.view.answered) return;
    state.view.answered = true;
    await record(entry, { kind: 'flash', correct: knew, ms: Date.now() - state.view.startedAt });
    if (knew) showFeedback('ok', praise(), pair(entry)); else showFeedback('bad', t('fbKeepGoing'), pair(entry));
  }
}

/* ---------- match pairs ---------- */
function renderMatch(ex) {
  state.view = { kind: 'match', startedAt: Date.now(), answered: false };
  const missed = new Set();
  const matched = new Set();
  let pick = null; // { side, entryId, node }
  const mk = (side) => (item) => el('button', { class: 'tile', 'data-id': item.entryId, onclick: (e) => choose(side, item.entryId, e.currentTarget) }, item.label);
  const left = ex.left.map(mk('left'));
  const right = ex.right.map(mk('right'));
  stage(el('h1', { class: 'prompt', text: t('exMatch') }), el('div', { class: 'match' }, el('div', { class: 'col' }, left), el('div', { class: 'col' }, right)));
  setActions();

  function choose(side, id, node) {
    if (matched.has(id) && node.classList.contains('done')) return;
    if (!pick || pick.side === side) {
      [...left, ...right].forEach((n) => n.classList.remove('selected'));
      pick = { side, id, node };
      node.classList.add('selected');
      sfx.play('tap');
      if (side === 'left') { const e = entryOf(id); if (e && state.settings.autoSpeak) speech.say(e.text, e.srcLang); }
      return;
    }
    const a = pick, b = { side, id, node };
    pick = null;
    a.node.classList.remove('selected');
    if (a.id === b.id) {
      matched.add(a.id);
      for (const n of [a.node, b.node]) { n.classList.add('matched'); setTimeout(() => { n.classList.remove('matched'); n.classList.add('done'); n.disabled = true; }, 380); }
      sfx.play('ok');
      if (matched.size === ex.entryIds.length) setTimeout(finishMatch, 450);
    } else {
      missed.add(a.id); // the item the learner started from was misjudged
      for (const n of [a.node, b.node]) { n.classList.add('miss'); setTimeout(() => n.classList.remove('miss'), 360); }
      sfx.play('bad');
    }
  }

  async function finishMatch() {
    const ms = (Date.now() - state.view.startedAt) / ex.entryIds.length;
    for (const id of ex.entryIds) {
      const e = entryOf(id);
      if (e) await record(e, { kind: 'match', correct: !missed.has(id), ms });
    }
    state.view.answered = true;
    if (!missed.size) showFeedback('ok', praise(), []);
    else showFeedback('almost', t('fbMatchMissed'), [el('span', { class: 'muted', text: [...missed].map((id) => entryOf(id)?.text).filter(Boolean).join(', ') })]);
  }
}

/* ---------- end of session ---------- */
async function finish() {
  $('progress-fill').style.width = '100%';
  setActions();
  clearFeedback();
  $('dock').hidden = true;
  sfx.play('done');
  const stats = await store.getStats();
  const s = streakOf(stats.days, dayKey(Date.now()));
  renderStreak(s);
  const total = state.results.length;
  const correct = state.results.filter((r) => r.correct).length;
  const learned = state.results.filter((r) => r.isNew && r.correct).length;
  const secs = Math.round((Date.now() - state.startedAt) / 1000);
  const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const wrongIds = [...new Set(state.results.filter((r) => !r.correct).map((r) => r.entryId))];

  const tile = (v, k) => el('div', { class: 'stat' }, el('div', { class: 'v', text: v }), el('div', { class: 'k', text: k }));
  const screen = el('section', { class: 'screen' },
    el('div', { class: 'badge-big', html: ICON.check }),
    el('h1', { text: t('summaryTitle') }),
    s ? el('div', { class: 'streak-line', html: ICON.flame }, el('span', { text: t('streakDays', s) })) : null,
    el('div', { class: 'tiles' },
      tile(String(total), t('summaryReviewed')),
      tile(total ? new Intl.NumberFormat(locale, { style: 'percent' }).format(correct / total) : '–', t('summaryAccuracy')),
      tile(String(learned), t('summaryNew')),
      tile(time, t('summaryTime'))),
    wrongIds.length ? el('div', { class: 'mistakes' }, el('h2', { text: t('summaryMistakes') }),
      el('ul', {}, wrongIds.map(entryOf).filter(Boolean).map((e) => el('li', {}, el('b', { text: e.text }), el('span', { text: e.translation }))))) : null,
    el('div', { class: 'screen-actions' },
      el('button', { class: 'btn', onclick: async () => {
        const left = (await store.getAll()).some((e) => e.translation && e.status !== 'known' && e.srs && e.srs.due <= Date.now());
        location.href = location.pathname + (left ? '' : '?extra=1');
      } }, t('practiceMore')),
      el('button', { class: 'btn primary', onclick: closeTab }, t('done'))),
  );
  $('stage').replaceChildren(screen);
}

function showLoading() {
  $('stage').replaceChildren(el('section', { class: 'screen' }, el('div', { class: 'spinner' })));
}

function showEmpty(entries) {
  $('dock').hidden = true;
  const any = entries.some((e) => e.translation && e.status !== 'known');
  const due = nextDue(entries, Date.now());
  const screen = el('section', { class: 'screen' },
    el('div', { class: `badge-big${any ? '' : ' calm'}`, html: any ? ICON.calm : ICON.book }),
    el('h1', { text: any ? t('emptyCaughtUpTitle') : t('emptyNothingTitle') }),
    el('p', { text: any ? (due ? t('emptyCaughtUpHint', relativeFuture(due, locale)) : t('emptyCaughtUpNoDue')) : t('emptyNothingHint') }),
    el('div', { class: 'screen-actions' },
      any && entries.some((e) => e.srs && e.status !== 'known') ? el('button', { class: 'btn', onclick: () => { location.href = `${location.pathname}?extra=1`; } }, t('extraPractice')) : null,
      el('button', { class: 'btn primary', onclick: closeTab }, t('done'))),
  );
  $('stage').replaceChildren(screen);
}

async function closeTab() {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id) return chrome.tabs.remove(tab.id);
  } catch { /* not in a tab (side panel) */ }
  window.close();
}

$('btn-exit').addEventListener('click', () => (state.results.length && state.cursor < state.steps.length ? finish() : closeTab()));

/* ---------- keyboard ---------- */
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const v = state.view;
  const typing = document.activeElement?.tagName === 'INPUT';
  if (e.key === 'Enter') {
    const btn = $('btn-continue') || $('btn-check') || $('btn-reveal');
    if (btn && !btn.disabled && !typing) { e.preventDefault(); btn.click(); }
    return;
  }
  if (!v || typing) return;
  if (v.select && !v.answered && /^[1-9]$/.test(e.key) && Number(e.key) <= v.optionCount) { e.preventDefault(); v.select(Number(e.key) - 1); }
  if (v.kind === 'flash') {
    if (e.key === ' ' && !v.revealed) { e.preventDefault(); v.reveal(); }
    else if (v.revealed && !v.answered && (e.key === '1' || e.key === '2')) v.grade(e.key === '2');
  }
  if (v.kind === 'build_sentence' && e.key === 'Backspace') { e.preventDefault(); v.undo?.(); }
});

boot();
