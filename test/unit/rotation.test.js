import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRotation } from '../../src/core/rotation.js';

// A manual scheduler so tests never wait on the wall clock. Timers are stored
// with their delay and fired on demand; `pending` reveals whether a timer is
// still scheduled.
function createScheduler() {
  let nextId = 1;
  const timers = new Map();

  return {
    setTimer(fn, delay) {
      const id = nextId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimer(id) {
      if (timers.delete(id)) this.cleared++;
    },
    cleared: 0,
    get count() {
      return timers.size;
    },
    delays() {
      return [...timers.values()].map((timer) => timer.delay);
    },
    fireNext() {
      const [id, timer] = timers.entries().next().value ?? [];
      if (id === undefined) return false;
      timers.delete(id);
      timer.fn();
      return true;
    },
  };
}

function setup({
  config,
  pages = ['gifs', 'clock', 'weather', 'temps'],
  page = 0,
} = {}) {
  const scheduler = createScheduler();
  const advances = [];
  const errors = [];
  let index = page;

  const rotation = createRotation({
    config,
    pageCount: () => pages.length,
    currentIndex: () => index,
    pageNameAt: (i) => pages[i] ?? null,
    advance: (step) => {
      advances.push(step);
      index = (((index + step) % pages.length) + pages.length) % pages.length;
    },
    log: { error: (message) => errors.push(message) },
    setTimer: (fn, delay) => scheduler.setTimer(fn, delay),
    clearTimer: (id) => scheduler.clearTimer(id),
  });

  return {
    rotation,
    scheduler,
    advances,
    errors,
    pages,
    setIndex(value) {
      index = value;
    },
    getIndex() {
      return index;
    },
  };
}

test('advances after the configured interval', async () => {
  const { rotation, scheduler, advances } = setup({
    config: { interval: 30000 },
  });

  rotation.start();
  assert.deepEqual(scheduler.delays(), [30000]);
  assert.equal(advances.length, 0);

  scheduler.fireNext();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(advances, [1]);
  // The rotation scheduled the next advance itself.
  assert.deepEqual(scheduler.delays(), [30000]);

  rotation.stop();
});

test('uses the per-page duration over the base interval', async () => {
  const { rotation, scheduler } = setup({
    config: { interval: 30000, durations: { clock: 15000 } },
    page: 1,
  });

  rotation.start();
  assert.deepEqual(scheduler.delays(), [15000]);
  rotation.stop();
});

test('a page without a duration falls back to the interval', async () => {
  const { rotation, scheduler } = setup({
    config: { interval: 30000, durations: { clock: 15000 } },
    page: 0,
  });

  rotation.start();
  assert.deepEqual(scheduler.delays(), [30000]);
  rotation.stop();
});

test('a manual change resets the timer so it does not fire early', async () => {
  const { rotation, scheduler, advances, setIndex } = setup({
    config: { interval: 60000 },
  });

  rotation.start();
  assert.deepEqual(scheduler.delays(), [60000]);

  // A manual change lands on the next page and restarts the countdown: the old
  // timer is cleared and exactly one fresh full-interval timer remains.
  setIndex(1);
  rotation.reset();
  assert.equal(scheduler.cleared, 1, 'the old timer was cleared');
  assert.deepEqual(scheduler.delays(), [60000], 'timer restarted');
  assert.equal(scheduler.count, 1);

  // Fire the new timer: the rotation advances from the manual page.
  scheduler.fireNext();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(advances, [1]);

  rotation.stop();
});

test('interval 0 never advances and schedules nothing', () => {
  const { rotation, scheduler, advances } = setup({ config: { interval: 0 } });

  rotation.start();
  assert.equal(scheduler.count, 0);
  assert.equal(advances.length, 0);
  assert.equal(rotation.status().enabled, false);
  rotation.stop();
});

test('only skips the pages it excludes', async () => {
  const { rotation, scheduler, advances, setIndex } = setup({
    config: { interval: 1000, only: ['clock', 'temps'] },
    pages: ['gifs', 'clock', 'weather', 'temps'],
    page: 0,
  });

  rotation.start();
  scheduler.fireNext();
  await new Promise((resolve) => setImmediate(resolve));
  // gifs -> clock is +1.
  assert.deepEqual(advances, [1]);

  setIndex(1);
  scheduler.fireNext();
  await new Promise((resolve) => setImmediate(resolve));
  // clock -> temps skips weather: +2.
  assert.deepEqual(advances, [1, 2]);

  rotation.stop();
});

test('an allowlist that matches nothing advances by one, not forever', async () => {
  const { rotation, scheduler, advances } = setup({
    config: { interval: 1000, only: ['does-not-exist'] },
  });

  rotation.start();
  scheduler.fireNext();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(advances, [1]);
  rotation.stop();
});

test('stop really stops: no timer is left running', () => {
  const { rotation, scheduler, advances } = setup({
    config: { interval: 1000 },
  });

  rotation.start();
  assert.equal(scheduler.count, 1);

  rotation.stop();
  assert.equal(scheduler.count, 0);

  // Firing after stop must not advance (nothing scheduled), and calling stop
  // again is harmless.
  assert.equal(scheduler.fireNext(), false);
  assert.equal(advances.length, 0);
  rotation.stop();
});

test('nextDelay reports the delay of the current page', () => {
  const { rotation } = setup({
    config: { interval: 5000, durations: { gifs: 9000 } },
    page: 0,
  });
  assert.equal(rotation.nextDelay(), 9000);
});
