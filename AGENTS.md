# AGENTS.md

Guidance for agents working in this repository.

## Project overview

`pixoo64-streamer` is a single-process Node.js (ESM) application that renders a
64x64 canvas and streams the pixels to a physical **Divoom Pixoo64** LED display
over the local network. The same frames are mirrored to a browser via a
WebSocket so the display can be previewed on a "virtual screen".

Data shown on the display comes from a **Home Assistant** instance (time, date,
weather, room temperatures, etc.). User input arrives through a Home Assistant
rotary knob entity and is translated into `left` / `right` / `select` / `switch`
actions that change pages, GIFs and watch faces.

There is no build step, no test suite, no linter and no CI. It is a hobby
project intended to run on a always-on machine at home.

## Tech stack

- **Runtime:** Node.js (developed against v24), ES modules (`"type": "module"`).
- **HTTP / WS server:** Fastify + `@fastify/websocket` + `@fastify/static`.
- **Rendering:** `canvas` (node-canvas) drawing into a 64x64 offscreen canvas.
- **GIF decoding:** `omggif` (`GifReader`).
- **Display hardware:** `pixoo-api` (`PixooAPI`).
- **Home Assistant:** `home-assistant-js-websocket`.
- **Persistence:** `lowdb` (`JSONFilePreset`) writing to `db.json`.
- **Other:** `ws`, `glob`.

### Dependencies

Dependencies are declared in `package.json`; run `npm install`. `canvas` needs
its native install script approved (see Gotchas), and `sharp` is pinned to a
patched version via `overrides`.

## Configuration

All configuration lives in `config.js`, which reads environment variables and
applies defaults. Every variable is namespaced with `PIXOO_` to avoid clashing
with other processes. `PIXOO_HA_IP`, `PIXOO_HA_TOKEN` and
`PIXOO_IP` are required and have no default; the app exits with a clear error
if any is missing. Everything else is optional.

Copy the example file and fill it in:

```bash
cp .env.example .env
```

`.env.example` documents every variable, grouped as:

- **Home Assistant:** `PIXOO_HA_IP` (required), `PIXOO_HA_TOKEN` (required),
  `PIXOO_HA_PROTOCOL`, `PIXOO_HA_PORT`.
- **Pixoo:** `PIXOO_IP` (required), `PIXOO_TIMEOUT`, `PIXOO_RECONNECT_DELAY`,
  `PIXOO_WHITE_BALANCE`, `PIXOO_WHITE_BALANCE_INTERVAL`.
- **Server:** `PIXOO_PREVIEW_PORT`, `PIXOO_PREVIEW_HOST`, `PIXOO_PREVIEW_DELAY`.

`.env` is gitignored; never commit real values.

Environment variables are only for global/app-wide settings. **Page-specific
values (Home Assistant entity IDs, framerate, layout constants) live at the top
of each file in `pages/`**, and **input handling lives in `controls.js`** — edit
those files directly instead of adding new env vars. For example the input
debounce is a constant in `controls.js`, and the GIF autoplay duration is
exported by `pages/gifs.js`.

## Commands

```bash
# Install dependencies
npm install

# Run via npm (loads .env when present)
npm start

# Or run directly with a local .env file
node --env-file=.env pixoo64.js

# Run with variables already exported in the shell
node pixoo64.js

# Run under pm2 using the included process.json
pm2 start pixoo64.js
```

`--env-file` is native to Node (developed against v24). pm2 does not read `.env`
automatically; export the variables in the environment or add them to the pm2
ecosystem config.

There is nothing else: no `npm test`, `npm run build` or `npm run lint`.
Verification means starting the process and checking the console / browser
preview at `http://localhost:5000/`.

## Repository layout

