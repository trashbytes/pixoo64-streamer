# pixoo64-streamer

`pixoo64-streamer` renders a 64x64 canvas on the server, streams the pixels to a
physical **Divoom Pixoo64** LED display over your local network, and mirrors the
same frames to a browser preview over a WebSocket. Everything it shows comes from
**Home Assistant**: time, date, weather, room temperatures, and so on. User input
also comes from Home Assistant — a rotary knob, a brightness slider, or any
entity state or event-bus event — and is mapped to actions by a small declarative
rule list in `config.yaml`. It runs fine with no display attached, in
preview-only mode, so you can develop pages without hardware.

![The weather page on the virtual screen](docs/screenshot.png)

Every frame is served to the browser preview exactly as the panel receives it;
the screenshot is one of those frames, scaled up eight times without smoothing.

## Features

- **Pages as self-contained directories.** A page is a folder with `page.js`,
  an optional `config.yaml` and its own assets. The loader finds them; there is
  no registration step and no build step.
- **Declarative Home Assistant control.** Map entity **state changes** and
  Home Assistant **event-bus events** to actions in `config.yaml` — pages never
  read the input device themselves. See `docs/control.md`.
- **Configurable display gating.** Push to the Pixoo only while arbitrary entity
  conditions match; otherwise keep rendering the preview without driving the
  hardware.
- **Automatic page rotation (optional).** Let the pages change on their own every
  N seconds, with per-page durations, so the display is useful without any input
  device.
- **Browser preview.** Every frame is also served to `http://localhost:5000/`
  over a WebSocket, byte-for-byte identical to what the LEDs receive.
- **Works with no hardware attached.** Leave the Pixoo host empty and the app
  runs preview-only.

## Requirements

- **Node.js >= 22.9** (ES modules, `--env-file-if-exists`).
- A **Divoom Pixoo64** reachable on your local network (optional; without it the
  app runs preview-only).
- A **Home Assistant** instance and a **long-lived access token** (optional;
  with neither configured the app still runs preview-only and serves the pages
  that do not need Home Assistant).
- On a bare Linux box, the `canvas` package needs its usual native build
  dependencies (a C/C++ toolchain plus `pkg-config`, `cairo`, `pango`, `jpeg`,
  `giflib` and `librsvg` development headers). On Debian/Ubuntu that is
  typically `build-essential pkg-config libcairo2-dev libpango1.0-dev
  libjpeg-dev libgif-dev librsvg2-dev`.

## Quick start

```bash
npm install
cp config.example.yaml config.yaml
cp .env.example .env
# edit .env and set PIXOO_HA_TOKEN (and PIXOO_HA_IP / PIXOO_IP)
npm start
```

Then open <http://localhost:5000/> in a browser to see the virtual screen.

`PIXOO_HA_TOKEN` is required only when you point the app at Home Assistant
(`PIXOO_HA_IP`); with neither set it runs preview-only and skips the pages that
need Home Assistant. A missing `display.pixoo.host` simply disables the hardware
driver, so the app starts in preview-only mode.

## Configuration

Configuration lives in two files, both optional because sensible defaults exist:

- **`config.yaml`** — everything that is not a secret. `config.example.yaml` is
  the documented template and `config.yaml` is gitignored. Its path can be
  overridden with `PIXOO_CONFIG`.
- **`.env`** — secrets and environment overrides only (`PIXOO_*`).

**Precedence: `PIXOO_*` environment variable > `config.yaml` > built-in default.**
The Home Assistant token is only ever read from the environment; never write a
token, host or password into a tracked file.

The `PIXOO_*` variables:

| Variable | Meaning |
| --- | --- |
| `PIXOO_CONFIG` | Path to the YAML config (default `./config.yaml`). |
| `PIXOO_HA_TOKEN` | **Required.** Home Assistant long-lived access token. |
| `PIXOO_HA_IP`, `PIXOO_HA_PROTOCOL`, `PIXOO_HA_PORT` | HA connection overrides. |
| `PIXOO_IP` | Pixoo host. An empty string disables the hardware driver. |
| `PIXOO_TIMEOUT`, `PIXOO_RECONNECT_DELAY` | Pixoo timings (ms). |
| `PIXOO_WHITE_BALANCE`, `PIXOO_WHITE_BALANCE_INTERVAL` | `"r,g,b"` and ms. |
| `PIXOO_PREVIEW_HOST`, `PIXOO_PREVIEW_PORT`, `PIXOO_PREVIEW_DELAY` | Web server. |
| `PIXOO_STATE_FILE` | lowdb state file (default `./db.json`). |
| `PIXOO_LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error` \| `silent`. |

