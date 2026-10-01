import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDisplay } from '../../src/display/index.js';
import { createPixooDriver } from '../../src/display/pixoo.js';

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
  homeassistantConfigured = true,
  warnings = [],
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
    state,
    homeassistantConfigured,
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
