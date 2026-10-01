# AGENTS.md

Guidance for agents and developers working in this repository.

> **Status: complete rewrite.** The flat first draft (`pixoo64.js`,
> `renderer.js`, `config.js`, `controls.js`, `homeassistant.js`, `state.js`,
> `pages/*.js`) has been replaced by the modular layout described below. Nothing
> of the old layout is left; where an older document disagrees, **this one
> wins**.

## Project overview

`pixoo64-streamer` renders a 64x64 canvas and streams the pixels to a physical
**Divoom Pixoo64** LED display over the local network. The same frames are
mirrored to a browser ("virtual screen") over a WebSocket, so the display can be
previewed without hardware.

Display content comes from a **Home Assistant** instance (time, date, weather,
room temperatures, ...). User input arrives from Home Assistant too: as entity
**state changes** (a rotary knob, a brightness slider) or as **events on the Home
Assistant event bus** (Z-Wave JS notifications, MQTT, mobile-app actions). Both
are mapped to actions by a declarative rule list in `config.yaml`.

The project is meant to be published: one clear configuration file, one
directory per page, no build step, no hidden magic.

## Tech stack

- **Runtime:** Node.js >= 22.9, ES modules (`"type": "module"`). No build step.
- **HTTP / WS server:** Fastify + `@fastify/websocket` + `@fastify/static`.
- **Rendering:** `canvas` (node-canvas) into an offscreen 64x64 canvas.
- **GIF decoding:** `omggif` (`GifReader`).
- **Display hardware:** `pixoo-api` (`PixooAPI`) over the local HTTP API.
- **Home Assistant:** `home-assistant-js-websocket` (long-lived token auth).
- **Persistence:** `lowdb` (`JSONFilePreset`).
- **Configuration:** `yaml`.
- **Tests:** the built-in `node --test` runner. No test framework dependency.

## Repository layout

```
config.example.yaml   Documented template; copy to config.yaml (gitignored).
.env.example          Template for secrets and env overrides (gitignored copy).
src/
  index.js            Entry point: load config, build the app, start it.
  app.js              Wires config + core + display + ha + control + pages + server.
  config/             config.yaml + env loading, validation, defaults.
  core/
    canvas.js         The 64x64 canvas and the drawing helpers.
    assets.js         Asset loading (images and GIF frames).
    background.js     Background-GIF registry + autoplay state.
    state.js          lowdb persistence and the per-page stores.
    log.js            Leveled logger ([pixoo64] prefix, English messages).
    pager.js          Positive modulo helper.
    time.js           The single wall-clock/timezone reader (clock + schedule).
    rotation.js       Timer-driven page advance, with per-page durations.
  display/
    index.js          Display manager: frame fan-out, active gating.
    pixoo.js          Pixoo64 driver (connect, retry, white balance, push).
    preview.js        Event bus for the browser preview stream.
  homeassistant/
    index.js          Connection, entity subscription, event subscription.
  control/
    index.js          Rule engine: triggers -> actions.
    triggers.js       State and event trigger matching.
    actions.js        Action dispatch (global actions + page actions).
  pages/
    loader.js         Discovers pages/*/page.js, loads config.yaml + assets.
    page-kit.js       definePage() plus the noDataReason()/drawNoData() guard.
  server/
    index.js          Fastify instance: preview, /stream, JSON API.
    public/index.html The virtual screen.
pages/
  _template/          Copy this directory to start a new page.
    page.js
    config.yaml
    assets/.gitkeep
  clock/              One directory per page: logic + settings + assets.
  gifs/
  temps/
  weather/
assets/fonts/         TTF fonts registered globally by core/canvas.js.
test/
  unit/               Fast, isolated tests.
  integration/        Boots the app against mock HA + mock Pixoo.
  helpers/            Mock Home Assistant, mock Pixoo, frame client, boot helper.
scripts/
  capture.js          Headless frame capture (writes PNGs) for verification.
  deploy.sh           Deployment helper (development only, see below).
```

## Configuration

Two files, both optional in the sense that sensible defaults exist:

- **`config.yaml`** — everything that is not a secret. `config.example.yaml` is
  the documented template; `config.yaml` is gitignored. Path is overridable with
  `PIXOO_CONFIG`.
- **`.env`** — secrets and environment overrides only (`PIXOO_*`).

