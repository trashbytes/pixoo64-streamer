import test from 'node:test';
import assert from 'node:assert/strict';
import { readHourly, range } from '../../pages/weather/temp.js';

const START = Date.parse('2026-11-06T22:00:00Z');

function series(values) {
  return {
    attributes: {
      data: values.map((value, i) => ({
        datetime: new Date(START + i * 3600000).toISOString(),
        value,
      })),
    },
  };
}

test('reads the first hours of the series, sorted by time', () => {
  const entity = series([1, 2, 3, 4, 5]);
  entity.attributes.data.reverse();
  const points = readHourly(entity, 3);
  assert.equal(points.length, 3);
  assert.deepEqual(points.map((p) => p.value), [1, 2, 3]);
  assert.deepEqual(range(points), { min: 1, max: 3 });
});

test('a missing, short or unusable series returns null without throwing', () => {
  assert.equal(readHourly(undefined), null);
  assert.equal(readHourly({ attributes: {} }), null);
  assert.equal(readHourly({ attributes: { data: [] } }), null);
  assert.equal(readHourly(series([4])), null);
  const garbage = {
    attributes: {
      data: [
        { datetime: 'not a date', value: 3 },
        { datetime: new Date(START).toISOString(), value: 'x' },
      ],
    },
  };
  assert.equal(readHourly(garbage), null);
});
