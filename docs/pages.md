# Writing a page

A **page** is one directory under `pages/`, containing a `page.js` with the
rendering logic, an optional `config.yaml` with settings, and an optional
`assets/` directory. The loader discovers pages at startup; there is no
registration step and no build step.

Directories whose name starts with `_` are ignored by the loader, which is why
`pages/_template/` is never rendered. That directory is a copy-paste starting
point:

```bash
cp -r pages/_template pages/my-page
```

Pages are ordered by `order` (lower runs earlier, ties broken by directory
name), and the app renders one page at a time, advancing only when an action
says so.

## Directory layout

```
pages/<name>/
  page.js        Required. Exports the result of definePage().
  config.yaml    Optional. enabled, order, framerate, background, settings{}.
  assets/        Optional. Images and GIFs, loaded recursively.
```

## The `definePage` contract

`page.js` default-exports `definePage(import.meta.url, definition)`:

```js
import { definePage } from '#pages/page-kit.js';

export default definePage(import.meta.url, {
  // Defaults for the `settings` block of config.yaml. Optional, {} by default.
  defaults: {
    time_entity: 'sensor.time',
  },

  // Optional. Runs once at startup.
  async setup({ settings, assets, store, log, registerBackground, background, resolution }) {},

  // Required. Runs once per frame of the rotation.
  render({ frame, action, entities, settings, assets, store, pager, resolution, framerate, background, log }) {},

  // Optional, only with `backdrop: true` in config.yaml: draws the frame that
  // every other page is composited over.
  backdrop({ frame, settings, assets, store, resolution, framerate, background, log }) {},
});
```

`definePage` returns a frozen object with `{ metaUrl, defaults, setup, render, backdrop }`.
The first argument (`import.meta.url`) tells the loader which directory the page
lives in. Pages must never use `this`: the returned object is frozen and the
module namespace is shared. A page that throws while loading is logged with its
directory name and skipped, never crashing the process.

### `setup(context)`

Optional. Called once at startup, before the render loop starts. It is the place
to load extra data and to **register backgrounds**. It receives:

- `settings` — the merged settings (see below).
- `assets` — the asset map (see below).
- `store` — the page-scoped persistent store.
- `log` — a leveled logger prefixed with the page name.
- `registerBackground(name, frames)` — add a background GIF to the global
  registry (see Backgrounds).
- `background` — the background registry itself, for the other registry methods
  during setup.
- `resolution` — `{ x: 64, y: 64 }`.

### `render(context)`

Required. Called once per frame of the rotation, with a fresh context. Its
fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `frame` | `number` | Monotonically increasing frame counter. |
| `action` | `string` | The action for this frame, or `''`. Consumed exactly once. |
| `entities` | `object` | Home Assistant entities keyed by `entity_id`; `.state` and `.attributes` on each. |
| `settings` | `object` | Page config `settings` merged over `defaults`. |
| `assets` | `object` | Map of forward-slash relative paths to images or GIF frame arrays. |
| `store` | `object` | Persistent, page-scoped store: `store.get(key, fallback)` and `await store.set(key, value)`. |
| `pager` | `function` | Positive modulo helper: `pager(n, m)` returns `n mod m` in `[0, m)`. |
| `resolution` | `{ x, y }` | Always `{ x: 64, y: 64 }`. |
| `framerate` | `number` | The page's frames per second (from `config.yaml`). |
| `background` | `object` | The background registry (see Backgrounds). |
| `log` | `object` | A leveled logger prefixed with the page name. |

`action` is `'next_page'` / `'prev_page'` only for the global actions, which are
handled before the page runs and therefore never reach it. Every other action —
for example `select`, `left`, `right`, `switch`, or any custom string — is
delivered here for exactly one frame and then cleared. A page that is not the
active page is not rendered at all.

`render` may be `async`; a rejected promise is logged and does not kill the loop.

### `backdrop(context)`