**Precedence: `PIXOO_*` environment variable > `config.yaml` > built-in default.**
Secrets (the Home Assistant token) are only ever read from the environment.
Never write a token, host or password into a tracked file.

`config.example.yaml` documents every key with a comment. The top-level shape is:

```yaml
homeassistant:   # protocol, host, port, events (extra event types to subscribe)
display:         # active[] conditions, pixoo{host,timeout,...}
server:          # host, port, previewDelay
control:         # debounce, triggers[]
```

A missing `display.pixoo.host` disables the hardware driver: the app then runs
preview-only. That is the normal development mode.

### Env vars

| Variable | Meaning |
| --- | --- |
| `PIXOO_CONFIG` | Path to the YAML config (default `./config.yaml`). |
| `PIXOO_HA_TOKEN` | Home Assistant long-lived access token. Required only when `homeassistant.host` is set. |
| `PIXOO_HA_IP`, `PIXOO_HA_PROTOCOL`, `PIXOO_HA_PORT` | HA connection overrides. |
| `PIXOO_IP` | Pixoo host. Empty string disables the hardware driver. |
| `PIXOO_TIMEOUT`, `PIXOO_RECONNECT_DELAY` | Pixoo timings (ms). |
| `PIXOO_WHITE_BALANCE`, `PIXOO_WHITE_BALANCE_INTERVAL` | `"r,g,b"` and ms. |
| `PIXOO_PREVIEW_HOST`, `PIXOO_PREVIEW_PORT`, `PIXOO_PREVIEW_DELAY` | Web server. |
| `PIXOO_STATE_FILE` | lowdb file (default `./db.json`). |
| `PIXOO_LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error` \| `silent`. |

## Control (Home Assistant -> actions)

All input handling lives in `control.triggers` in `config.yaml`. There is no
`controls.js` to edit any more, and no page may read the input device itself.

Two trigger types:

```yaml
control:
  debounce: 1000            # default for every trigger, overridable per trigger
  triggers:
    # (1) entity state change
    - type: state
      entity: sensor.knob_1_pixoo_action
      attribute: event_type # optional: match this attribute instead of state
      to: [single, toggle]  # string or list; omit to match any value
      from: [idle]          # optional
      attributes: { direction: up } # optional subset match on other attributes
      action: select
      on: change            # 'change' (default) or 'any' — see below
      debounce: 800         # optional per-trigger override
      page: 0               # optional relative page shift
    # (2) Home Assistant event bus
    - type: event
      event_type: zwave_js_value_notification
      data: { node_id: 5, value: KeyPressed2x }   # optional subset match
      action: next_page
```

- `attribute` (optional) compares `to`/`from` against `entity.attributes[attribute]`
  instead of `entity.state`. A missing attribute never matches. Needed for
  `event.*` entities, whose state is `unknown` and whose action lives in
  `event_type`.
- `attributes` (optional) is a subset match on the entity's other attributes, so
  a gesture in one attribute can be narrowed by another (the knob turn reports
  `event_type: brightness_step` plus `direction: up|down`; only the `up` trigger
  fires). Every listed key must match, nested objects recursively. A missing
  listed attribute never matches. This is the same subset rule as an event
  trigger's `data`.
- The debounce window is per **input source**, not per trigger: state triggers
  share one window keyed by `entity`, event triggers one keyed by `event_type`.
  One physical gesture can arrive as several triggers (a knob turn emits
  `brightness_step` and, hundreds of milliseconds later, a follow-up gesture), so
  a burst from one device produces a single action — this is the legacy
  behaviour, which kept one timestamp per input. A trigger's own `debounce`
  still overrides `control.debounce`, and `debounce: 0` never suppresses.
- `on: change` (default) fires when the entity's state **or** its
  `last_changed` / `last_updated` timestamp changes. `on: any` re-evaluates the
  trigger on every Home Assistant update (legacy behaviour; needed for sensors
  that keep the same value and do not refresh their timestamps).
- Event triggers are subscribed on demand: `homeassistant/index.js` subscribes
  to exactly the event types that appear in the trigger list (plus anything in
  `homeassistant.events`). A subscription that cannot be established must be
  logged, never silent.
