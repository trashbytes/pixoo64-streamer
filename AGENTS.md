# AGENTS.md — pixoo64-streamer

Renders a 64×64 canvas and streams the pixels to a physical **Divoom Pixoo64** LED display
over the local network; the same frames are mirrored to a browser ("virtual screen") over a
WebSocket, so it can be previewed without hardware. Display content comes from **Home
Assistant** (time, date, weather, room temperatures); user input also arrives from HA, as
entity state changes or event-bus events, and is mapped to actions by a declarative rule list
in `config.yaml`.

## Commands

```bash
npm install
npm start                        # the app; server on http://0.0.0.0:5000/ by default
npm test                         # node --test 'test/**/*.test.js'
node scripts/capture.js --port 5010 --frames 5 --out tmp/frames   # PNG snapshots of the stream
node scripts/gif-to-panel.js in.gif name --out pages/gifs/assets/backgrounds
                                 # 64x64 background; keeps the source timing
node scripts/fps-lab/make-ruler.mjs --fps 25 --out ruler.gif
                                 # rate-measurement GIF (see docs/panel-framerate.md)
cp config.example.yaml config.yaml
cp .env.example .env
cp -r pages/_template pages/my-page   # start a new page
bash scripts/deploy.sh                # inside /root/pixoo64-streamer on the deployment host
```

No build step and no lint script. Runtime: Node ≥ 22.9, ES modules.

## Repository map

- `src/index.js` — entry point; `src/app.js` wires everything.
- `src/config/` — `config.yaml` + env loading, validation, defaults.
- `src/core/` — canvas + drawing helpers, assets, background registry, lowdb state, logger,
  pager, `time.js` (the single wall-clock/timezone reader), rotation.
- `src/display/` — display manager (frame fan-out, active gating), Pixoo driver, preview bus.
- `src/homeassistant/` — HA connection, entity + event subscriptions.
- `src/control/` — the trigger→action rule engine.
- `src/pages/` — page loader and `page-kit.js` (`definePage`, no-data guard).
- `src/server/` — Fastify instance (preview, `/stream`, `/panel/:name`, JSON API) + `public/index.html`.
- `pages/` — one directory per page (`_template/` is the starting point; `_`-prefixed dirs
  are ignored by the loader).
- `assets/fonts/` — TTF fonts registered globally.
- `test/` — `unit/`, `integration/`, `helpers/` (mock HA, mock Pixoo, frame client, boot).

## Configuration

- `config.yaml` — everything that is not a secret; `config.example.yaml` is the documented
  template, `config.yaml` is gitignored. Override the path with `PIXOO_CONFIG`.
- `.env` — secrets and env overrides only (`PIXOO_*`).
- **Precedence: `PIXOO_*` env var > `config.yaml` > built-in default.** Secrets (the HA
  token) are read only from the environment — never write a token, host or password into a
  tracked file.
- A missing `display.pixoo.host` disables the hardware driver (preview-only) — the normal
  development mode.

## Control (Home Assistant → actions)

All input handling lives in `control.triggers` in `config.yaml`; no page reads the input
device itself. Two trigger types: `state` (entity state change, with optional `attribute`,
`to`/`from`, and an `attributes` subset match) and `event` (HA event bus, with an optional
`data` subset match). A trigger maps to an `action` (global `next_page`/`prev_page`, a
relative `page` shift, or a page action such as `select`).

- The debounce window is per **input source** (`entity` / `event_type`), not per trigger, so a
  burst from one device produces a single action. A per-trigger `debounce` overrides the
  default; `debounce: 0` never suppresses.
- `on: change` (default) fires on state or `last_changed`/`last_updated` change; `on: any`
  re-evaluates on every HA update (needed for sensors that keep the same value).
- Event types are subscribed on demand from the trigger list; a subscription that cannot be
  established must be logged, never silent.
- **The knob is an event entity, not the legacy sensor.** `sensor.knob_1_pixoo_action` stays
  `unknown`; the real input is `event.knob_1_pixoo_action`, whose `event_type` names the
  gesture and whose `direction` attribute carries up/down for `*_step` events. The legacy
  joined names (`brightness_step_up`, `color_temperature_step_up`) never match — a trigger
  written that way is silently dead, which is exactly how page switching stopped working.
  Every fired action is logged at info level so a gesture with no matching trigger is visible.
