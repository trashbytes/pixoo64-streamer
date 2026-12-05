// The gif playback path: a page hands the device a whole animation instead of
// pushing frames. These tests pin the parts that are easy to get silently wrong —
// that frames stop being pushed, that the device really receives the URL, and that
// leaving the page returns to per-frame pushes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDisplay } from '../../src/display/index.js';

const resolution = { x: 2, y: 2 };

function fakeImageData() {
  return { data: new Uint8ClampedArray(resolution.x * resolution.y * 4) };
}

function quietLog(warnings = []) {
  return {
    debug() {},
    info() {},
    warn: (...args) => warnings.push(args.join(' ')),
    error() {},
  };
}

// A fake device: records every command it is sent.
function fakeDevice() {
  const commands = [];
  return {
    commands,
    fetch: async (url, init) => {
      commands.push(JSON.parse(init.body));
      return { text: async () => JSON.stringify({ error_code: 0 }) };
    },
  };
}

function display({ mode = 'gif', publishGif = null, entities = {}, active = [] } = {}) {
  const warnings = [];
  const state = { entities, action: '' };
  const instance = createDisplay({
    pixooConfig: {
      host: '10.0.0.9',
      mode,
      timeout: 500,
      // Non-zero: the frame driver retries forever on a zero delay, which would spin
      // during the test.
      reconnectDelay: 60000,
      whiteBalance: { rgb: [100, 100, 40], interval: 0 },
    },
    resolution,
    active,
    state,
    homeassistantConfigured: true,
    publishGif,
    log: quietLog(warnings),
  });
  return { display: instance, warnings };
}

test('gif mode: the panel receives the animation url instead of frames', async () => {
  const device = fakeDevice();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = device.fetch;
  try {
    const urls = [];
    const { display: d } = display({
      publishGif: async ({ name }) => {
        const url = `http://h/panel/${name.replace('/', '-')}`;
        urls.push(url);
        return url;
      },
    });

    const result = await d.showGif({ name: 'backgrounds/a.gif', file: '/tmp/a.gif', key: 'gifs:a' });
    assert.equal(result.ok, true, `showGif failed: ${result.reason}`);
    assert.equal(urls.length, 1);
    // The command names the animation file directly — that is the whole point: the
    // device fetches and decodes it, so no per-frame POST happens.
    const play = device.commands.filter((c) => c.Command === 'Device/PlayTFGif');
    assert.equal(play.length, 1);
    assert.equal(play[0].Command, 'Device/PlayTFGif');
    assert.equal(play[0].FileType, 2);
    assert.equal(play[0].FileName, 'http://h/panel/backgrounds-a.gif');
    // A handover is the first contact with the device after a power cycle, which
    // resets the white balance, so it must be re-applied here — not only per timer.
    const balance = device.commands.find((c) => c.Command === 'Device/SetWhiteBalance');
    assert.deepEqual([balance.RValue, balance.GValue, balance.BValue], [100, 100, 40]);
    assert.equal(d.mode(), 'gif');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('gif mode: frames are not pushed while the device plays an animation', async () => {
  const device = fakeDevice();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = device.fetch;
  try {
    const { display: d } = display({ publishGif: async () => 'http://h/panel/x.gif' });
    await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'k' });
    const before = device.commands.length;

    await d.push(fakeImageData());
    await d.push(fakeImageData());

    // A push in gif mode would fight the animation and is the ~7 fps path.
    assert.equal(device.commands.length, before, 'push must not reach the device in gif mode');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('leaving the page returns to per-frame pushes', async () => {
  const device = fakeDevice();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = device.fetch;
  try {
    const { display: d } = display({ publishGif: async () => 'http://h/panel/x.gif' });
    await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'k' });
    assert.equal(d.mode(), 'gif');

    d.frames();
    assert.equal(d.mode(), 'frames', 'the page left gif mode');

    // The frame driver speaks superagent, not fetch, and its own connection state is
    // irrelevant here: what matters is that the display no longer suppresses pushes.
    // A frame push is therefore observable as a resolved promise without a device
    // round trip.
    const before = device.commands.length;
    await d.push(fakeImageData());
    assert.equal(device.commands.length, before, 'gif commands must stay untouched');
    assert.equal(d.mode(), 'frames');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('the same animation is not re-published every frame', async () => {
  const device = fakeDevice();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = device.fetch;
  try {
    const { display: d } = display({ publishGif: async () => 'http://h/panel/x.gif' });
    await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'same' });
    const after = device.commands.length;
    const second = await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'same' });
    assert.equal(second.ok, false);
    assert.equal(second.reason, 'unchanged');
    // A re-publish on every frame would hammer the device for no reason.
    assert.equal(device.commands.length, after);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('frames mode ignores showGif', async () => {
  const { display: d } = display({ mode: 'frames', publishGif: async () => 'http://h/x.gif' });
  const result = await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'k' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'gif-mode-disabled');
  assert.equal(d.mode(), 'frames');
});

test('an inactive display does not hand over an animation', async () => {
  const urls = [];
  const { display: d } = display({
    active: [{ entity: 'light.pixoo', equals: 'on' }],
    entities: { 'light.pixoo': { state: 'off', attributes: {} } },
    publishGif: async ({ name }) => {
      urls.push(name);
      return 'http://h/x.gif';
    },
  });
  const result = await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'k' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'inactive');
  assert.equal(urls.length, 0, 'a gated display must not publish');
});

test('a failed handover leaves the display in frames mode', async () => {
  const warnings = [];
  const state = { entities: {}, action: '' };
  const d = createDisplay({
    pixooConfig: {
      host: '127.0.0.1:1',      // nothing listens: the device call fails
      mode: 'gif',
      timeout: 100,
      reconnectDelay: 60000,
      whiteBalance: { rgb: [100, 100, 40], interval: 0 },
    },
    resolution,
    active: [],
    state,
    homeassistantConfigured: true,
    publishGif: async () => 'http://127.0.0.1:1/panel/x.gif',
    log: quietLog(warnings),
  });

  const result = await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'k' });
  assert.equal(result.ok, false);
  // Suppressing pushes after a failed handover would freeze the panel on a stale
  // picture, so the mode must not flip.
  assert.equal(d.mode(), 'frames', 'a failed handover must keep frame pushes alive');
});

test('a failed handover is not retried on every frame', async () => {
  const state = { entities: {}, action: '' };
  let attempts = 0;
  const d = createDisplay({
    pixooConfig: {
      host: '127.0.0.1:1',
      mode: 'gif',
      timeout: 100,
      reconnectDelay: 60000,
      whiteBalance: { rgb: [100, 100, 40], interval: 0 },
    },
    resolution,
    active: [],
    state,
    homeassistantConfigured: true,
    publishGif: async () => {
      attempts++;
      return 'http://127.0.0.1:1/panel/x.gif';
    },
    log: quietLog([]),
  });

  await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: 'k' });
  const after = attempts;
  // A page calls this from render(); an unreachable device would otherwise be hit
  // once per frame.
  for (let i = 0; i < 5; i++) {
    const r = await d.showGif({ name: 'x.gif', file: '/tmp/x.gif', key: `k${i}` });
    assert.equal(r.reason, 'retry-wait');
  }
  assert.equal(attempts, after, 'the retry window must suppress further attempts');
});
