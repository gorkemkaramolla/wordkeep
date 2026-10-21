// FSRS-5 memory model. Pure: no chrome.* and no clock reads; callers pass `now`.
// Reference: https://github.com/open-spaced-repetition/fsrs4anki/wiki/The-Algorithm

export const DEFAULT_WEIGHTS = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
]);

export const GRADE = Object.freeze({ AGAIN: 1, HARD: 2, GOOD: 3, EASY: 4 });

const DECAY = -0.5;
const FACTOR = 19 / 81; // so that R(S, S) = 0.9
const DAY = 86_400_000;
const MIN_S = 0.1;
const RELEARN_MS = 10 * 60_000; // a failed item comes back in the next session

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Probability of recall after `t` days with stability `s`. */
export function retrievability(t, s) {
  if (!(s > 0)) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, t)) / s, DECAY);
}

/** Days until recall probability falls to `retention`. */
export function intervalFor(s, retention = 0.9) {
  return (s / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1);
}

export function createScheduler({ weights = DEFAULT_WEIGHTS, retention = 0.9, maxInterval = 3650, fuzz = true } = {}) {
  const w = weights;
  const initS = (g) => Math.max(w[g - 1], MIN_S);
  const initD = (g) => clamp(w[4] - Math.exp(w[5] * (g - 1)) + 1, 1, 10);
  const nextD = (d, g) => {
    const delta = -w[6] * (g - 3);
    const damped = d + (delta * (10 - d)) / 9;
    return clamp(w[7] * initD(4) + (1 - w[7]) * damped, 1, 10);
  };
  const recallS = (d, s, r, g) => {
    const hard = g === GRADE.HARD ? w[15] : 1;
    const easy = g === GRADE.EASY ? w[16] : 1;
    return s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp(w[10] * (1 - r)) - 1) * hard * easy);
  };
  const forgetS = (d, s, r) =>
    Math.min(w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r)), s);
  const shortTermS = (s, g) => {
    const next = s * Math.exp(w[17] * (g - 3 + w[18]));
    return g >= GRADE.GOOD ? Math.max(next, s) : next;
  };

  /** Interval in whole days, with a little deterministic fuzz so reviews do not clump. */
  const days = (s, seed) => {
    let ivl = intervalFor(s, retention);
    if (fuzz && ivl >= 3) ivl *= 0.95 + 0.1 * hash01(seed);
    return clamp(Math.round(ivl), 1, maxInterval);
  };

  /**
   * Apply a review with grade `g` (1–4) at time `now` to `srs` (null for a new item).
   * Returns the new state; the input is not mutated.
   */
  function review(srs, g, now, seed = '') {
    if (!(g >= 1 && g <= 4)) throw new RangeError(`grade must be 1-4, got ${g}`);
    let { s, d, reps = 0, lapses = 0, state } = srs || {};
    const last = srs?.last;
    let r = 1;

    if (!srs) {
      s = initS(g);
      d = initD(g);
    } else {
      const elapsed = Math.max(0, (now - last) / DAY);
      r = retrievability(elapsed, s);
      d = nextD(d, g);
      if (elapsed < 1) s = shortTermS(s, g);
      else if (g === GRADE.AGAIN) { s = forgetS(srs.d, s, r); lapses += 1; }
      else s = recallS(srs.d, s, r, g);
    }
    s = Math.max(s, MIN_S);
    reps += 1;

    let due;
    if (g === GRADE.AGAIN) {
      state = srs && srs.state !== 'learning' ? 'relearning' : 'learning';
      due = now + RELEARN_MS;
    } else {
      state = 'review';
      due = now + days(s, `${seed}:${reps}`) * DAY;
    }
    return { state, s: round(s), d: round(d), due, last: now, reps, lapses };
  }

  /** Recall probability now (1 for an item reviewed this instant, 0 for a new item). */
  function currentR(srs, now) {
    if (!srs) return 0;
    return retrievability((now - srs.last) / DAY, srs.s);
  }

  /** Preview of the next interval in days for each grade, for display. */
  function preview(srs, now, seed = '') {
    return [1, 2, 3, 4].map((g) => {
      const n = review(srs, g, now, seed);
      return (n.due - now) / DAY;
    });
  }

  return { review, currentR, preview, retention };
}

const round = (x) => Math.round(x * 10000) / 10000;

function hash01(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** Coarse memory stage for display and exercise choice. */
export function stageOf(srs) {
  if (!srs) return 'new';
  if (srs.state === 'learning' || srs.state === 'relearning' || srs.s < 1) return 'learning';
  if (srs.s < 21) return 'young';
  if (srs.s < 90) return 'mature';
  return 'mastered';
}

/** 0–4 bars of memory strength for compact indicators. */
export function strengthOf(srs) {
  if (!srs) return 0;
  if (srs.s < 1 || srs.state !== 'review') return 1;
  if (srs.s < 7) return 2;
  if (srs.s < 30) return 3;
  return 4;
}
