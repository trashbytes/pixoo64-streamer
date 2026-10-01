import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context, resolution, clear } from '#core/canvas.js';
import { assertSameFrame } from '../helpers/frame-assert.js';
import { noDataReason, drawNoData } from '#pages/page-kit.js';
import temps from '../../pages/temps/page.js';
import weather from '../../pages/weather/page.js';

const configured = { configured: true, connected: true };
const disconnected = { configured: true, connected: false };
const unconfigured = { configured: false, connected: false };

test('noDataReason returns null when everything is present', () => {
  assert.equal(
    noDataReason({
      homeassistant: configured,
      entities: { 'sensor.a': { state: '1' } },
      required: ['sensor.a'],
    }),
    null,
  );
});

test('noDataReason reports unconfigured first', () => {
  assert.deepEqual(
    noDataReason({
      homeassistant: unconfigured,
      entities: {},
      required: ['sensor.a'],
    }),
    { kind: 'unconfigured' },
  );
});

test('noDataReason reports offline when configured but disconnected and empty', () => {
  assert.deepEqual(
    noDataReason({
      homeassistant: disconnected,
      entities: {},
      required: ['sensor.a'],
    }),
    { kind: 'offline' },
  );
});

test('a disconnected HA with populated entities renders normally', () => {
  assert.equal(
    noDataReason({
      homeassistant: disconnected,
      entities: { 'sensor.a': { state: '21' }, 'sensor.b': { state: '55' } },
      required: ['sensor.a', 'sensor.b'],
    }),
    null,
  );
});

test('noDataReason reports the first missing entity', () => {
  assert.deepEqual(
    noDataReason({
      homeassistant: configured,
      entities: { 'sensor.a': { state: '1' } },
      required: ['sensor.a', 'sensor.b', 'sensor.c'],
    }),
    { kind: 'missing-entity', entity: 'sensor.b' },
  );
});

test('unknown/unavailable states count as missing', () => {
  assert.deepEqual(
    noDataReason({
      homeassistant: configured,
      entities: { 'sensor.a': { state: 'unknown' }, 'sensor.b': { state: 'unavailable' } },
      required: ['sensor.a', 'sensor.b'],
    }),
    { kind: 'missing-entity', entity: 'sensor.a' },
  );
});

test('a missing entity is reported even when other required values exist', () => {
  assert.deepEqual(
    noDataReason({
      homeassistant: disconnected,
      entities: { 'sensor.a': { state: '1' } },
      required: ['sensor.a', 'sensor.b'],
    }),
    { kind: 'missing-entity', entity: 'sensor.b' },
  );
});

test('noDataReason with no required entities is null when configured', () => {
  assert.equal(
    noDataReason({ homeassistant: configured, entities: {}, required: [] }),
    null,
  );
});

function snapshot() {
  return Buffer.from(context.getImageData(0, 0, resolution.x, resolution.y).data);
}

test('drawNoData paints the unconfigured message', () => {
  clear();
  drawNoData({ kind: 'unconfigured' });
  assert.equal([...snapshot()].some((value) => value !== 0), true);
});

test('drawNoData paints the offline and missing-entity messages', () => {
  clear();
  drawNoData({ kind: 'offline' });
  const offline = [...snapshot()].some((value) => value !== 0);
  clear();
  drawNoData({ kind: 'missing-entity', entity: 'sensor.some_long_entity_name' });
  const missing = [...snapshot()].some((value) => value !== 0);
  assert.equal(offline, true);
  assert.equal(missing, true);
});

test('drawNoData with a null reason draws nothing', () => {
  clear();
  drawNoData(null);
  assert.equal(snapshot().every((value) => value === 0), true);
});

// Rendering tests. The suite's existing approach (canvas.test.js, clock.test.js)
// compares raw pixel snapshots, so that is what is used here. A guarded page
// returns right after drawNoData(), so its frame must be byte-identical to the
// message alone — that proves no entity read produced NaN text or a slice into
// an undefined asset.

function fakeStore(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    async set(key, value) {
      values.set(key, value);
    },
  };
}

function expectedMessage(reason) {
  clear();
  drawNoData(reason);
  return snapshot();
}

test('temps without Home Assistant draws only the message, never NaN', () => {
  const settings = temps.defaults;
  const reason = noDataReason({
    homeassistant: { configured: false, connected: false },
    entities: {},
    required: [
      settings.temp_floor_0,
      settings.humidity_floor_0,
      settings.temp_floor_1,
      settings.humidity_floor_1,
      settings.temp_floor_2,
      settings.humidity_floor_2,
    ],
  });
  clear();
  temps.render({
    entities: {},
    settings,
    homeassistant: { configured: false, connected: false },
  });
  const render = snapshot();
  assertSameFrame(render, expectedMessage(reason), 'temps without HA');
  assert.equal([...render].some((value) => value !== 0), true);
});

test('weather without Home Assistant draws only the message, never NaN', async () => {
  const settings = weather.defaults;
  const reason = noDataReason({
    homeassistant: { configured: false, connected: false },
    entities: {},
    required: [
      settings.weather_entity,
      settings.forecast_entity,
      settings.temp_outside_entity,
      settings.humidity_outside_entity,
    ],
  });
  clear();
  await weather.render({
    frame: 0,
    framerate: 5,
    entities: {},
    settings,
    assets: {},
    store: fakeStore(),
    homeassistant: { configured: false, connected: false },
  });
  const render = snapshot();
  assertSameFrame(render, expectedMessage(reason), 'weather without HA');
  assert.equal([...render].some((value) => value !== 0), true);
});
