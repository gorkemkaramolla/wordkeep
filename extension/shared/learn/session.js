// Session building, day boundaries and statistics helpers. Pure.
import { stageOf } from './fsrs.js';
import { shuffle } from './exercises.js';

export const DAY = 86_400_000;
const ROLLOVER_HOURS = 4; // a session at 1 a.m. still counts for the previous day

/** Local calendar day key, with the day ending at 4 a.m. */
export function dayKey(ts, rollover = ROLLOVER_HOURS) {
  const d = new Date(ts - rollover * 3_600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n, 12);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** Items that take part in practice: translated and not marked "I know this". */
export const isEligible = (e) => e.status !== 'known' && !!e.translation;

export function dueItems(entries, now) {
  return entries.filter((e) => isEligible(e) && e.srs && e.srs.due <= now);
}

export function newItems(entries) {
  return entries.filter((e) => isEligible(e) && !e.srs);
}

/** Earliest future due time, or null. */
export function nextDue(entries, now) {
  let min = Infinity;
  for (const e of entries) if (isEligible(e) && e.srs && e.srs.due > now && e.srs.due < min) min = e.srs.due;
  return Number.isFinite(min) ? min : null;
}

/** Consecutive days with at least one review, ending today (or yesterday if today is still open). */
export function streak(days, todayKey) {
  const has = (k) => (days[k]?.reviews || 0) > 0;
  let k = has(todayKey) ? todayKey : addDays(todayKey, -1);
  let n = 0;
  while (has(k)) { n++; k = addDays(k, -1); }
  return n;
}

export function stageCounts(entries) {
  const out = { new: 0, learning: 0, young: 0, mature: 0, mastered: 0, known: 0 };
  for (const e of entries) {
    if (e.status === 'known') out.known++;
    else if (e.translation) out[stageOf(e.srs)]++;
  }
  return out;
}

/**
 * Plan a session.
 * opts: { now, fsrs, sessionSize, newPerDay, newToday, extra, rng }
 * Returns { steps, reviewCount, newCount, extra } where steps are
 *   { type: 'intro' | 'quiz' | 'match', entryId | entryIds }.
 */
export function planSession(entries, opts) {
  const { now, fsrs, sessionSize = 12, newPerDay = 8, newToday = 0, extra = false, rng = Math.random } = opts;
  const byRisk = (a, b) => fsrs.currentR(a.srs, now) - fsrs.currentR(b.srs, now) || a.srs.due - b.srs.due;

  let reviews = dueItems(entries, now).sort(byRisk);
  if (extra && !reviews.length) {
    // ahead-of-schedule practice: the items most likely to be forgotten first
    reviews = entries.filter((e) => isEligible(e) && e.srs).sort(byRisk);
  }

  const backlog = reviews.length;
  const newBudget = Math.max(0, newPerDay - newToday);
  const perSession = Math.max(1, Math.ceil(sessionSize / 3));
  let nNew = backlog > sessionSize * 3 ? 0 : Math.min(newBudget, perSession, Math.max(sessionSize - backlog, Math.min(2, perSession)));
  const fresh = newItems(entries)
    .sort((a, b) => (b.seenCount || 1) - (a.seenCount || 1) || b.createdAt - a.createdAt)
    .slice(0, nNew);
  nNew = fresh.length;
  const nReview = Math.min(reviews.length, Math.max(0, sessionSize - nNew));
  const chosen = reviews.slice(0, nReview);

  // weak items warm up together in a matching round
  const steps = [];
  const weak = chosen.filter((e) => e.type === 'word' && (e.srs.state !== 'review' || e.srs.s < 2));
  let rest = chosen;
  if (weak.length >= 4) {
    const group = weak.slice(0, 5);
    steps.push({ type: 'match', entryIds: group.map((e) => e.id) });
    const ids = new Set(group.map((e) => e.id));
    rest = chosen.filter((e) => !ids.has(e.id));
  }
  for (const e of shuffle(rest, rng)) steps.push({ type: 'quiz', entryId: e.id });

  // spread new words through the session; each intro is quizzed three cards later
  const slots = fresh.length;
  fresh.forEach((e, i) => {
    const at = Math.min(steps.length, Math.round(((i + 1) * steps.length) / (slots + 1)) + i * 2);
    steps.splice(at, 0, { type: 'intro', entryId: e.id });
    steps.splice(Math.min(steps.length, at + 3), 0, { type: 'quiz', entryId: e.id, first: true });
  });

  return { steps, reviewCount: nReview, newCount: nNew, extra: extra && !dueItems(entries, now).length };
}

/** Where a failed item comes back in the running session. */
export function retryPosition(queueLength, cursor) {
  return Math.min(queueLength, cursor + 3);
}
