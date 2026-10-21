// Day boundaries and which items are due under the memory model. Pure.

export const DAY = 86_400_000;
const ROLLOVER_HOURS = 4; // a session at 1 a.m. still counts for the previous day
const NEW_SETTLE_MS = 12 * 3_600_000; // a word met again on the page it was saved from proves nothing
const PEEK_GAP_MS = 30 * 60_000; // peeking again soon after a review is the same lapse

/** Local calendar day key, with the day ending at 4 a.m. */
export function dayKey(ts, rollover = ROLLOVER_HOURS) {
  const d = new Date(ts - rollover * 3_600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Items the memory model schedules: translated and not marked "I know this". */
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

/**
 * Reading past a highlighted word without peeking counts as a (weak) successful review
 * when the word is due, or when it is new and was saved long enough ago.
 */
export function passEligible(e, now) {
  if (!isEligible(e)) return false;
  return e.srs ? e.srs.due <= now : now - (e.createdAt || 0) >= NEW_SETTLE_MS;
}

/** Peeking at a highlighted word's meaning counts as a lapse, at most once per short window. */
export function peekCounts(e, now) {
  return isEligible(e) && (!e.srs || now - e.srs.last >= PEEK_GAP_MS);
}
