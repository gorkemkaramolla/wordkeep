# WordKeep learning engine

Saving a word is the easy part. The product only works if saved words become words you
know. This document describes how items are modelled and scheduled.

## The loop

```
read ─► select ─► save ─► enrich ─► meet it again while reading ─► know
              ▲                                   │
              └─── looked it up again = due now ◄─┘
```

1. **Capture** happens while reading. The sentence around the word is kept: it is the
   strongest memory cue the learner has, because they met the word there.
2. **Enrich** runs in the background after a save: part of speech, base form
   ("endpoints" → "endpoint"), pronunciation, English definition, dictionary example
   sentences, synonyms.
3. **Re-encounter**: saving a word that is already in the list means it was not as well
   known as the schedule assumed, so it becomes due again.

## Why there is no quiz

An earlier version had a Duolingo-style practice screen: a daily session of auto-graded
exercises. It was removed. A separate screen is homework: it asks the learner to stop
reading and go somewhere else, and an extension that is only useful when you make time
for it is not used. Review has to happen where the words already are, on the pages being
read, in moments that cost a second or two. The memory model and the review log stay so
those moments can be scheduled and graded from what the learner does while reading.

## Item model (schema v2)

An entry keeps its v1 fields and gains:

| Field | Meaning |
|---|---|
| `srcLang`, `dstLang` | language of the saved text and of its translation |
| `info` | enrichment: `pos`, `lemma`, `phonetic`, `definitions[]`, `examples[]`, `synonyms[]`, `senses[]` |
| `srs` | memory state: `state` (`learning`, `review`, `relearning`), `s`, `d`, `due`, `last`, `reps`, `lapses` |

`srs: null` means the item has never been reviewed (it is *new*).
`status: 'known'` means the learner said "I know this": it is excluded from scheduling.

Reviews go to an append-only log (`wk_reviews`, capped) and daily aggregates to
`wk_stats` (reviews, correct answers, new words, time spent, per day).
`storage.recordReviews` writes both together with the new memory state.

## Scheduling (FSRS-5)

```
R(t, S)      = (1 + 19/81 · t / S) ^ −0.5
interval(S)  = S · (r^(−2) − 1) · 81/19          (r = target retention, default 0.9)
first review : S = w[G−1],  D = w4 − e^(w5·(G−1)) + 1
recall       : S' = S · (1 + e^w8 · (11−D) · S^−w9 · (e^(w10·(1−R)) − 1) · hard · easy)
lapse        : S' = min(w11 · D^−w12 · ((S+1)^w13 − 1) · e^(w14·(1−R)), S)
same day     : S' = S · e^(w17 · (G − 3 + w18))
```

Grades are 1 (Again) to 4 (Easy). Looking a word up again counts as a lapse: the item
becomes due immediately (`storage.markDueNow`).

## Where the code lives

```
extension/shared/learn/fsrs.js       memory model (pure)
extension/shared/learn/session.js    day boundaries, due and new items (pure)
extension/shared/enrich.js           dictionary enrichment (parses the translate response)
extension/shared/storage.js          persistence, migrations, review log
extension/background.js              enrichment queue, lookup-as-lapse
```

The pure modules have no `chrome.*` dependency and are covered by `pnpm test:unit`.

## Later

- Fit FSRS parameters to the learner's own review log once it has a few hundred reviews.
- Highlight saved words on pages the learner reads, as an in-context reminder.
- Sync across devices, Anki deck export with audio.