- **A turn can arrive as `color_temperature_step` or as `brightness_step`**, so the same
  physical gesture can hit two different trigger families. The debounce is per entity, not per
  trigger, so whichever comes first in the list wins — the order in `control.triggers` is part
  of the behaviour, not cosmetics.

### Action vocabulary

The page-level action names mean the same thing on every page; a page that has nothing to
step or pause ignores them. New pages follow this table instead of inventing actions.

| action | meaning |
| --- | --- |
| `next_page` / `prev_page` | Global: move the page index. Handled before the page runs, so a page never sees them. |
| `right` / `left` | The page's own item, one step forward/back: gifs steps the background, clock the watchface, weather the bottom strip view (which has a single view right now, so the step is a no-op). A manual step restarts that page's timer. |
| `select` | Play/pause the page's automatic advance: gifs toggles the background autoplay, weather the strip rotation, youtube the playlist autoplay (off = the current video repeats). The state lives in the page `store`, the config value is only the initial state, and the page answers with a toast (`Play` / `Pause`). |
| `backdrop` | Global: the active page becomes the backdrop of every other page, or stops being it. Only pages that declare `backdrop: true` may be selected; on any other page the action is a warning in the log. |

Anything else is a page-specific extra. The browser preview mirrors the vocabulary: `◀ ▶`
send `prev_page`/`next_page`, `⟲ ⏯ ⟳` send `left`/`select`/`right`.

### Feedback: toasts

The panel has no status line, so an interaction that is not self-evident answers
with a **toast** (`src/core/toast.js`, `toast(text)` + `drawToast()`): white
size-6 text in a tinted box along the bottom edge. The app draws it after the
page has rendered, so nothing paints over it and it survives a page change.

- The box keeps a 2 px gap to the left, right and bottom edge, spans the whole
  width and grows upward when the message wraps.
- Text only — no icon assets, and no colour: the message carries the state
  (`Play` / `Pause`), the background a step selected, or `BG on` / `BG off` /
  `No BG` for the backdrop. `youtube` announces its decoder phases and the item
  title this way; a title gets two lines, a status one.
- The box never grows past three lines: a longer message is cut with an ellipsis
  (`toast(text, { lines })` caps it per call).
- The tint is baked into the pixels, not an `rgba()` fill: the hardware driver
  pushes RGB only, so a translucent box would reach the panel as solid black.

One documented exception: on `maze`, `left`/`right` turn the camera 90° in place and `select`
generates a new maze (the walk is never paused, so the page has nothing to play/pause). Do not
"fix" it back to the table.

## Pages

A page is a directory under `pages/` (`page.js` + `config.yaml` + optional `assets/`).

- Export the result of `definePage(import.meta.url, { defaults, requires, setup, render })`;
  `render` is called once per frame and may be async.
- Use the drawing helpers from `#core/canvas.js` (never touch the canvas directly); the
  canvas is cleared before every frame, so draw the complete content on every call.
- Do not block the loop: `render` must not perform unbounded I/O.
- Everything a page needs lives in its own directory — page assets must **not** go into the
  shared `assets/` (which holds only the global fonts).
- Page-persistent values go through `store`, never `db.data` directly.
- `config.yaml` keys: `enabled`, `order`, `framerate`, `background`, `settings{}`. A page that
  sets `settings.panel: gif` hands its animation to the device instead of pushing frames (see
  the gotchas); everything else keeps per-frame pushes.
- Use the `#core/*`, `#pages/*`, `#config` subpath imports, never `../../src/...`.
- A page that needs HA declares `requires: 'homeassistant'` (the loader then skips it when no
  host is configured); a page that can work without HA must still handle the no-data states
  explicitly instead of rendering `NaN`.

## Backdrop

One page can be drawn behind all the others: the video of `youtube`, or the gif
registry of `gifs`. The selection is `db.data.backdrop` (a page name, or `null`
for the gif registry), changed by the global `backdrop` action — the select long
press on the panel.

- A page opts in with `backdrop: true` in its `config.yaml` **and** a
  `backdrop(context)` function; the loader ignores the flag (with a warning) on a
  page that has no such function, so a typo cannot put an empty frame under
  everything.
- **A backdrop provider must also paint its own content in `render()`**: the
  active page never receives its own `backdrop()` call, so a page that only
  paints in `backdrop()` is black while it is on screen. `gifs` draws the
  current gif and `youtube` its video frame in both paths.
- `backdrop()` draws a complete frame, not an overlay: it runs instead of the
  page's `render()` while another page is on screen.
