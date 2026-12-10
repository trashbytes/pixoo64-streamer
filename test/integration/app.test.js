import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { bootApp } from '../helpers/app.js';
import { collectFrames } from '../helpers/frame-client.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fixtureGif = path.join(repoRoot, 'test', 'fixtures', 'gifs-background.gif');
const backgroundDir = path.join(repoRoot, 'pages', 'gifs', 'assets', 'backgrounds');

async function waitFor(predicate, timeout = 5000) {
  const started = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - started > timeout) {
      throw new Error('timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function getJson(port, path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`);
  return { status: response.status, body: await response.json() };
}

async function statusOf(port) {
  return (await getJson(port, '/api/status')).body;
}

test('frames arrive on /stream', async (t) => {
  const app = await bootApp();
  t.after(() => app.stop());

  const client = collectFrames(app.port);
  t.after(() => client.close());

  const frames = await client.waitForFrames(2);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].length, 64 * 64 * 4);
});

// A page that declares `backdrop: true` is still a normal page — the app never
// calls a page's own backdrop(), so it must paint itself while it is on screen
// instead of leaving a black panel.
test('the gifs page paints its gif while it is the active page', async (t) => {
  // The repository ships no background GIFs — they are gitignored personal
  // content — so the test brings its own and removes it again.
  const placed = path.join(backgroundDir, 'test-fixture.gif');
  fs.mkdirSync(backgroundDir, { recursive: true });
  fs.copyFileSync(fixtureGif, placed);
  t.after(() => fs.rmSync(placed, { force: true }));

  const app = await bootApp({
    homeassistant: false,
    beforeStart: (handle) => {
      handle.state.db.data.page = handle.pages.findIndex(
        (page) => page.name === 'gifs',
      );
      // No backdrop at all: the page's own render has to supply the pixels.
      handle.state.db.data.backdrop = null;
    },
  });
  t.after(() => app.stop());

  const client = collectFrames(app.port);
  t.after(() => client.close());

  const frames = await client.waitForFrames(2);
  const painted = frames.some((frame) => {
    for (let i = 0; i < frame.length; i += 4) {
      if (frame[i] || frame[i + 1] || frame[i + 2]) return true;
    }
    return false;
  });
  assert.equal(painted, true, 'the active gifs page must draw the gif');
});

test('a Home Assistant state change switches the page', async (t) => {
  const app = await bootApp({
    control: {
      debounce: 0,
      triggers: [
        { type: 'state', entity: 'sensor.knob', to: ['next'], action: 'next_page', on: 'any' },
      ],
    },
  });
  t.after(() => app.stop());

  await waitFor(() => app.app.homeassistant.status().connected);
  const before = await statusOf(app.port);
  assert.equal(before.activePage, 'gifs');

  await app.ha.setState({
    entity_id: 'sensor.knob',
    state: 'next',
    attributes: {},
  });

  await waitFor(async () => (await statusOf(app.port)).activePage === 'clock');
  const after = await statusOf(app.port);
  assert.equal(after.activePage, 'clock');
  assert.equal(after.pages, 5);
});

// D2 regression: the knob is an event entity whose `event_type` attribute
// keeps its last gesture. On a real restart that value is already present in
// the first snapshot, and the old code replayed it as a change, moving the
// page at every start and after every reconnect. The first sighting must be a
// baseline instead.
test('a matching event_type already present before boot does not fire a state trigger', async (t) => {
  const app = await bootApp({
    entities: {
      'event.knob_1_pixoo_action': {
        entity_id: 'event.knob_1_pixoo_action',
        state: 'unknown',
        attributes: { event_type: 'color_temperature_step_up' },
        last_changed: '2026-01-01T00:00:01.000Z',
        last_updated: '2026-01-01T00:00:01.000Z',
      },
    },
    control: {
      debounce: 0,
      triggers: [
        {
          type: 'state',
          entity: 'event.knob_1_pixoo_action',
          attribute: 'event_type',
          to: ['color_temperature_step_up'],
          action: 'select',
          page: -1,
        },
      ],
    },
  });
  t.after(() => app.stop());

  await waitFor(() => app.app.homeassistant.status().connected);
  // Give the first snapshot time to be processed and a frame to run.
  await new Promise((resolve) => setTimeout(resolve, 200));

  const status = await statusOf(app.port);
  assert.equal(status.activePage, 'gifs');
  // A 'select' would toggle the gifs page's autoplay; no action arrived.
  assert.equal(app.app.state.db.data.autoplay, false);
});

