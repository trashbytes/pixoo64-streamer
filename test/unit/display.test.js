import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDisplay } from '../../src/display/index.js';
import { createPixooDriver } from '../../src/display/pixoo.js';
import { startMockPixoo } from '../helpers/mock-pixoo.js';

const resolution = { x: 2, y: 2 };

function fakeImageData(seed = 0) {
  const data = new Uint8ClampedArray(resolution.x * resolution.y * 4);
  for (let i = 0; i < data.length; i++) data[i] = (seed + i) % 256;
  return { data };
}

function entity(state, attributes = {}) {
  return { entity_id: 'x', state, attributes };
}

function display({
  active = [],
  entities = {},
  pixoo = { host: '' },
  schedule = null,
  homeassistantConfigured = true,
  warnings = [],
  now = () => Date.now(),
} = {}) {
  const state = { entities, action: '' };
  const instance = createDisplay({
    pixooConfig: {
      host: pixoo.host ?? '',
      timeout: 500,
      reconnectDelay: 0,
      whiteBalance: { rgb: [100, 100, 40], interval: 0 },
    },
    resolution,
    active,
    schedule,
    state,
    homeassistantConfigured,
    now,
    log: {
      debug() {},
      info() {},
      warn: (...args) => warnings.push(args.join(' ')),
      error() {},
    },
  });
  return { display: instance, state, warnings };
}

test('a matching condition makes the display active', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: { 'sensor.mode': entity('on') },
  });
  assert.equal(d.status().active, true);
});

test('a mismatching condition keeps the display inactive', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: { 'sensor.mode': entity('off') },
  });
  assert.equal(d.status().active, false);
});

test('a missing entity keeps the display inactive', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: {},
  });
  assert.equal(d.status().active, false);
});

test('an empty active list is always active', () => {
  const { display: d } = display({ active: [], entities: {} });
  assert.equal(d.status().active, true);
});

test('a condition without equals matches any value of the entity', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode' }],
    entities: { 'sensor.mode': entity('whatever') },
  });
  assert.equal(d.status().active, true);
});

test('a condition on an attribute matches the attribute value', () => {
  const { display: d } = display({
    active: [{ entity: 'light.kitchen', attribute: 'brightness', equals: 128 }],
    entities: { 'light.kitchen': entity('on', { brightness: 128 }) },
  });
  assert.equal(d.status().active, true);
});

test('every frame is published on the preview bus whether active or not', async () => {
  const { display: d, state } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: { 'sensor.mode': entity('off') },
  });

  const seen = [];
  const onFrame = (frame) => seen.push(frame);
  d.streamBus.on('display', onFrame);
  try {
    const inactiveFrame = fakeImageData(1);
    await d.push(inactiveFrame);
    assert.equal(seen.length, 1);
    assert.equal(seen[0], inactiveFrame);

    state.entities = { 'sensor.mode': entity('on') };
    const activeFrame = fakeImageData(2);
    await d.push(activeFrame);
    assert.equal(seen.length, 2);
    assert.equal(seen[1], activeFrame);
  } finally {
    d.streamBus.removeListener('display', onFrame);
  }
});

test('non-empty active without Home Assistant is active and warns once', async () => {
  const warnings = [];
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: {},
    homeassistantConfigured: false,
    warnings,
  });

  assert.equal(d.status().active, true);
  assert.equal(warnings.filter((w) => w.includes('without Home Assistant')).length, 1);

  await d.push(fakeImageData(1));
  await d.push(fakeImageData(2));
  assert.equal(d.status().active, true);
  assert.equal(
    warnings.filter((w) => w.includes('without Home Assistant')).length,
    1,
    'the warning must not repeat per frame',
  );
});

test('non-empty active with HA configured but disconnected is inactive', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: {},
    homeassistantConfigured: true,
  });
  assert.equal(d.status().active, false);
});

test('a driver without a host reports online: false', () => {
  const driver = createPixooDriver(
    {
      host: '',
      timeout: 500,
      reconnectDelay: 0,
      whiteBalance: { rgb: [100, 100, 40], interval: 0 },
    },
    resolution,
    { log: { debug() {}, info() {}, warn() {}, error() {} } },
  );
  try {
    const status = driver.status();
    assert.equal(status.online, false);
    assert.equal(status.enabled, false);
  } finally {
    driver.stop();
  }
});