- Only pages with `background: true` get a backdrop drawn under them; a page that
  covers the whole panel would paint it over in the same frame.
- The active page never draws itself as its own backdrop. `null` means **no**
  backdrop: nothing is drawn behind the pages (never an implicit gif), which is how
  a page ends up on plain black. `gifs` is only the seed value of a fresh state
  file, and turning a backdrop off sets `null`, not back to `gifs`.
- The selection is a single page name, so enabling one backdrop replaces the
  previous one. Everything a backdrop owns stops with it: a page that is no longer
  the backdrop stops being rendered, and the `youtube` page's decode is stopped by
  its idle watchdog within `idleTimeout`.
- A backdrop runs at the **current** page's framerate (one pushed frame per
  tick), and a throwing backdrop is logged once a minute, never crashing the
  loop.

## Optional Home Assistant

HA is an optional integration: the app must run, render and serve the preview with no HA
configured at all.

- The boundary is `src/homeassistant/`; nothing outside it may import the HA client library.
  It is inert when `homeassistant.host` is empty, and the token is validated only then.
- Three states are distinguished: not configured, configured-but-disconnected, entity
  missing — the last one names the entity (a typo must not look like "HA is off").
- `src/core/time.js` is the single wall-clock reader (clock page + display schedule); it must
  honour the configured `timezone`, not the container's `TZ`.

## Display

`src/display/index.js` is the only place that knows about hardware.

- Every frame is published on the preview bus (`/stream`); it is pushed to the Pixoo only when
  the device is online **and** all `display.active` conditions match (empty list = always).
- `display.schedule` is an optional second gate (`from`/`to` as `HH:MM`, wraps over midnight,
  `from` inclusive / `to` exclusive). Both gates are ANDed and may be omitted.
- With no HA configured the active conditions cannot be evaluated → treat the display as
  active and log one warning (a silently dark display is the worst outcome).
- `display.rotation` advances the page on a timer (same path as `next_page`); **any manual
  page change resets the timer**.
- Driver failures must never crash the render loop — mark the device offline and retry after
  `display.pixoo.reconnectDelay`.
- **The white balance is applied on every (re)connect, not only by its interval timer.**
  `src/display/white-balance.js` owns the one `Device/SetWhiteBalance` call; each driver builds its own
  instance from `display.pixoo.whiteBalance`. A power cycle resets the panel to the factory value and
  does **not** fail a push, so the timer alone leaves a freshly rebooted device on the factory setting
  for up to `interval` (6 h). The frame driver applies it right after `pixoo.initialize()` (a failed
  apply goes offline and reconnects, which applies it again), the gif driver after every accepted
  handover (the only sign of life it gets), and the timer keeps it fresh afterwards. `interval: 0`
  disables the timer only — never the reconnect apply.

## Server

`GET /` (virtual screen), `WS /stream` (raw RGBA frames, 64*64*4 bytes), `GET /api/status`,
`GET /api/pages`, `POST /api/action` (`{"action":"next_page"}` — inject a control action),
`GET /health`.

## Testing

`npm test` runs `node --test 'test/**/*.test.js'` — deterministic, no HA, no Pixoo, no
internet, well under a minute. Helpers: `mock-ha.js` (real HA WS protocol), `mock-pixoo.js`,
`frame-client.js`, `app.js` (boots the app on an ephemeral port; every test must clean up via
`t.after`).

## Conventions

- **English everywhere** — code, comments, log/error strings, README, tests.
- 2-space indentation, single quotes, semicolons, trailing commas. Prefer `const`/`let` and
  modern ESM over the legacy `var`/`.then()` style.
- Comments are sparse and explain *why*, not *what*.
- Rendering is whole pixels on a 64×64 grid; keep smoothing/antialiasing disabled.
- No new runtime dependency without a reason.

## Gotchas

- **`node --test` needs a glob, not a directory.** On Node 22 a positional directory argument
  is treated as a module path and dies with `Cannot find module …/test`; bare `node --test`
  would also load `test/helpers/*.js` as tests.
- **Never hand lowdb a shared default object.** `JSONFilePreset(file, data)` stores it by
  reference, so a module-level constant poisons every later `createState()` call. Build a
  fresh object per call (as `src/core/state.js` does) and keep the test that boots the app
  twice.
- **`store.set()` rewrites the whole state file** — call it on an action or a slow timer,
  never once per frame.
