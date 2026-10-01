# TASK.md — Round 8: a wall-clock time source for the clock page

AGENTS.md section "Time source" is the specification. This round implements the
time module and the clock page's source switch **only**. `display.schedule`,
`display.rotation` and the no-data message screens are later rounds.

## D1 — `src/core/time.js`

Two exports, no dependencies beyond `Intl`:

```js
// Pure calendar math for one instant, evaluated in a named zone. Never uses the
// container's TZ. Returns null for an unknown/invalid timezone.
zonedParts(timezone, date = new Date())
// -> { time: 'HH:MM:SS', date: 'YYYY-MM-DD', hours, minutes, seconds }

// The source switch for a page. Returns the same shape, or null when the source
// cannot produce a value (see D2) - callers treat null as "no data".
readTime({ settings, entities })
```

- `timezone` defaults to the process zone
  (`Intl.DateTimeFormat().resolvedOptions().timeZone`) when the setting is
  absent, so an unconfigured install still shows the right local time.
- Build the parts from `Intl.DateTimeFormat` with `timeZone`, not from
  `Date#getHours()`, otherwise a container running on UTC shows UTC.
- Never let a bad `timezone` throw out of `readTime`; return null and let the
  caller log.

## D2 — the source switch

`readTime` honours `settings.time_source`:

- `system` (default): `zonedParts(settings.timezone)`. Seconds are real, so the
  analogue watch face ticks instead of freezing at 0.
- `homeassistant`: read `entities[settings.time_entity]?.state` and
  `entities[settings.date_entity]?.state` (an HA `sensor.time` is `HH:MM`, so
  seconds are 0). If either entity is missing or its state is unusable, return
  **null** — that is the contract the next round's no-data screen relies on.

## D3 — the clock page

- `pages/clock/page.js`: use `readTime`; keep the three watch faces and their
  look exactly as they are. When `readTime` returns null, render nothing for
  this frame (the next round adds the message screen) — do not fall back to
  `':'` or `NaN`.
- `defaults` gains `time_source: 'system'`, `timezone: ''` (meaning "process
  zone"); keep `time_entity`/`date_entity` for the HA source.
- `pages/clock/` no longer declares `requires: 'homeassistant'`: its shipped
  default works without HA. A user who sets `time_source: homeassistant`
  accepts that the page then needs HA — say so in a comment.
- `pages/clock/config.yaml` is the local, untracked runtime config. Set
  `time_source: homeassistant` there so the current behaviour of this
  installation is unchanged.

## D4 — tests

- `test/unit/time.test.js` (new): `zonedParts` for a fixed instant in
  `Europe/Berlin` vs `UTC` (must differ by the offset), a DST boundary in both
  directions, midnight (`00:00:00`, not `24:00:00`), an invalid timezone
  returning null, and the default-zone fallback.
- `readTime`: both sources; `system` yields non-empty seconds; `homeassistant`
  returns null when the time entity is missing, when the date entity is missing,
  and when the state is `unknown`/`unavailable`.
- The clock page renders with the system source and produces a non-zero second
  hand for a mocked time — mock the clock by passing an instant, not by waiting
  for the wall clock.

## D5 — docs

`docs/pages.md`: document `time_source`, `timezone`, `time_entity` and
`date_entity` in the clock page's section, and note the seconds difference.
`config.example.yaml` does not change this round.

## Acceptance

`npm test` green, no skipped tests, run twice. The clock must render correctly
both with `time_source: system` and with `homeassistant`. Report the counts and
every file touched. Do not commit.
