import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context, resolution, clear } from '#core/canvas.js';
import { assertSameFrame } from '../helpers/frame-assert.js';
import clock from '../../pages/clock/page.js';

// Runs fn with the global clock frozen at `instant`, so a page that reads the
// wall clock sees a deterministic instant instead of the real time.
function withFrozenTime(instant, fn) {
  const RealDate = globalThis.Date;
  const fixed = new RealDate(instant).getTime();

  class FrozenDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(fixed);
      } else {
        super(...args);
      }
    }
    static now() {
      return fixed;
    }
  }
  globalThis.Date = FrozenDate;
  try {
    return fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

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

function snapshot() {
  return Buffer.from(context.getImageData(0, 0, resolution.x, resolution.y).data);
}

test('the clock renders with the system source', () => {
  clear();
  withFrozenTime('2024-06-15T12:34:56Z', () => {
    clock.render({
      action: '',
      entities: {},
      settings: { time_source: 'system', timezone: 'Europe/Berlin' },
      assets: {},
      store: fakeStore({ watchface: 0 }),
    });
  });
  // The date/time text face painted pixels.
  assert.equal([...snapshot()].some((value) => value !== 0), true);
});

test('the date/time face shows no seconds', () => {
  const settings = { time_source: 'system', timezone: 'Europe/Berlin' };
  const renderAt = (instant) =>
    withFrozenTime(instant, () => {
      clear();
      clock.render({
        action: '',
        entities: {},
        settings,
        assets: {},
        store: fakeStore({ watchface: 0 }),
      });
      return snapshot();
    });

  // Two instants inside the same minute. readTime() returns `time` as HH:MM:SS,
  // so a face that rendered it would differ here; without seconds the frames
  // must be pixel-identical. With the homeassistant source those seconds would
  // read :00 on every frame.
  assertSameFrame(
    renderAt('2024-06-15T10:34:05Z'),
    renderAt('2024-06-15T10:34:50Z'),
    'date/time face',
  );
});

test('the analogue watch face ticks with a non-zero second hand', () => {
  const settings = { time_source: 'system', timezone: 'Europe/Berlin' };
  const renderAt = (instant) =>
    withFrozenTime(instant, () => {
      clear();
      clock.render({
        action: '',
        entities: {},
        settings,
        assets: {},
        store: fakeStore({ watchface: 2 }),
      });
      return snapshot();
    });

  // 12:00:00 -> the minute hand points straight up.
  const atZero = renderAt('2024-06-15T10:00:00Z');
  // 12:00:30 -> the second hand has moved half a minute, so the pixels differ.
  const atThirty = renderAt('2024-06-15T10:00:30Z');

  assert.throws(
    () => assertSameFrame(atZero, atThirty, 'second hand'),
    'the second hand must change the drawing',
  );

  // The two instants share the same minute, so the difference is the second
  // hand only: a non-zero seconds value must actually change the drawing.
  assert.notDeepEqual(
    [...atZero].filter((v) => v !== 0).length,
    0,
    'the watch face drew nothing',
  );
});

test('the clock renders with the homeassistant source', () => {
  clear();
  clock.render({
    action: '',
    entities: {
      'sensor.time': { state: '09:41' },
      'sensor.date': { state: '2024-06-15' },
    },
    settings: {
      time_source: 'homeassistant',
      time_entity: 'sensor.time',
      date_entity: 'sensor.date',
    },
    assets: {},
    store: fakeStore({ watchface: 0 }),
  });
  assert.equal([...snapshot()].some((value) => value !== 0), true);
});

test('the clock draws a no-data message when the HA time source has no data', () => {
  clear();
  clock.render({
    action: '',
    entities: {},
    settings: {
      time_source: 'homeassistant',
      time_entity: 'sensor.time',
      date_entity: 'sensor.date',
    },
    assets: {},
    store: fakeStore({ watchface: 0 }),
    homeassistant: { configured: true, connected: true },
  });
  assert.equal([...snapshot()].some((value) => value !== 0), true);
});