- **The render context's `store` and `log` are new objects on every frame** (`pageContext()`
  rebuilds them, and `state.store()` returns a fresh wrapper). A page that caches a
  process, decoder or timer keyed on either spawns one per frame — key such a cache on
  `settings`, which the loader builds exactly once per page.
- **The rotation order is part of the product**: `gifs` 0, `clock` 1, `weather` 2, `temps` 3,
  `maze` 4, `youtube` 5.
- **`maze` runs at 5 fps and that is its maximum** — a faster page only competes with the
  panel's own frame budget; do not raise it. Keep the walking speed under ~1 cell/s for the same
  reason: at 5 fps every extra cell per second is a visible jump.
- **The panel's real fps ceiling is not 5, but per-frame pushes are capped at ~7.** Full
  measurements, method and pitfalls: `docs/panel-framerate.md`. The short of it: one
  `Draw/SendHttpGif` POST costs ~40 ms of round trip plus ~120 ms for the 12 KB payload, and the
  device serialises requests (concurrency 2/4 is no faster, 8 is slower). The panel itself renders
  up to **~29 distinct frames per second**, cleanly up to 25–28.
- **`display.pixoo.mode: gif` is the way past that wall, and it works by not pushing frames at
  all.** The app publishes a GIF over its own `/panel/:name` route and the device fetches it
  (`ESP32 HTTP Client`), decodes it and plays it on its own clock. Per-frame GIF delays are
  honoured, so existing art plays at its authored rate. The cost: the device draws the frames, so
  **no overlay is possible** on that page, and the app must not push frames while an animation
  plays (it would fight it). Measurements and method: `docs/panel-framerate.md`.
- **GIF mode is per page, never global.** A page opts in with `settings.panel: gif`; every other
  page keeps per-frame pushes. The render loop switches the display back to `frames` on any page
  without that setting, otherwise the panel would keep playing the last animation underneath a
  page that is drawing new frames. The page still paints its canvas in gif mode — that feeds the
  browser preview and the toasts, and only the hardware push is suppressed.
- **The panel asset route must be LAN-reachable and unauthenticated.** The device fetches over
  plain HTTP and cannot send credentials, so the URL is built from `server.publicHost` or the
  host's first non-internal IPv4 — never `127.0.0.1`. The route serves only files registered at
  boot (page assets) or published by the encoder, keyed by a flattened name (a page-relative key
  like `backgrounds/x.gif` becomes `backgrounds-x.gif`), so a crafted name cannot escape.
- **`gif-to-panel.js` keeps the source timing by default (`--fps 0`).** Re-timing to the render
  loop's 5 fps was right when frames were pushed; with native playback it would just slow the art
  down. It clamps to 28 fps, because above that the device drops frames anyway.
- **The maze biomes are zones, not one per maze.** `assignZones()` in `themes.js` splits the grid
  into 2-3 contiguous biomes by corridor distance, and the renderer resolves the biome per cell (so
  a corridor can lead from a crypt into a crystal cavern). There are four biomes on purpose: more
  than that is not distinguishable at 64x64. **A room is one biome** (its cells are settled to the
  majority zone) and every room opening is one cell wide, so a biome change always happens in a
  one-cell corridor or doorway.
- **Rooms are carved, not built.** `generateMaze({ rooms })` opens the inner walls of a 3x3 (or
  4x3) rectangle and leaves its perimeter alone, so a room is entered through the openings the maze
  already carved. A room's wall gets a door, a banner and a torch, never a floor prop.
- **An encounter freezes the walk, but only with the view settled.** A monster within `ENGAGE` cells
  ahead and in line of sight stops `move()` and the turn handling — and only when no turn is in
  flight (`state.turn === null`), so a mob is never fought mid-rotation. `runFight()` then lands one
  hit every `HIT_INTERVAL`, draws the damage numbers through `drawText` (the only canvas-helper
  drawing on this page) and removes the monster after its death flash. Monsters float with their
  centre on the horizon (`eyeLevel`) and never step closer than `MIN_GAP`.
- **The walk is stepwise, not a glide, and every phase is a whole number of frames.** At 5 fps:
  8 frames per cell (`speed: 0.625`), 2 frames of pause after the arrival (`PAUSE_SECONDS: 0.4`),
  2 frames for a turn (`TURN_SECONDS: 0.4`). The pending turn is stored in `state.pending` and only
  starts once the pause is over, so a step never runs straight into a rotation. Do not use a
  duration that is not a multiple of the frame time — it makes the pause and the turn length
  jitter by a frame, which reads as stuttering.