Optional, and only honoured together with `backdrop: true` in `config.yaml` — the
loader drops the flag with a warning when the function is missing, so a typo can
never put an empty frame under every page.

While the page is the selected backdrop, the app calls `backdrop()` instead of
`render()` for every frame another page is on screen. Draw a **complete** frame
(it is not an overlay): the `gifs` page paints the current GIF and `youtube` the
newest video frame. The context carries no `action` and no `entities`
consumption — actions belong to the page the user is looking at. The frame still
runs at the current page's framerate and must not block.

A backdrop provider must **also paint its own content in `render()`**: the active
page never receives its own `backdrop()` call, so a page that only draws in
`backdrop()` is black while it is on screen. `render()` paints regardless of the
current backdrop selection (gifs, another page, or none).

Selecting and clearing the backdrop is the global `backdrop` action (select long
press); `db.data.backdrop` holds the page name, or `null` for **no** backdrop —
then nothing is drawn behind the pages and each one shows only what it paints.
Enabling a backdrop replaces the previous one, so a page that loses the role
stops being rendered at all.

### Drawing helpers

Pages never touch the canvas directly. They import the drawing helpers from
`#core/canvas.js`:

- `resolution` — `{ x: 64, y: 64 }`.
- `clear()` — reset the canvas to full transparency.
- `drawAsset(asset, x, y, frame?, alpha?)` — draw an image or one frame of a GIF
  frame array. `frame` selects the frame (positive modulo); `alpha` defaults to
  `1`.
- `drawBox({ x, y, width, height, fillStyle, lineWidth?, strokeStyle?, shadow? })`.
- `renderText({ text, size?, x?, y?, color?, align?, linebreak?, background?, shadow?, outline?, font? })`
  — word-wrapped text. `size` selects one of the globally registered fonts.
- `drawText(...)` — the single-line primitive underneath `renderText`.
- `pager` — re-exported here as well, so one import supplies everything.
- `noDataReason(...)` / `drawNoData(...)` — the shared no-data guard, see below.

### Feedback: toasts

An interaction that the page does not already show answers with a **toast** —
white size-6 text in a tinted black box along the bottom edge of the panel,
drawn by the app after the page render and removed after 3 s:

```js
import { toast } from '#core/toast.js';

// inside render(), for the gesture that just arrived
if (action === 'select') toast(playing ? 'Play' : 'Pause');

// a long line (a video title) may be capped to two lines
toast(title, { lines: 2 });
```

The box keeps a 2 px gap to the left, right and bottom edge, spans the whole
width and grows upward when the message wraps — but never past three lines: the
rest is cut with an ellipsis, because the panel is only 64 px tall. It is text
only: no icon assets and no colour, because a glyph reads better than a sprite.
Post one toast per gesture that has no visible result of its own; a change the
page draws (a new item, a redrawn chart) needs none. The app's global `backdrop`
action uses the same path (`BG on` / `BG off` / `No BG`), and `youtube` reports
its decoder phases and item titles that way.

### No-data messages

A page must never render garbage when its data is not there: `Math.round` of a
missing state is `NaN`, `new Date(undefined)` is `Invalid Date`, and
`assets[undefined + '.png']` is a silent miss. The rule is: **guard before
reading anything**. Call `noDataReason` as the first statement of `render()`,
before any entity read, `new Date(...)`, `assets[...]` lookup or `Math.round`,
and return immediately after drawing the message:

```js
import { definePage, noDataReason, drawNoData } from '#pages/page-kit.js';

export default definePage(import.meta.url, {
  requires: 'homeassistant',
  defaults: { temp_entity: 'sensor.temp' },
  render({ entities, settings, homeassistant }) {
    const reason = noDataReason({
      homeassistant,                       // { configured, connected }
      entities,
      required: [settings.temp_entity],    // entities the page cannot work without
    });
    if (reason) {
      drawNoData(reason);
      return;                              // draw nothing else this frame
    }
    // ... the page has every value it needs
  },
});
```