// The panel forgets its white balance on every power cycle and a reboot does not
// fail a push, so a reconnect is the only moment the app can notice. Both the first
// connect and a later one must therefore apply it, not only the interval timer.
test('every connect re-applies the white balance', async () => {
  const pixoo = await startMockPixoo();
  const driver = createPixooDriver(
    {
      host: pixoo.host,
      timeout: 500,
      reconnectDelay: 60000,
      // The timer stays off on purpose: this test covers the reconnect, not the tick.
      whiteBalance: { rgb: [100, 100, 40], interval: 0 },
    },
    resolution,
    { log: { debug() {}, info() {}, warn() {}, error() {} } },
  );
  try {
    const applied = () =>
      pixoo.commands.filter((c) => c.Command === 'Device/SetWhiteBalance');

    // The first frame proves the connect; the white balance POST follows it, so
    // wait for the command rather than for the frame.
    await pixoo.waitForFrame(5000);
    for (let i = 0; i < 200 && applied().length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(driver.status().online, true);
    assert.equal(applied().length, 1, 'the first connect applies the white balance');

    await driver.connect();
    assert.equal(applied().length, 2, 'a reconnect applies it again');
    const last = applied()[1];
    assert.deepEqual([last.RValue, last.GValue, last.BValue], [100, 100, 40]);
  } finally {
    driver.stop();
    await pixoo.close();
  }
});

const SCHEDULE = { from: '07:00', to: '23:00', timezone: 'UTC' };
const INSIDE = new Date('2024-06-15T12:00:00Z').getTime();
const OUTSIDE = new Date('2024-06-15T23:30:00Z').getTime();

test('a schedule window is ANDed with the active conditions', () => {
  const inside = display({ schedule: SCHEDULE, now: () => INSIDE });
  assert.equal(inside.display.status().active, true);

  const outside = display({ schedule: SCHEDULE, now: () => OUTSIDE });
  assert.equal(outside.display.status().active, false);
});

test('both gates must hold: outside the window a matching condition is inactive', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: { 'sensor.mode': entity('on') },
    schedule: SCHEDULE,
    now: () => OUTSIDE,
  });
  assert.equal(d.status().active, false);
});

test('the schedule result is cached within the same minute', () => {
  // Count how often the window is actually evaluated by observing property
  // access on the schedule object.
  let evaluations = 0;
  const counted = {
    timezone: 'UTC',
    get from() {
      evaluations++;
      return '07:00';
    },
    get to() {
      return '23:00';
    },
  };

  const { display: d } = display({
    schedule: counted,
    now: () => INSIDE,
  });

  d.status();
  d.status();
  d.status();
  assert.equal(evaluations, 1, 'the window must be evaluated once per minute');
});

test('the schedule cache recomputes when the minute changes', () => {
  let current = OUTSIDE;
  const { display: d } = display({
    schedule: SCHEDULE,
    now: () => current,
  });

  assert.equal(d.status().active, false);
  current = INSIDE;
  assert.equal(d.status().active, true);
});

test('status reason explains a schedule-dark display', () => {
  const { display: d } = display({ schedule: SCHEDULE, now: () => OUTSIDE });
  const status = d.status();
  assert.equal(status.active, false);
  assert.equal(status.reason, 'schedule');
});

test('status reason is ha-conditions when a condition fails', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: { 'sensor.mode': entity('off') },
  });
  assert.equal(d.status().reason, 'ha-conditions');
});

test('status reason is no-homeassistant when conditions cannot be evaluated', () => {
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: {},
    homeassistantConfigured: false,
  });
  assert.equal(d.status().reason, 'no-homeassistant');
});

test('status reason is no-pixoo when only the device is missing', () => {
  const { display: d } = display({ schedule: SCHEDULE, now: () => INSIDE });
  assert.equal(d.status().reason, 'no-pixoo');
});

test('a schedule alone with no Home Assistant does not warn', () => {
  const warnings = [];
  const { display: d } = display({
    schedule: SCHEDULE,
    now: () => INSIDE,
    homeassistantConfigured: false,
    warnings,
  });
  assert.equal(d.status().active, true);
  assert.equal(warnings.filter((w) => w.includes('without Home Assistant')).length, 0);
});

test('both a schedule and active conditions without HA warns and the schedule decides', () => {
  const warnings = [];
  const { display: d } = display({
    active: [{ entity: 'sensor.mode', equals: 'on' }],
    entities: {},
    schedule: SCHEDULE,
    now: () => OUTSIDE,
    homeassistantConfigured: false,
    warnings,
  });
  const status = d.status();
  assert.equal(status.active, false);
  assert.equal(status.reason, 'no-homeassistant');
  assert.equal(
    warnings.filter((w) => w.includes('without Home Assistant')).length,
    1,
  );
});

test('an empty active list without a schedule is always active', () => {
  const { display: d } = display({ active: [], entities: {} });
  const status = d.status();
  assert.equal(status.active, true);
});