- `page` shifts the current page index (positive = forward, wraps around).
- Everything else is handed to the **active page** as its `action` for exactly
  one frame. Built-in global actions: `next_page`, `prev_page`. `select` is
  **not** global — it is delivered to the page like any other action.

## Pages

A page is a directory under `pages/`. Directories starting with `_` are ignored
by the loader (that is why `_template/` is never rendered).

```
pages/<name>/
  page.js        Logic. Exports the result of definePage().
  config.yaml    Settings (enabled, order, framerate, background, settings{}).
  assets/        Optional. Images and GIFs, loaded recursively.
```

`page.js`:

```js
import { definePage } from '#pages/page-kit.js';
import { drawAsset, renderText } from '#core/canvas.js';

export default definePage(import.meta.url, {
  // Defaults for everything in the `settings` block of config.yaml.
  defaults: {
    time_entity: 'sensor.time',
  },

  // Optional. 'homeassistant' makes the loader skip this page when no HA host
  // is configured, instead of rendering a page that can never have data.
  requires: 'homeassistant',

  // Optional, runs once at startup: load extra data, register backgrounds.
  async setup({ settings, assets, log, registerBackground }) {},

  // Required. Called once per frame of the rotation.
  render({
    frame,        // monotonically increasing frame counter
    action,       // action string for this frame, or '' — consumed once
    entities,     // Home Assistant entities, keyed by entity_id
    settings,     // page config.yaml `settings` merged over `defaults`
    assets,       // { 'number-0.png': <image|frames[]>, 'sub/x.gif': ... }
    store,        // persistent, page-scoped: store.get(k, d), store.set(k, v)
    pager,        // positive modulo helper
    resolution,   // { x: 64, y: 64 }
    homeassistant,// { configured, connected } — freshly evaluated per frame
    log,
  }) {},
});
```

Rules:

- Pages never use `this` (the module namespace is frozen) and never touch the
  canvas directly except through the helpers from `#core/canvas.js`.
- Everything a page needs lives in its own directory: logic, settings, assets.
  Page-specific assets must **not** be added to the shared `assets/` folder.
  The shared folder holds only the globally registered fonts.
- Page-persistent values go through `store`, never into `db.data` directly.
- `config.yaml` keys: `enabled` (default `true`), `order` (default 0, lower runs
  earlier, ties broken by directory name), `framerate` (default 5),
  `background` (default `true`), `settings` (free-form).
- Use `#core/*`, `#pages/*`, `#config` subpath imports — never `../../src/...`.
- A page that cannot work without Home Assistant declares
  `requires: 'homeassistant'`; the loader then skips it when no host is
  configured, with a single info log. A page that *can* work without HA must
  still handle the no-data states explicitly instead of rendering `NaN`.

### Async render and the frame contract

The render loop `await`s `render()`, so a page may be async and the frame is
pushed to the display only after the returned promise settles. A rejection is
logged and the loop survives. Two consequences follow:

- The canvas is cleared before every frame, so a page must draw its complete
  content on every call and must never rely on pixels left by the previous
  frame. Because the push waits for the promise, an incomplete canvas can no
  longer leak to the panel.
- Because the loop waits, a page must not perform unbounded I/O inside
  `render`; it blocks the whole rotation. All current pages only touch memory
  and the local lowdb store.

### Background GIFs

The render loop draws the active background GIF behind every page that has
`background: true`. Backgrounds are registered by a page, not by the core: the
`gifs` page registers every GIF in `pages/gifs/assets/backgrounds/` and owns the
autoplay/selection state. If no page registers a background, nothing is drawn.

## Optional Home Assistant

Home Assistant is an optional integration, not a requirement. The app must run,
render and serve the preview with no HA configured at all.

- The module boundary is `src/homeassistant/` (config in, `onEntities`/`onEvent`
  out). It is inert when `homeassistant.host` is empty, and nothing outside that
  directory may import the HA client library.
- `homeassistant.token` (env `PIXOO_HA_TOKEN`) is validated **only** when a host
  is configured. Without a host the app starts without a token.
- `status()` reports `configured` next to `connected`, so pages and the display
  gate can tell "not configured" from "configured but down".
- Pages that cannot work without HA declare it: `requires: 'homeassistant'` in
  `definePage()`. The loader skips them when no host is configured, with one
  info log — they never enter the rotation.
