# WordKeep learning engine

Saving a word is the easy part. The product only works if saved words become words you
know. This document is the design for that half: how items are modelled, scheduled,
exercised and graded.

## The loop

```
read ─► select ─► save ─► enrich ─► practice (daily, 5–10 min) ─► know
              ▲                                   │
              └─── looked it up again = due now ◄─┘
```

1. **Capture** happens while reading. The sentence around the word is kept: it is the
   strongest memory cue the learner has, because they met the word there.
2. **Enrich** runs in the background after a save: part of speech, base form
   ("endpoints" → "endpoint"), pronunciation, English definition, dictionary example
   sentences, synonyms. This is what makes varied exercises possible.
3. **Practice** is a short daily session of auto-graded exercises. No self-rating
   buttons: people are poor judges of their own recall and the buttons are friction.
4. **Re-encounter**: saving a word that is already in the list means it was not as well
   known as the schedule assumed. It is moved to the front of the next session, where a
   real answer decides whether it was a lapse.

## Principles

- **Retrieval, never re-reading.** Every review is a question.
- **Spacing by a memory model.** Each item has a stability `S` (days until recall drops to
  90 %), a difficulty `D` and a retrievability `R`. We use FSRS-5 with its published
  default parameters; reviews are logged so the parameters can be fitted per user later.
- **Desirable difficulty.** The exercise gets harder as the memory gets stronger:
  recognise → recall with cues → recall freely → recall in a new context.
- **Context first, then transfer.** Early cloze exercises use the learner's own sentence;
  later ones use dictionary examples so the word is not tied to one sentence.
- **Small, daily, finite.** Default session is 12 exercises. New words are capped per day
  so a reading binge never turns into a review backlog. The toolbar badge shows what is due.

## Item model (schema v2)

An entry keeps its v1 fields and gains:

| Field | Meaning |
|---|---|
| `srcLang`, `dstLang` | language of the saved text and of its translation |
| `info` | enrichment: `pos`, `lemma`, `phonetic`, `definitions[]`, `examples[]`, `synonyms[]`, `senses[]` |
| `srs` | memory state: `state` (`learning`, `review`, `relearning`), `s`, `d`, `due`, `last`, `reps`, `lapses` |

`srs: null` means the item has never been practised (it is *new*).
`status: 'known'` means the learner said "I know this": it is excluded from practice.

Reviews go to an append-only log (`wk_reviews`, capped) and daily aggregates to
`wk_stats` (reviews, correct answers, new words, time spent, per day).

## Scheduling (FSRS-5)

```
R(t, S)      = (1 + 19/81 · t / S) ^ −0.5
interval(S)  = S · (r^(−2) − 1) · 81/19          (r = target retention, default 0.9)
first review : S = w[G−1],  D = w4 − e^(w5·(G−1)) + 1
recall       : S' = S · (1 + e^w8 · (11−D) · S^−w9 · (e^(w10·(1−R)) − 1) · hard · easy)
lapse        : S' = min(w11 · D^−w12 · ((S+1)^w13 − 1) · e^(w14·(1−R)), S)
same day     : S' = S · e^(w17 · (G − 3 + w18))
```

Grades are produced by the exercise, not by the learner:

| Outcome | Grade |
|---|---|
| wrong | Again (1) |
| right, but with a hint, a typo or a missing accent | Hard (2) |
| right | Good (3) |
| typed exactly and quickly on a recall exercise | Easy (4) |

A wrong answer re-queues the item later in the same session with an easier exercise.
The retry is a same-day review, so FSRS applies its short-term formula.

## Exercises

| Stage (stability) | Words | Sentences |
|---|---|---|
| new | introduction card, then *choose the meaning* | introduction, then *choose the translation* |
| < 2 days | choose meaning · choose word · listen and choose · match pairs | choose the translation |
| 2–7 days | fill the blank (choose) · choose word · from definition · listen and choose | choose the translation |
| 7–21 days | fill the blank (type) · type the word · dictation | build the sentence from tiles |
| ≥ 21 days | type the word · fill the blank in a new sentence · dictation | build the sentence |

Constraints decide what is available for an item: a cloze needs a sentence that contains
the word, *from definition* needs enrichment, listening needs a speech voice for the
language, multiple choice needs at least three plausible distractors from the learner's
own list. A self-graded flashcard is the fallback that is always possible.

Distractors come from the learner's own words, preferring the same part of speech and a
similar length, and never a different form of the same word.

## Session

1. Due items, most at risk first (lowest `R`).
2. New items: the most often re-encountered and most recent first, capped per day and per
   session; none when the backlog is larger than three sessions.
3. Interleave: a new word's introduction is followed by its first quiz a few cards later.
4. Nothing due → "all caught up", with optional extra practice on the weakest items.

## Where the code lives

```
extension/shared/learn/fsrs.js       memory model (pure)
extension/shared/learn/grading.js    answer checking, grade mapping (pure)
extension/shared/learn/exercises.js  exercise generation and distractors (pure)
extension/shared/learn/session.js    session building, day boundaries, stats helpers (pure)
extension/shared/enrich.js           dictionary enrichment (parses the translate response)
extension/shared/storage.js          persistence, migrations, review log
extension/background.js              enrichment queue, due badge, lookup-as-lapse
extension/practice/                  the practice screen
```

The pure modules have no `chrome.*` dependency and are covered by `pnpm test:unit`.

## Later

- Fit FSRS parameters to the learner's own review log once it has a few hundred reviews.
- Highlight saved words on pages the learner reads, as an in-context reminder.
- Sync across devices, Anki deck export with audio.