`noDataReason({ homeassistant, entities, required })` returns `null` when the
page has everything, otherwise one of:

- `{ kind: 'unconfigured' }` — no Home Assistant is configured.
- `{ kind: 'offline' }` — HA is configured but not connected **and** no required
  entity has a value yet.
- `{ kind: 'missing-entity', entity: 'sensor.xyz' }` — the first required entity
  without a usable value (missing, `unknown` or `unavailable`).

The checks run in that order. A dropped connection does **not** blank the
display while the last values are still good: if any required entity still has a
value, `noDataReason` returns `null` and the page renders normally. The
`missing-entity` reason names the entity, so a typo'd id in `config.yaml` is
easy to spot and does not look like "Home Assistant is off".

`drawNoData(reason)` draws the centred, wrapped message for a reason and uses no
assets; a long entity id is drawn at a smaller size rather than overflowing the
64x64 grid. Only pages that read Home Assistant data need this; a page that can
work without HA still has to handle the no-data states rather than render `NaN`.
The three states are deliberately distinct: not configured, configured but
offline, and entity missing.

Rendering coordinates are whole pixels on the 64x64 grid; smoothing and
antialiasing are disabled globally so the LED pixels stay crisp.

All shared fonts live in `assets/fonts/` and are registered by `core/canvas.js`.
Page-specific assets must **not** go into the shared `assets/` folder.

## `config.yaml` keys

```yaml
enabled: true      # default true; false skips the page entirely
order: 0           # default 0; lower runs earlier, ties broken by directory name
framerate: 5       # default 5; frames per second for this page
background: true   # default true; draw the selected background behind this page
settings:          # free-form; merged over the page's `defaults`
  time_entity: sensor.time
```

- `enabled` — a disabled page is logged and skipped, as if the directory did not
  exist.
- `order` — the loader sorts pages by `order`, then by directory name.
- `framerate` — the render loop waits `1000 / framerate` ms between frames of
  this page.
- `background` — see Backgrounds.
- `settings` — merged over `defaults` from `page.js`:
  `{ ...definition.defaults, ...pageConfig.settings }`. Keys present in
  `config.yaml` win; the rest fall back to `defaults`. Both are plain objects,
  so the merge is shallow.

### Keep your own entity ids out of the repository

`config.yaml` is tracked, so anything in it ends up in every clone. A page that
points at *your* Home Assistant entities therefore reads them from
`config.local.yaml` in the same directory: it is gitignored, overrides
`config.yaml` key by key, and merges `settings` one level deep so a single entry
is enough.

```yaml
# pages/weather/config.local.yaml — gitignored, never committed
settings:
  weather_entity: weather.my_station
  forecast_entity: sensor.my_station_forecast
```

The page then runs with the repository's placeholders until the local file
overrides them, and the same file is what a deployed instance keeps on its host.

### `settings.panel: gif` — let the device play the animation

By default the app pushes one frame per render tick, which the device caps at ~7 fps.
A page that shows a **finished animation** can instead hand the file over and let the
panel decode and play it: set `settings.panel: gif` and call `panelGif(key)` from
`render` (see `pages/gifs/page.js`). The panel then plays at its authored frame rate,
measured 25–28 fps (details and method in `docs/panel-framerate.md`).

- The animation must be an asset of that page; `panelGif('backgrounds/x.gif')` names
  it relative to the page's `assets/` directory.
- **Nothing can be drawn on top.** The device owns the picture, so a page in this mode
  cannot overlay text or a toast onto the panel. Draw into the canvas anyway — it
  feeds the browser preview — but expect only one of them on the hardware.
- The mode is per page: the render loop returns the display to frame pushes on any
  page without `settings.panel`. A page in gif mode still runs its `render` and its
  timers; it just does not need to paint the animation.
