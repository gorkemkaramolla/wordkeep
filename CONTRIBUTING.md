# Contributing to WordKeep

Bug reports, ideas and pull requests are welcome.

## How changes get in

All contributions arrive as pull requests against `master`.

1. Open an issue first for anything bigger than a small fix, so we agree on it before you write it.
2. Fork the repository and create a branch (`fix/…` or `feat/…`).
3. Make the change and run the tests.
4. Open a pull request. Say what problem it solves and how you checked it.
   The maintainer reviews and merges.

## Setup

```
pnpm install
pnpm test:unit       # pure logic, under a second
pnpm test:e2e        # drives the real extension in Chromium, ~3 min, needs a display and network
```

Then load the `extension/` folder from `chrome://extensions` (Developer mode → Load unpacked).

## House rules

- Vanilla JavaScript, no build step. Shippable files live in `extension/`.
- New UI strings go into both `extension/_locales/en` and `extension/_locales/tr`.
- No new permissions, analytics or remote code without discussing it in an issue.
- UI changes: include a screenshot in light and dark mode.
- Commit subjects follow Conventional Commits (`fix(card): …`); the body says why.

## Rights

WordKeep is licensed under [GPL-3.0-or-later](LICENSE). By submitting a pull request you
confirm the work is yours to give, you license it under GPL-3.0-or-later, and you also grant
the maintainer a perpetual, worldwide, irrevocable, royalty-free licence to use, modify,
sublicense and relicense it, including under commercial terms. You keep the copyright to
your contribution.
