import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RAIN_THRESHOLD, readNowcast, headline } from '../../pages/weather/rain.js';

const TIMEZONE = 'Europe/Berlin';
// November: CET (UTC+1), so 20:00Z renders as 21:00.
const START = Date.UTC(2026, 10, 6, 20, 0, 0);

function series(values, stepMinutes = 5) {
  return {
    state: 'ok',
    attributes: {
      data: values.map((value, index) => ({
        datetime: new Date(START + index * stepMinutes * 60000).toISOString(),
        value,
      })),
    },
  };
}

function wet(length, value = 1.2) {
  return new Array(length).fill(value);
}

test('a dry window has no rain now, no start and no headline', () => {
  const nowcast = readNowcast(series(new Array(25).fill(0)));
  assert.equal(nowcast.rainsNow, false);
  assert.equal(nowcast.startsAt, null);
  assert.equal(nowcast.endsAt, null);
  assert.equal(headline(nowcast, TIMEZONE), null);
});

test('rain now ending at point 10 gives the end time in the configured zone', () => {
  const values = [...wet(10), ...new Array(15).fill(0)];
  const nowcast = readNowcast(series(values));
  assert.equal(nowcast.rainsNow, true);
  assert.equal(nowcast.endsAt.getTime(), START + 10 * 5 * 60000);
  assert.equal(nowcast.startsAt, null);
  // 20:00Z + 50 minutes = 20:50Z = 21:50 CET.
  assert.equal(headline(nowcast, TIMEZONE), 'REGEN BIS 21:50');
});

test('rain starting at point 5 reports when it starts', () => {
  const values = [...new Array(5).fill(0), ...wet(20)];
  const nowcast = readNowcast(series(values));
  assert.equal(nowcast.rainsNow, false);
  assert.equal(nowcast.startsAt.getTime(), START + 5 * 5 * 60000);
  assert.equal(nowcast.endsAt, null);
  // 20:25Z = 21:25 CET.
  assert.equal(headline(nowcast, TIMEZONE), 'REGEN AB 21:25');
});

test('rain from the first point to the end has no end and reads as 2H', () => {
  const nowcast = readNowcast(series(wet(25)));
  assert.equal(nowcast.rainsNow, true);
  assert.equal(nowcast.endsAt, null);
  assert.equal(headline(nowcast, TIMEZONE), 'REGEN 2H');
});

test('buckets hold 12 maxima over the 10-minute windows', () => {
  const values = new Array(25).fill(0);
  values[0] = 0.2;
  values[1] = 0.9;
  values[3] = 0.4;
  const nowcast = readNowcast(series(values));
  assert.equal(nowcast.buckets.length, 12);
  assert.equal(nowcast.buckets[0], 0.9);
  assert.equal(nowcast.buckets[1], 0.4);
  assert.equal(nowcast.buckets[2], 0);
  assert.equal(nowcast.buckets[11], 0);
  assert.equal(RAIN_THRESHOLD, 0.05);
});

test('a missing, empty or garbage series returns null without throwing', () => {
  assert.equal(readNowcast(undefined), null);
  assert.equal(readNowcast({}), null);
  assert.equal(readNowcast({ attributes: {} }), null);
  assert.equal(readNowcast({ attributes: { data: [] } }), null);
  assert.equal(readNowcast({ attributes: { data: 'nope' } }), null);
  assert.equal(
    readNowcast({
      attributes: {
        data: [
          { datetime: 'not a date', value: 1 },
          { datetime: '2026-11-06T20:00:00Z', value: 'garbage' },
          { datetime: null, value: null },
        ],
      },
    }),
    null,
  );
  assert.equal(
    readNowcast({
      attributes: { data: [{ datetime: '2026-11-06T20:00:00Z', value: 1 }] },
    }),
    null,
  );
  assert.equal(headline(null, TIMEZONE), null);
});