- Pages that can work without HA must degrade visibly: never render `NaN`, never
  look up `assets['undefined.png']`. Three states are distinguished — not
  configured, configured but disconnected, and entity missing. The last one
  names the entity, because a typo'd entity id must not look like "HA is off".
- The render context carries `homeassistant: { configured, connected }`.

### Time source

Wall-clock time is a page setting, not a hard dependency on HA:

```yaml
# pages/clock/config.yaml
settings:
  time_source: system          # system | homeassistant
  timezone: Europe/Berlin      # used by time_source: system
  time_entity: sensor.time     # used by time_source: homeassistant
  date_entity: sensor.date
```

`src/core/time.js` is the single place that reads wall-clock time; both the
clock page and the display schedule use it. It must honour `timezone` rather
than the container's `TZ`. `time_source: system` also supplies seconds, so the
analogue watch face ticks.

## Display

`display/index.js` is the only place that knows about hardware:

- Every rendered frame is published on the preview bus (WebSocket `/stream`).
- The frame is pushed to the Pixoo only when the device is online **and** every
  condition in `display.active` matches the current entities (empty list =
  always active). This replaces the old hard-coded brightness check.
- `display.schedule` is a second, optional gate: the display is driven only
  inside `from`/`to` (`HH:MM`, `timezone` respected). A window whose `from` is
  later than its `to` wraps over midnight; `from` is inclusive, `to` exclusive.
  The two gates are ANDed and each may be omitted.
- Without HA configured, `display.active` conditions can never be evaluated:
  treat the display as active and log one warning, because a silently dark
  display is the worst outcome. A configured-but-not-yet-connected HA keeps it
  inactive (fail safe); a connection lost while running keeps the last known
  entity values, so the display does not flicker off.
- `display.rotation` advances the page on a timer: `interval` (ms, 0 = off), an
  optional `durations` map per page name and an optional `only` allowlist. It
  must use the same page-advance path as the `next_page` action, and **any
  manual page change resets the timer** — otherwise a knob press is undone
  seconds later. The gifs page rotates its background every `gifDuration`
  independently, so a rotation interval shorter than `gifDuration` means the
  background never visibly changes while the page is up; the README section
  *"The pages change on their own every N seconds"* documents the interaction.
- Driver failures must never crash the render loop: mark the device offline and
  retry after `display.pixoo.reconnectDelay`.

## Server

| Route | Purpose |
| --- | --- |
| `GET /` | The virtual screen (static `server/public/`). |
| `WS /stream` | Raw RGBA frames, 64*64*4 bytes, unchanged protocol. |
| `GET /config.js` | Preview tuning (`window.PIXOO_PREVIEW_DELAY`). |
| `GET /api/status` | Pages, active page, HA/Pixoo/display status. |
| `GET /api/pages` | Page list with name, order, framerate, enabled. |
| `POST /api/action` | `{ "action": "next_page" }` — inject a control action. |
| `GET /health` | `200 { "status": "ok" }`. |

`POST /api/action` exists so Home Assistant (REST command) and the tests can
drive the display without the input device.

## Testing

`npm test` runs `node --test 'test/**/*.test.js'` (a positional directory
argument is not accepted on Node 22, and bare `node --test` would also pick up
`test/helpers/` as test files). Tests must be deterministic, must not need
Home Assistant, a Pixoo or internet access, and must finish in well under a
minute.

- `test/helpers/mock-ha.js` — a WebSocket server speaking the real Home Assistant
  protocol (`auth_required` -> `auth` -> `auth_ok`, `get_states`,
  `subscribe_events`, `state_changed` and arbitrary events). Tests inject states
  and events deterministically.
- `test/helpers/mock-pixoo.js` — an HTTP server answering `POST /post` with
  `{ "error_code": 0 }` and decoding `Draw/SendHttpGif` payloads so tests can
  assert that real pixels left the process.
- `test/helpers/frame-client.js` — connects to `/stream`, collects frames.
- `test/helpers/app.js` — boots the app on an ephemeral port with mocks and
  stops it again; every test must clean up (`t.after`).
- Unit tests cover config loading/validation/precedence, the control engine
  (state and event triggers, `to`/`from`, `on`, debounce, page shifts), the page
  loader, the drawing helpers and the display gating.
- `test/unit/time.test.js` covers the timezone-aware wall-clock reader and the
  schedule window (midnight wrap, inclusivity).