- The route the device fetches from is unauthenticated and must be LAN-reachable
  (`server.publicHost`), because the panel cannot send credentials or resolve
  `localhost`.

A page with no `config.yaml` uses empty settings merged over its `defaults`.

## Backdrop providers

A page may declare `backdrop: true` to be the frame drawn behind the others.
Today `gifs` (the gif registry, also the default) and `youtube` (the live video)
do this. Nothing else is needed: no registration, no coordinator — the app asks
`db.data.backdrop` which page, and that page draws.

## Assets

`assets/` is scanned recursively at load time. Every `png`, `jpg`, `jpeg` and
`gif` becomes an entry in the `assets` map:

- The key is the **forward-slash** relative path from the page directory, for
  example `'number-3.png'`, `'sub/logo.png'` or `'backgrounds/winter1.gif'`.
  Keys always use `/`, even on Windows.
- A **GIF** value is an **array of decoded frames**, each
  `{ imageData, delay }`, where `delay` is in milliseconds. PNG/JPG values are
  node-canvas `Image` objects.
- Draw an image with `drawAsset(assets['foo.png'], x, y)`. Draw a GIF frame with
  `drawAsset(assets['anim.gif'], x, y, frame)` — the helper applies positive
  modulo over the frame array, so passing the global `frame` counter plays it.

Example:

```js
const sprite = assets['sprites/hero.png'];        // Image
const frames = assets['backgrounds/winter1.gif']; // [{ imageData, delay }, ...]
drawAsset(sprite, 0, 0);
drawAsset(frames, 0, 0, frame);
```

An absent directory yields an empty map; a key that is not present is
`undefined`, and `drawAsset` safely does nothing with it.

## The page-scoped `store`

Persistent values go through `store`, never into the database directly. The store
is backed by `db.json` under `db.data.pages[<page-name>]` and is scoped to the
page's directory name, so two pages cannot collide:

```js
const count = store.get('counter', 0);  // returns the fallback if unset
await store.set('counter', count + 1);  // persists to db.json
```

`store.get(key, fallback)` is synchronous and returns `fallback` when the key was
never set. `store.set(key, value)` is async and writes the database. The store
survives restarts.

## Backgrounds

The background registry holds the selectable background GIFs. It is owned by the
core (`core/background.js`) but **populated by a page, never by the core**. In
this repository the `gifs` page is the only page that registers backgrounds: its
`setup` registers every `.gif` under `pages/gifs/assets/backgrounds/`, in sorted
order. A background is **64x64 at the panel's frame rate**, because the page
steps one frame per rendered frame; `scripts/gif-to-panel.js <file.gif> [name]`
does the conversion (5 fps, one palette for the whole clip, no dithering, and
`neighbor` when the source is a whole multiple of 64 — every 5th pixel, the grid
the art was drawn on — otherwise the box average) and writes into that directory.

Who does what:

- **Registers** — a page's `setup`, via
  `registerBackground(name, frames)`. `name` is the display name and `frames` is
  the decoded GIF frame array (or a single image). Re-registering a name replaces
  it.
- **Draws** — the render loop. Before calling a page's `render`, the loop draws
  the currently selected background first, but only when the page has
  `background: true` **and** at least one background has been registered. If no
  page registers a background, nothing is drawn.
- **Owns selection/autoplay** — the gifs page, through the registry: `select(delta)`,
  `advance()`, `toggleAutoplay()`, `setAutoplay(value)`, `autoplay()`, `current()`,
  `name()`, `list()` and `count()`. Selection and the autoplay flag live in
  `db.data.background` and `db.data.autoplay`.
- **Autoplay** — when autoplay is on, the loop advances the background every
  `gifDuration` ms. That duration is a setting of the gifs page (`gifDuration`,
  default 60000 ms); a page other than `gifs` cannot change it.

`background: true` therefore means: "draw the currently selected registered
background behind my page." A page that wants a full-bleed opaque look can set
`background: false`, or paint a box over the full canvas itself.

