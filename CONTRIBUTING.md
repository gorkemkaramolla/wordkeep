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

WordKeep's source is public but not under an open source licence (see [LICENSE](LICENSE)).
You may fork and modify it to prepare a contribution. By submitting a pull request you
confirm the work is yours to give, and you grant the copyright holder a perpetual,
worldwide, irrevocable, royalty-free licence to use, modify, sublicense and sell it as
part of WordKeep. You keep the copyright to your contribution.