- `test/unit/clock.test.js` covers the clock page's system and Home Assistant
  time sources, including the ticking analogue face.
- `test/unit/no-data.test.js` covers the `noDataReason()` guard (unconfigured,
  offline, missing entity) and that guarded pages draw only the message.
- `test/unit/rotation.test.js` covers the timer-driven rotation: per-page
  durations, the `only` allowlist and the manual-change reset.
- Integration tests boot the whole app and assert: frames arrive on `/stream`;
  a state change switches the page; an HA event switches the page;
  `POST /api/action` works; the mock Pixoo received pixel data with the expected
  colours.

`scripts/capture.js` writes PNG snapshots of the live stream for visual checks:

```bash
node scripts/capture.js --port 5010 --frames 5 --out tmp/frames
```

## Conventions

- **English everywhere** — code, comments, log and error strings, README, tests.
- 2-space indentation, single quotes, semicolons, trailing commas.
- Prefer `const`/`let` and modern ESM over the legacy `var`/`.then()` style; the
  rewritten code is expected to be cleaner than the flat draft it replaces.
- Comments are sparse and explain *why*, not *what*.
- Rendering coordinates are whole pixels on a 64x64 grid; keep smoothing and
  antialiasing disabled.
- No new runtime dependency without a reason; this is a hobby project and should
  install quickly.

## Gotchas

- **`node --test` needs a glob, not a directory.** On Node 22 a positional
  directory argument is treated as a module path and the run dies with
  `Cannot find module .../test`. The `test` script uses
  `node --test 'test/**/*.test.js'`; bare `node --test` would additionally load
  `test/helpers/*.js` as if they were test files.
- **Never hand lowdb a shared default object.** `JSONFilePreset(file, data)`
  stores the object you pass **by reference**, so a module-level constant
  becomes `db.data` and the first mutation poisons every later
  `createState()` call in the same process. `src/core/state.js` therefore builds
  a fresh object per call — keep it that way, and keep the test that boots the
  app twice.
- **`store.set()` rewrites the whole state file.** Call it on an action or on a
  slow timer, never once per frame.
- **The rotation order is part of the product.** Page `order` values must stay
  `gifs` 0, `clock` 1, `weather` 2, `temps` 3, otherwise the display starts on a
  different page than the legacy app did.

## Development and deployment

- Development happens in **LXC 108** (`~/projects/pixoo64-streamer`).
- Development must never drive the real LED panel: development runs and tests
  use `PIXOO_PREVIEW_PORT=5010` (dev) or an ephemeral port (tests), and point
  `display.pixoo.host` at a mock or leave it empty. Never bind port 5000 on
  the deployment host.
- The live service runs on **the deployment host** (`root@your-host`) on port 5000 as
  the pm2 process `pixoo64-streamer`, from the clone in `/root/pixoo64-streamer`.
  It is started as `pm2 start npm --name pixoo64-streamer -- start` (from that
  directory), never as `pm2 start src/index.js`.
- Two traps make that distinction matter, and both are invisible. pm2 does not
  pass `--node-args` to the child process, so `node --env-file-if-exists=.env`
  never runs and `.env` is not loaded; the app then exits with
  `Invalid configuration: - PIXOO_HA_TOKEN is required`. And `src/index.js` only
  calls `main()` when it is node's direct entry point, which pm2's fork mode
  does not provide — pm2 then reports the process as `online` while nothing
  listens and both log files stay empty. The npm route loads `.env` through the
  `start` script in `package.json` and is the supported one.
- Deploying a change: `bash scripts/deploy.sh` inside `/root/pixoo64-streamer`.
  It does a fast-forward pull, runs `npm ci` only when the lockfile changed,
  restarts pm2, then verifies `GET /`, the `/stream` handshake and the error log.
  Code reaches the panel only this way.
- The legacy `pixoo64-streamer-legacy` stays installed but stopped as the
  rollback: `pm2 stop pixoo64-streamer && pm2 start pixoo64-streamer-legacy`.
  Both want port 5000 and must never run at the same time; after any restart or
  stop, exactly one process may listen on 5000 (`ss -ltn | grep -c ':5000'`).
  `display.pixoo.online` in `GET /api/status` is what proves the panel is really
  being driven — `pm2 list` saying `online` proves nothing.