- **A wall face is one cell wide and one cell tall (`WALL_HEIGHT = 1`), so one 32x32 tile covers it
  once.** Never squash, crop or re-tile the wall art to fit: two neighbouring cells show two tiles
  side by side, undistorted. Decorations (door, banner, wall torch) are drawn over the biome's own
  stone and alpha-composited into it, so their transparent texels show stone instead of black.
- **A neighbouring biome is veiled (`PORTAL_VEIL`).** Anything outside the camera's own zone is
  mixed 50% toward its fog colour, so walking into a new biome reads as passing a portal instead of
  seeing two stone types patched together.
- **Nothing stands on the floor.** Every decoration is a wall face: a door, a banner or a wall torch,
  registered in `state.faces` for both of its cells (the DDA reports the cell the ray stands in) and
  textured onto that face instead of the biome's stone. Wall torches also carry a light
  (`state.torches` -> `lights`), and the walker's own torch lights the near floor and walls
  (`handGlowAt`); the light is a warm hue shift, not added brightness, and every channel goes through
  the highlight roll-off in `writePixel`, which is what keeps a lit ceiling from clipping to white.
- **`maze` is the one page that writes its own frame.** `pages/maze/render.js` is a per-pixel
  raycaster (texture-mapped walls, floor casting, sprite billboards against a per-column z-buffer);
  `themes.js` is the biome table, `sprites.js` the wall decor and monster placement, and the walk/camera
  state stays in `page.js`. The renderer is a pure function of its arguments — keep it that way.
- **`youtube` needs two host binaries that are not npm dependencies.** `ffmpeg` and a
  current `yt-dlp` must exist on the host that runs the app (`pages/youtube/config.yaml`
  carries the install lines). yt-dlp breaks whenever YouTube changes the player, so the
  binary is a standalone `yt-dlp` in `/usr/local/bin` that can `-U` itself — never the
  Debian package, which lags by months. Without a playlist URL the page is inert and dark.
- **Only two downscale kernels are allowed, and neither rings.** `area` averages a box
  (alias-free but soft) and is the default and the configured `scaler` of `youtube`;
  `neighbor` samples one source pixel per LED (hard pixel edges, the pixel look).
  `buildFilter()` falls back to `area` for anything else. bicubic, spline, lanczos
  and sinc overshoot at edges, and on a 64px panel that overshoot is a visible halo —
  do not "improve" the sharpness by adding them.
- **The only sharpener is `cas`, applied after the downscale.** `sharpen` (0 = off,
  default 0.3) puts `cas=strength=…` between `scale` and `eq`. It is
  contrast-adaptive, so a hard step stays hard: on a grey/white edge the undershoot
  is one level, and on real content the 99th percentile deviates 7 levels from the
  unsharpened frame, while `unsharp=5:5:0.5` pushes that same edge 20 levels down and
  rings. 0.2–0.5 is the usable range — above that a 64px picture looks etched. Never
  sharpen before the downscale: that amplifies detail which is about to be averaged
  away, and it costs a full-resolution pass.
- **`youtube` re-reads the playlist on every video change.** The automatic advance, a
  knob step (`left`/`right`) and the step after a failed item all run
  `yt-dlp --flat-playlist` before the step, so a video added to the playlist is not
  skipped and a removed one is never played. The current item is re-found by id
  (`reindex`), never by the old index, because an insert or a removal shifts it; if the
  playing item itself was removed, its successor now sits in that slot. A failed read
  keeps the old list — the panel must never stop to refresh — and the stored list
  (`refreshHours`) is only a boot cache, not the source of truth.
- **A step is a request, not an abort.** `next()`/`previous()` kill the *player* so the
  knob is not delayed by the rest of the video; they must not kill an in-flight
  `yt-dlp` (the playlist read or a resolve) — that turns the step into `exit null`, a
  retry and an extra advance, and a burst of gestures bounces between the items. The
  loop honours the pending step at its checkpoints: at the top (after the playlist
  re-read) and right after a resolve, before the item starts. A step also clears
  `title`, or the next frame announces the video it just left.
- **A refused stream URL is retried on the same item, never skipped.** ffmpeg fails
  before the first frame (exit 8, `403 Forbidden`) when googlevideo hands out a stale
  URL; a fresh resolve usually works, so the item stays and the wait backs off
  (`retryDelay` × n, at most 60 s). Advancing instead would move a two-item playlist
  straight back to the video the user just stepped away from. Only a failed *resolve*
  or a stream that dies mid-video may skip an item. A step also drops the last frame,
  so the panel goes black while the next video loads instead of freezing the old one.