`config.yaml` has four top-level sections:

- `homeassistant` — protocol, host, port, and extra event types to subscribe to.
- `display` — the `active[]` gating conditions and the `pixoo{}` driver settings.
- `server` — host, port and the browser preview smoothing delay.
- `control` — the default debounce and the `triggers[]` input mapping.

Every key is documented inline in `config.example.yaml`; the trigger list is
documented in depth in `docs/control.md`.

### When the physical display is driven

Two independent gates decide whether frames are pushed to the Pixoo (the browser
preview is unaffected and always shows every frame):

- **`display.active`** gates on an **external condition**, expressed as Home
  Assistant entities — the author's rule keeps the display dark unless the Pixoo
  light is at full brightness. It cannot be evaluated without Home Assistant.
- **`display.schedule`** gates on a **daily time window** (`from`/`to` plus an
  optional `timezone`), so the display can be switched off at night even with no
  Home Assistant at all.

When both are set they are **ANDed**: the display is driven only while the
condition holds *and* the current time is inside the window. Either may be
omitted. `from` is inclusive, `to` is exclusive, `from` later than `to` wraps
over midnight, and `from === to` is a 24-hour window. A malformed window is a
startup error, never a silently ignored gate. In `/api/status`, `display.reason`
explains a dark display: `ok`, `no-pixoo`, `ha-conditions`, `schedule` or
`no-homeassistant`.

### The pages change on their own every N seconds

By default the page only changes when something drives it: a knob, a Home
Assistant trigger, or `POST /api/action`. If you have no input device — the usual
case — turn on `display.rotation` and the pages will advance themselves:

```yaml
display:
  rotation:
    interval: 30000          # base delay per page, ms (0 or absent = off)
    durations:               # optional, per page name
      gifs: 60000
      clock: 15000
    only: [gifs, clock]      # optional allowlist for the rotation
```

`only` restricts which pages the **rotation** visits; it does **not** restrict
manual navigation, so a knob press still moves to the next page in the full
order. Any manual page change restarts the countdown, so the rotation never
undoes a press seconds later.

The `gifs` page rotates its own background every `gifDuration` (its page
setting). A rotation interval shorter than `gifDuration` means the background
never visibly changes while the page is up — so either keep
`interval >= gifDuration` or leave the gifs page out of `only`.

## Home Assistant setup

1. In Home Assistant open your profile (**Profile -> Security**) and create a
   **Long-Lived Access Token**. Put it in `.env` as `PIXOO_HA_TOKEN`. It is a
   secret: never commit it.
2. Point the app at Home Assistant with `PIXOO_HA_IP` (and, if needed,
   `PIXOO_HA_PROTOCOL` / `PIXOO_HA_PORT`). The default port is `8123` and the
   default protocol is `http`.
3. Map your input device in `control.triggers`. The author's own setup uses a
   rotary knob that exposes its gestures as a single entity,
   `sensor.knob_1_pixoo_action`, whose state is one of `single`, `toggle`,
   `rotate_left`, `rotate_right`, `brightness_step_up`, and so on. That maps
   directly with `type: state` triggers:

   ```yaml
   control:
     triggers:
       - type: state
         entity: sensor.knob_1_pixoo_action
         to: [single, toggle]
         action: select
       - type: state
         entity: sensor.knob_1_pixoo_action
         to: [rotate_right, brightness_step_up]
         action: right
       - type: state
         entity: sensor.knob_1_pixoo_action
         to: [rotate_left, brightness_step_down]
         action: left
   ```

4. A **modern knob that publishes to the event bus** instead of updating an
   entity is mapped with a `type: event` trigger. For example a Z-Wave JS button
   notification:

   ```yaml
   control:
     triggers:
       - type: event
         event_type: zwave_js_value_notification
         data:
           node_id: 5
           value: KeyPressed2x
         action: next_page
   ```