```
pixoo64.js          Bootstrap: discovers pages, runs the render loop, serves the preview.
config.js           Global config (hosts, ports, timeouts, timing) from env vars.
state.js            lowdb instance (db.json) + live Home Assistant state.
renderer.js         Canvas, Pixoo connection, asset loader, drawing helpers.
homeassistant.js    Home Assistant WebSocket connection.
controls.js         Your HA input mapping (edit this for your setup).
pages/              One module per page; dynamically loaded. See "Pages".
pages/_template.js  Copy-paste starting point for a new page (ignored by loader).
public/index.html   Virtual screen: connects to /stream and paints frames.
process.json        pm2 config (watch list is stale, see Gotchas).
assets/             PNG/GIF sprites, fonts and GIF backgrounds.
assets/fonts/       TTF bitmap fonts registered at startup.
assets/gifs/        Looping background GIFs shown behind most pages.
.history/           Editor local-history snapshots. Do not edit or commit.
.env.example        Template for the required environment variables.
.env                Local config/secrets (gitignored, do not commit).
.gitignore          Ignores .env, db.json and node_modules.
db.json             Runtime state, created on first run. Not in the repo.
```

## How it works

1. **Asset loading** – `renderer.js` loads `assets/*.{png,gif,jpg}` into
   `assets` (PNG/GIF images, GIFs become frame arrays) and
   `assets/gifs/*.{png,gif,jpg}` into `gifs` (looping backgrounds).
2. **Page discovery** – `pixoo64.js` dynamically imports every `pages/*.js`
   module, ordered by `order` (default 0) then filename.
3. **Home Assistant** – `homeassistant.js` subscribes to all entities into
   `state.entities`; `controls.js` maps input actions to `state.lastAction`
   (and page changes).
4. **Render loop** – `loop()` runs continuously. It picks the current page from
   the discovered pages using `db.data.pager`, draws the background GIF, calls
   the page's `render(frame, action)`, then `display()`.
5. **Output** – `renderer.display()` emits the `ImageData` on `streamBus`
   (WebSocket mirror) and, if the Pixoo is online and active, pushes every pixel
   via `pixoo.drawPixel()` + `pixoo.push()`.
6. **Server** – Fastify exposes `/stream` (WebSocket) and serves `public/`.

### Pages

Each page is a module in `pages/` and is discovered automatically at startup —
**adding a page means dropping a new `.js` file into `pages/`**, nothing else.
A page exports:

```js
export const framerate = 5;          // frames per second
export const order = 0;              // optional; lower runs earlier (ties: filename)
export const background = true;      // optional; false skips the looping GIF
export function render(frame, action) { /* draw onto the shared context */ }
```

A copy-paste starting point lives in `pages/_template.js`. Files whose name
starts with `_` are ignored by the loader, so the template is never rendered.
The `gifs` page additionally exports `gifDuration`, the background-GIF autoplay
interval in milliseconds.

Entity IDs and other page-specific constants are declared at the top of the
page file in an editable block, e.g. `const ENTITY_TIME = 'sensor.time';`. Pages
import what they need from `../renderer.js` (drawing + assets) and `../state.js`
(`db`, `state.entities`). Keep per-page state in module-level `let` variables —
`this` inside `render` is the frozen module namespace.

Included pages:

- `gifs` – cycles background GIFs, supports autoplay toggle.
- `clock` – three watch faces (date/time, big digits, analog clock).
- `weather` – current weather, indoor/outdoor temps, humidity and forecast.
- `temps` – average temperature/humidity per floor (DG / EG / KG).

### Drawing helpers

- `drawBox({ x, y, width, height, fillStyle, lineWidth, strokeStyle, shadow })`
- `drawText({ mode, text, x, y, align, size, font, color })` – supports
  `mode: 'measure'`.
- `renderText({ text, size, x, y, color, align, linebreak, background, shadow, outline, font })`
  – word-wrapping text renderer, returns combined metrics.
- `drawAsset(asset, x, y, frame, alpha)` – draws a loaded asset or frame.
- `pager(input, max)` – positive modulo helper used for animation timing.

Fonts are registered from `assets/fonts/` and selected by pixel size through
the `fonts` map (`6`, `8`, `10`, `16`, `20`). Rendering is intentionally
pixelated: smoothing and antialiasing are disabled.

## Deployment