## Worked example: the "hello" page

A minimal page that shows an entity value, counts `select` actions and registers
a background GIF.

```
pages/hello/
  page.js
  config.yaml
  assets/
    banner.gif
```

`pages/hello/config.yaml`:

```yaml
enabled: true
order: 10
framerate: 5
background: true
settings:
  message_entity: sensor.hello_world
```

`pages/hello/page.js`:

```js
import { definePage } from '#pages/page-kit.js';
import {
  resolution,
  context,
  drawBox,
  drawAsset,
  renderText,
} from '#core/canvas.js';

export default definePage(import.meta.url, {
  // Overridden by the `settings` block of config.yaml.
  defaults: {
    message_entity: 'sensor.hello_world',
    color: '#00ff88',
  },

  // Register the page's GIF as a selectable background once, at startup.
  async setup({ assets, registerBackground, log }) {
    const banner = assets['banner.gif'];
    if (banner) {
      registerBackground('hello/banner', banner);
    }
    log.debug('hello page ready');
  },

  async render({ frame, action, entities, settings, assets, store, pager }) {
    // `select` cycles the colour. The action is delivered for exactly one frame.
    if (action === 'select') {
      const next = (store.get('colorIndex', 0) + 1) % 3;
      await store.set('colorIndex', next);
    }
    const colors = ['#00ff88', '#ffffff', '#ff5f5f'];
    const color = colors[store.get('colorIndex', 0) % colors.length];

    // Dim panel over the background.
    drawBox({
      x: 0,
      y: 0,
      width: resolution.x,
      height: resolution.y,
      fillStyle: 'rgba(0,0,0,0.6)',
    });

    const value = entities[settings.message_entity]?.state ?? '-';
    renderText({
      text: String(value),
      x: resolution.x / 2,
      y: 24,
      align: 'center',
      size: 10,
      color,
      shadow: 'rgba(0,0,0,0.5)',
    });

    // Show a small counter for 1 second out of every 5 (5 fps * 5s = 25 frames).
    if (pager(Math.floor(frame / 5), 5) === 0) {
      renderText({
        text: '#' + store.get('colorIndex', 0),
        x: 2,
        y: resolution.y - 2,
        size: 6,
      });
    }
  },
});
```

Note that the gifs page also draws a background behind this page; registering a
second background on the hello page simply adds it to the rotation. If two pages
register backgrounds, whichever page runs `setup` later only affects the order,
not whether they appear.

## The clock page: time sources

The clock page reads wall-clock time through `src/core/time.js`, the single place
that knows how to evaluate time. Its settings:

```yaml
# pages/clock/config.yaml
settings:
  time_source: system          # system | homeassistant
  timezone: Europe/Berlin      # used by time_source: system
  time_entity: sensor.time     # used by time_source: homeassistant
  date_entity: sensor.date
```

- `time_source` — `system` (default) reads the host clock through `Intl` and
  honours `timezone`, so a container running on UTC still shows local time. It
  supplies real seconds, which is what makes the analogue watch face tick.
  `homeassistant` reads `time_entity` and `date_entity` instead.
- `timezone` — an IANA zone name. Empty (the default) means the process zone
  (`Intl.DateTimeFormat().resolvedOptions().timeZone`). An unknown zone is not an
  error: `readTime` returns `null`.
- `time_entity`, `date_entity` — HA entities used only by `time_source:
  homeassistant`. An HA `sensor.time` is `HH:MM`, so seconds are `0` and the
  analogue second hand stays put.
- **Seconds difference:** only the `system` source has second resolution.

The page ships with `time_source: system` and therefore does **not** declare
`requires: 'homeassistant'`: it renders without HA. Setting `time_source:
homeassistant` makes the clock depend on HA; while the entities are missing or
`unknown`/`unavailable`, `readTime` returns `null` and the page draws nothing
for that frame.