The full trigger reference, including `to`/`from` matching, the `attribute` key
for matching an entity attribute (such as an event entity's `event_type`)
instead of its state, `on: change` versus `on: any`, debouncing and the `page`
shift, is in `docs/control.md`.

## Writing a page

A page is one directory under `pages/`. To start a new one, copy the template and
give it a real name:

```bash
cp -r pages/_template pages/my-page
```

Then edit `pages/my-page/page.js` and `pages/my-page/config.yaml`. Directories
whose name starts with `_` are ignored, so the template itself is never rendered.
The complete authoring guide — the `definePage` contract, the render context,
`settings`, assets, the page-scoped `store` and background registration — is in
`docs/pages.md`, and the template carries inline comments as a quick reference.

## HTTP API

| Route | Purpose |
| --- | --- |
| `GET /` | The virtual screen (static `server/public/`). |
| `WS /stream` | Raw RGBA frames, 64*64*4 bytes, unchanged protocol. |
| `GET /config.js` | Preview tuning (`window.PIXOO_PREVIEW_DELAY`). |
| `GET /api/status` | Pages, active page, HA/Pixoo/display status. |
| `GET /panel/:name` | A page's GIF, fetched by the panel in `gif` mode (LAN, no auth). |
| `GET /api/pages` | Page list with name, order, framerate, enabled. |
| `POST /api/action` | `{ "action": "next_page" }` — inject a control action. |
| `GET /health` | `200 { "status": "ok" }`. |

`POST /api/action` exists so Home Assistant (for example via a REST command) and
the tests can drive the display without the input device.

## Development

```bash
npm test        # node --test against test/unit and test/integration
npm run capture # write PNG snapshots of the live stream
```

```bash
node scripts/capture.js --port 5010 --frames 5 --out tmp/frames
```

The test suite is deterministic and needs neither Home Assistant, a Pixoo nor
internet access:

- `test/helpers/mock-ha.js` speaks the real Home Assistant WebSocket protocol and
  lets tests inject entity states and events deterministically.
- `test/helpers/mock-pixoo.js` answers the Pixoo HTTP API and decodes
  `Draw/SendHttpGif` payloads, so tests can assert that real pixels left the
  process.
- `test/helpers/frame-client.js` connects to `/stream` and collects frames.
- `test/helpers/app.js` boots the app on an ephemeral port with both mocks and
  stops it again.

Development runs use `PIXOO_PREVIEW_PORT=5010` (or an ephemeral port in tests)
and leave `display.pixoo.host` empty or pointed at a mock, so the real LED
display is never driven by a development run. Integration tests boot the whole
app and assert that frames arrive on `/stream`, that a state change and an HA
event both switch the page, that `POST /api/action` works, and that the mock
Pixoo received pixel data with the expected colours.

## Troubleshooting

- **No display / nothing on the LEDs.** Check all three: `display.pixoo.host` is
  set (an empty host means preview-only), the device is reachable and the log
  says the driver is online, and every `display.active` condition matches the
  current entities. Conditions are `{ entity, attribute?, equals? }`; a missing
  entity never matches, and an omitted `equals` matches any value. The preview
  keeps working regardless, so use it to tell rendering problems from driver
  problems.
- **Home Assistant not connecting.** Verify `PIXOO_HA_TOKEN` (a long-lived access
  token, not your password), `PIXOO_HA_IP` (host without scheme or port),
  `PIXOO_HA_PORT` and `PIXOO_HA_PROTOCOL` (`http` or `https`). The connection
  retries forever, so a bad token or host only shows up as repeated warnings.
- **A page shows `Entity not found`.** The entity id in that page's
  `config.yaml` is wrong (a typo, or the sensor was renamed); check the id
  against Home Assistant.
- **`canvas` fails to install.** Install the native build dependencies listed
  under Requirements, then reinstall (`npm install`) so `canvas` can compile.
- **Port already in use.** Another process owns the port. Set a different
  `PIXOO_PREVIEW_PORT` (development uses `5010`; the legacy app uses `5000`).

## License

MIT — see [`LICENSE`](LICENSE). The bundled fonts keep their own licenses, which
the project's license does not override; `assets/fonts/LICENSES.md` lists them.