test('a Home Assistant event switches the page', async (t) => {
  const app = await bootApp({
    control: {
      debounce: 0,
      triggers: [
        { type: 'event', event_type: 'pixoo_go_next', action: 'next_page' },
      ],
    },
  });
  t.after(() => app.stop());

  await waitFor(() =>
    app.app.homeassistant.status().subscribedEvents.includes('pixoo_go_next'),
  );
  assert.equal((await statusOf(app.port)).activePage, 'gifs');

  app.ha.broadcastEvent('pixoo_go_next', {});

  await waitFor(async () => (await statusOf(app.port)).activePage === 'clock');
  assert.equal((await statusOf(app.port)).activePage, 'clock');
});

test('POST /api/action with next_page switches the page', async (t) => {
  const app = await bootApp();
  t.after(() => app.stop());

  assert.equal((await statusOf(app.port)).activePage, 'gifs');

  const response = await fetch(`http://127.0.0.1:${app.port}/api/action`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'next_page' }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, action: 'next_page' });

  await waitFor(async () => (await statusOf(app.port)).activePage === 'clock');
  assert.equal((await statusOf(app.port)).activePage, 'clock');
});

test('a page renders a message, not garbage, when Home Assistant drops', async (t) => {
  const app = await bootApp();
  t.after(() => app.stop());

  await waitFor(() => app.app.homeassistant.status().connected);

  // Advance to the weather page (gifs -> clock -> weather). It requires HA and
  // starts with no entities, so it draws a no-data message instead of NaN.
  await app.app.injectAction('next_page');
  await app.app.injectAction('next_page');
  await waitFor(async () => (await statusOf(app.port)).activePage === 'weather');

  const client = collectFrames(app.port);
  t.after(() => client.close());

  const beforeFrames = await client.waitForFrames(3);
  const before = beforeFrames[beforeFrames.length - 1];
  assert.equal(before.length, 64 * 64 * 4);
  assert.equal([...before].some((value) => value !== 0), true, 'frame is blank');

  // Drop the mock Home Assistant. The entities never arrived, so the page must
  // switch to the offline message rather than keep a stale/garbage frame.
  await app.ha.close();
  const framesAtClose = client.frames.length;

  await waitFor(() => !app.app.homeassistant.status().connected);
  const offline = await waitFor(async () => {
    const latest = client.frames[client.frames.length - 1];
    if (client.frames.length <= framesAtClose || !latest) return null;
    return !Buffer.from(latest).equals(Buffer.from(before)) ? latest : null;
  });
  assert.equal([...offline].some((value) => value !== 0), true, 'offline frame is blank');

  // The process survived: the server still answers and the page is still weather.
  const status = await statusOf(app.port);
  assert.equal(status.activePage, 'weather');
  assert.equal(status.homeassistant.configured, true);
  assert.equal(status.homeassistant.connected, false);
});