Development happens in LXC 108 (`~/projects/pixoo64-streamer`). A clone of this
repository also sits on **the deployment host** (`root@your-host`) at
`/root/pixoo64-streamer`, on `main`, authenticating through the SSH alias
`github-pixoo64-streamer` (`/root/.ssh/github_deploy_pixoo64_streamer`, read-only
deploy key) — GitHub allows a deploy key in only one repository, so each repo
gets its own.

```bash
bash scripts/deploy.sh                                          # on the deployment host
ssh lxc103 'bash /root/pixoo64-streamer/scripts/deploy.sh'      # from LXC 108
```

The project is **not finished and not registered in pm2**, so the deploy script
only pulls and refreshes dependencies until a pm2 process named
`pixoo64-streamer` exists; from then on it restarts and verifies it like the
other services. Mind the `engines` requirement (Node >= 22.9): the deployment host still runs
Node 20, so the modular version cannot start there until Node is upgraded.

`/root/pixoo64-streamer/.env` (mode 600) is gitignored and must survive a deploy.
The legacy version lives in the `pixoo64-streamer-legacy` repository and
currently occupies port 5000 on the same host.

## Conventions

- Keep pages self-contained. Page-specific values belong at the top of the page
  file, not in `config.js` or `controls.js`.
- Home Assistant input handling belongs in `controls.js` only. That is the file
  users are expected to rewrite for their own setup.
- Match the existing style: `var` is used heavily in the render code, 2-space
  indentation, single quotes, trailing commas. Do not reformat unrelated code.
- Rendering coordinates are hard-coded to the 64x64 grid. When placing
  elements, keep positions and sizes on whole pixels.
- New visual assets go in `assets/` (sprites, condition icons) or
  `assets/gifs/` (backgrounds) and are referenced by filename, e.g.
  `assets['sunny.png']`. Weather condition assets are named after the Home
  Assistant condition (`rainy.png`, `snowy-rainy.png`, `...-mini.png`).
- Global tunables live in `config.js` and are env-driven. Prefer adding them
  there only if they apply to the whole app, not to a single page.
- Comments are sparse. Add a short comment only where the logic is non-obvious.

## Gotchas

- **Secrets live in `.env`, not in code.** Hosts and the Home Assistant token
  are read via `requireEnv()` in `config.js`. Keep it that way: do
  not hard-code new hosts, tokens or passwords. Never print or copy the token,
  and never commit `.env`. The token was previously hard-coded in the file and
  should be considered compromised — rotate it in Home Assistant if that has
  not been done already.
- **`process.json` is stale.** It watches `server` and `client` directories
  that do not exist. Update it if pm2 watching matters.
- **`db.json` is runtime state**, not source. Don't commit it; don't assume it
  exists. Keys are backfilled from `defaultData` at startup.
- **`.history/` is editor local history.** Leave it alone.
- **`glob` needs forward-slash patterns on Windows.** Backslash paths silently
  match nothing in glob v13, so page discovery and asset loading use patterns
  like `glob('pages/*.js', { cwd: __dirname })`. Keep that style.
- **Pages must not use `this`.** `render` is called on the ES module namespace,
  which is frozen; keep per-page state in module-level `let` variables.
- **Native install scripts need approval.** This npm blocks install scripts by
  default. `canvas` is approved through the `allowScripts` field in
  `package.json`; if a fresh install fails to load `canvas`, run
  `npm install-scripts approve canvas` then `npm rebuild canvas`.
- **`sharp` is overridden for security.** `pixoo-api` pins a vulnerable `sharp`;
  `package.json` `overrides` force `sharp@^0.35.4` and `superagent@^10`. Keep
  the overrides when bumping dependencies and smoke-test `pixoo-api` after.
- **Hardware may be absent.** Development usually happens without a reachable
  Pixoo; the browser preview at `http://localhost:5000/` is the way to verify
  rendering. The Pixoo connection retries in the background, so a missing
  device should not crash the app.
- **The render loop drives timing itself** (`nextDelay`), and `loop()`
  recursively re-schedules. Be careful not to introduce blocking work.