- **`youtube` decodes with one ffmpeg child per item and `-re` is mandatory.** Without
  `-re` ffmpeg drains the whole file in seconds and the panel jumps to the end; the ffmpeg
  output rate is pinned to the page `framerate` (5), so raising the framerate also raises
  the decode work. Decoding is paused by an idle watchdog when the page has not been
  rendered for `idleTimeout`, which is what keeps a page that is merely paged over from
  burning a vCPU — and the resume position (item + seconds) lives in the page store, so a
  restart continues where it stopped.
- **`weather` draws one bottom view: the four-day forecast.** The two strip charts
  (12 h rain nowcast, 12 h temperature curve) are switched off at the request of the
  household: their block in `pages/weather/page.js` sits between `/*` markers, the two
  entries are commented out of `VIEWS`/`VIEW_LABELS` and the branches are commented at
  the end of `render()`. `steppable` (VIEWS.length > 1) turns the strip's step and
  rotation off by itself, so a single view never rewrites the state file every
  interval. To bring the charts back, undo those four things — nothing else changed.
- **The big weather icon follows the sun, not the condition's phase.** The weather entity
  reports hourly, so at dusk "sunny" is still current and at dawn "clear-night" still says
  night. `isNight()` reads `sun.sun` (`below_horizon`/`above_horizon`, setting `sun_entity`)
  and `conditionAsset()` swaps the icon: `sunny` → `clear-night.png` at night,
  `clear-night` → `sunny.png` by day, `partlycloudy` → the night variant
  `assets/partlycloudy-night.png` (cloud with a moon instead of the sun). Conditions without
  a sun (cloud, rain, snow, fog) have no night variant. The forecast strip below keeps the
  integration's day conditions — those are whole days, not a moment.
- **GIF frames are deltas, not pictures.** `loadGifFrames()` decodes into one persistent
  buffer and applies the previous frame's disposal (2 clears that frame's rectangle, 3
  restores the snapshot taken before it); an encoder that stores only changed rectangles
  is legal, and a fresh buffer per frame turns such a GIF into a picture with holes in it.
  Our own backgrounds are written as full frames regardless
  (`scripts/gif-to-panel.js` passes `-gifflags -offsetting-transdiff`), so a background
  always paints the whole panel.
- **The maze art is CC0 and credits live next to it.** `pages/maze/assets/` holds the wall, floor,
  sprite and prop tiles from the Dungeon Crawl 32x32 set; `pages/maze/assets/CREDITS.md` is the
  courtesy notice and `walls/hedge.png` is generated in-repo from `floors/grass.png`. Do not add
  art from a differently licensed source without updating that file.

## Development and deployment

- Development happens in **LXC 108** (`~/projects/pixoo64-streamer`).
- Development must **never drive the real LED panel**: use `PIXOO_PREVIEW_PORT=5010` (or an
  ephemeral port in tests) and point `display.pixoo.host` at a mock or leave it empty. Never
  bind port 5000 on the deployment host.
- The live service is the pm2 process `pixoo64-streamer` on **the deployment host**
  (`root@your-host`), port 5000, from `/root/pixoo64-streamer`. Start it as
  `pm2 start npm --name pixoo64-streamer -- start` (from that directory), **never** as
  `pm2 start src/index.js`: pm2 does not pass `--node-args` to the child (so `.env` would not
  load and the app exits with `Invalid configuration: - PIXOO_HA_TOKEN is required`), and
  `src/index.js` only calls `main()` as node's direct entry point, which pm2's fork mode does
  not provide (pm2 then reports `online` while nothing listens and the logs stay empty).
- Deploy: `bash scripts/deploy.sh` inside `/root/pixoo64-streamer` — fast-forward pull,
  `npm ci` only when the lockfile changed, pm2 restart, then verifies `GET /`, the `/stream`
  handshake and the error log. Code reaches the panel only this way.
- `pixoo64-streamer-legacy` stays installed but **stopped** as the rollback
  (`pm2 stop pixoo64-streamer && pm2 start pixoo64-streamer-legacy`). Both want port 5000 and
  must never run together; after any restart or stop, exactly one process may listen on 5000
  (`ss -ltn | grep -c ':5000'`). `display.pixoo.online` in `GET /api/status` proves the panel
  is really driven — `pm2 list` saying `online` proves nothing.