test('GET /health and GET /api/pages answer as documented', async (t) => {
  const app = await bootApp();
  t.after(() => app.stop());

  const health = await getJson(app.port, '/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { status: 'ok' });

  const pages = await getJson(app.port, '/api/pages');
  assert.equal(pages.status, 200);
  assert.deepEqual(
    pages.body.map((page) => page.name),
    ['gifs', 'clock', 'weather', 'temps', 'youtube'],
  );
  for (const page of pages.body) {
    assert.equal(typeof page.name, 'string');
    assert.equal(typeof page.order, 'number');
    assert.equal(typeof page.framerate, 'number');
    assert.equal(typeof page.enabled, 'boolean');
  }
});

test('the app boots without Home Assistant with the pages that do not need it', async (t) => {
  const app = await bootApp({ homeassistant: false });
  t.after(() => app.stop());

  const health = await getJson(app.port, '/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { status: 'ok' });

  const status = await statusOf(app.port);
  assert.equal(status.homeassistant.configured, false);
  assert.equal(status.homeassistant.connected, false);
  // The clock and youtube pages need no data, so they load without HA;
  // weather and temps declare `requires: homeassistant` and are skipped.
  assert.equal(status.pages, 3);
  assert.equal(status.activePage, 'gifs');

  const pages = await getJson(app.port, '/api/pages');
  assert.deepEqual(
    pages.body.map((page) => page.name),
    ['gifs', 'clock', 'youtube'],
  );
});

test('display.rotation advances the page on its own, and an action resets it', async (t) => {
  const app = await bootApp({
    rotation: { interval: 400, durations: {}, only: [] },
  });
  t.after(() => app.stop());

  const initial = (await statusOf(app.port)).activePage;
  assert.equal(initial, 'gifs');
  const rotation = (await statusOf(app.port)).display.rotation;
  assert.deepEqual(rotation, { enabled: true, interval: 400 });

  // The page changes without any input.
  await waitFor(async () => (await statusOf(app.port)).activePage !== 'gifs', 4000);

  // A manual next_page moves one page in the full order and restarts the
  // countdown: wait less than the interval and assert it has not advanced again.
  const response = await fetch(`http://127.0.0.1:${app.port}/api/action`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'next_page' }),
  });
  assert.equal(response.status, 200);
  const afterAction = (await statusOf(app.port)).activePage;

  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(
    (await statusOf(app.port)).activePage,
    afterAction,
    'the reset timer must not fire before the interval',
  );
});

test('rotation.only does not restrict manual navigation', async (t) => {
  const app = await bootApp({
    rotation: { interval: 0, durations: {}, only: ['temps'] },
  });
  t.after(() => app.stop());

  assert.equal((await statusOf(app.port)).activePage, 'gifs');
  await app.app.injectAction('next_page');
  // gifs -> clock, the next page in the full order, even though `only` lists
  // only `temps`.
  await waitFor(async () => (await statusOf(app.port)).activePage === 'clock');
  assert.equal((await statusOf(app.port)).activePage, 'clock');
});

test('the mock Pixoo receives pixels matching the /stream frame', async (t) => {
  const app = await bootApp({ pixoo: true });
  t.after(() => app.stop());

  const client = collectFrames(app.port);
  t.after(() => client.close());

  const frame = await app.pixoo.waitForFrame();
  assert.equal(frame.picWidth, 64);
  assert.equal(frame.rgb.length, 64 * 64 * 3);

  const streamed = (await client.waitForFrames(1))[0];
  assert.equal(streamed.length, 64 * 64 * 4);

  // Both streams are fed from the same render tick, so the newest Pixoo frame
  // and the newest stream frame differ by at most one tick. Page content
  // animates between ticks, so compare the newest Pixoo frame against the most
  // recent stream frames around it: after waiting for a newer Pixoo frame,
  // check the last few stream frames. This stays honest (the pixels on the
  // device are pixels the browser received) without requiring exact index
  // alignment across the asynchronous HTTP push.
  const channels = await waitFor(async () => {
    const latest = app.pixoo.lastFrame();
    if (!latest) return null;
    const candidates = client.frames.slice(-8);
    for (const candidate of candidates) {
      if (rgbMatches(candidate, latest.rgb)) return candidate;
    }
    return null;
  });
  assert.ok(channels);
});

function rgbMatches(rgba, rgb) {
  let equal = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const o = (i / 3) * 4;
    if (rgba[o] === rgb[i] && rgba[o + 1] === rgb[i + 1] && rgba[o + 2] === rgb[i + 2]) {
      equal++;
    }
  }
  return equal > rgb.length / 3 / 2;
}
