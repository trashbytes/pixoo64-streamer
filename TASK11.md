# TASK.md — Round 11: `display.rotation`, changing pages on a timer

AGENTS.md ("Display") specifies this. This is the last feature of the
optional-HA profile.

Motivation: page selection works only through a knob or an HA trigger. Without
either — the normal case for a stranger who installs this — the display would
sit on one page forever.

## D1 — config

```yaml
display:
  rotation:
    interval: 30000            # ms; 0 or absent = off (input only)
    durations:                 # optional per-page override
      gifs: 60000
      clock: 15000
    only: [gifs, clock]        # optional allowlist
```

- Default is **off** (`interval: 0`): existing installations must not start
  changing pages by themselves.
- `durations` keys are page names; an unknown name is a startup warning, not an
  error (the page may simply be disabled).
- `only` restricts which pages the **rotation** visits. It must not restrict
  manual navigation: a knob press still moves to the next page in the full
  order. Document that difference.
- Validate: `interval` a non-negative integer, `durations` values
  non-negative integers.

## D2 — one page-advance path

Today the page index is written in two places: `injectAction('next_page'|
'prev_page')` in `src/app.js` and the `next_page`/`prev_page` action in
`src/control/index.js`. The rotation must not become a third.

Extract one helper (e.g. in `src/core/pager.js`) — `advancePage({ db,
pageCount, delta })`, async, which applies the wrap and writes the state — and
make `src/app.js` and `src/control/index.js` use it. Behaviour must not change:
the existing tests for `next_page`/`prev_page` stay green untouched.

## D3 — the rotation module

A small module (e.g. `src/core/rotation.js`) with an injected timer so it is
testable:

```js
createRotation({ config, pageCount, currentPageName, advance, log })
// -> { start(), stop(), reset(), nextDelay() }
```

- The delay after showing page X is `durations[X] ?? interval`.
- **Any manual page change resets the timer.** Otherwise a knob press is undone
  seconds later — this is the detail that decides whether the feature feels
  right. The rotation's own advance must not reset it.
- `only`: when advancing, land on the next allowed page (bounded by the number
  of pages, so a list that matches nothing cannot loop forever).
- Wire it in `src/app.js`: `start()` in `app.start()`, `stop()` in `app.stop()`,
  `reset()` wherever a page change comes from an input. Do not let it run in
  tests that do not ask for it (default off).
- Expose the current rotation state in `app.status()` (e.g.
  `display.rotation: { enabled, interval }`) so the preview can show it.

## D4 — tests

- `test/unit/rotation.test.js` (new): advances after the interval; uses the
  per-page duration; a manual change resets the timer (with a long interval,
  change the page, wait less than the interval, assert no auto-advance);
  `interval: 0` never advances; `only` skips the pages it excludes; `only` does
  not affect manual navigation; `stop()` really stops (no timer left running —
  assert the process can exit, or that a callback counter stops growing).
- `test/unit/config.test.js`: validation of `interval`/`durations`, the unknown
  page-name warning.
- An integration test: boot with a short `interval` and assert `activePage`
  changes on its own, then that a `next_page` action resets the timer.

## D5 — docs

`config.example.yaml`: the `rotation` block with comments. `README.md`: a short
"the pages change on their own every N seconds" example, and the interaction
with the gifs page's own `gifDuration` — a rotation interval shorter than the
GIF duration means the background never visibly changes while the page is up,
so either keep `interval >= gifDuration` or leave the gifs page out of `only`.

## Acceptance

`npm test` green, no skipped tests, run twice. Report the counts and every file
touched. Do not commit.
