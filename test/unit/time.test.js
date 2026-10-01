import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonedParts, readTime } from '#core/time.js';

const PROCESS_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

test('zonedParts formats a fixed instant in the requested zone', () => {
  const instant = new Date('2024-06-15T12:00:00Z');
  const berlin = zonedParts('Europe/Berlin', instant);
  const utc = zonedParts('UTC', instant);

  assert.deepEqual(berlin, {
    time: '14:00:00',
    date: '2024-06-15',
    hours: 14,
    minutes: 0,
    seconds: 0,
  });
  assert.deepEqual(utc, {
    time: '12:00:00',
    date: '2024-06-15',
    hours: 12,
    minutes: 0,
    seconds: 0,
  });
});

test('zonedParts differs by the zone offset in summer and winter', () => {
  const summer = new Date('2024-06-15T12:00:00Z');
  const winter = new Date('2024-01-15T12:00:00Z');

  // Central European Time is UTC+2 in summer and UTC+1 in winter.
  assert.equal(zonedParts('Europe/Berlin', summer).hours, 14);
  assert.equal(zonedParts('Europe/Berlin', winter).hours, 13);
});

test('zonedParts follows the DST transitions in both directions', () => {
  // Just before the spring-forward instant Berlin is still UTC+1 ...
  assert.deepEqual(
    zonedParts('Europe/Berlin', new Date('2024-03-31T00:30:00Z')),
    {
      time: '01:30:00',
      date: '2024-03-31',
      hours: 1,
      minutes: 30,
      seconds: 0,
    },
  );
  // ... and just after it the clocks have jumped to UTC+2.
  assert.equal(
    zonedParts('Europe/Berlin', new Date('2024-03-31T01:30:00Z')).hours,
    3,
  );

  // Just before the fall-back instant Berlin is still UTC+2 ...
  assert.equal(
    zonedParts('Europe/Berlin', new Date('2024-10-27T00:30:00Z')).hours,
    2,
  );
  // ... and just after it the clocks have dropped back to UTC+1.
  assert.equal(
    zonedParts('Europe/Berlin', new Date('2024-10-27T01:30:00Z')).hours,
    2,
  );
});

test('zonedParts reports midnight as 00:00:00, not 24:00:00', () => {
  const parts = zonedParts('Europe/Berlin', new Date('2024-06-14T22:00:00Z'));
  assert.equal(parts.time, '00:00:00');
  assert.equal(parts.hours, 0);
  assert.equal(parts.date, '2024-06-15');
});

test('zonedParts returns null for an unknown timezone', () => {
  assert.equal(zonedParts('Not/AZone', new Date('2024-06-15T12:00:00Z')), null);
});

test('zonedParts falls back to the process zone when timezone is absent', () => {
  const instant = new Date('2024-06-15T12:00:00Z');
  assert.deepEqual(zonedParts('', instant), zonedParts(PROCESS_TIMEZONE, instant));
  assert.deepEqual(zonedParts(undefined, instant), zonedParts(PROCESS_TIMEZONE, instant));
});

test('readTime defaults to the system source', () => {
  const parts = readTime({ settings: {}, entities: {} });
  assert.ok(parts);
  assert.equal(parts.time.length, 8);
  assert.equal(typeof parts.seconds, 'number');
});

test('readTime with the system source yields real seconds', () => {
  const parts = readTime({
    settings: { time_source: 'system', timezone: 'Europe/Berlin' },
    entities: {},
  });
  assert.ok(parts.seconds >= 0 && parts.seconds < 60);
  assert.match(parts.time, /^\d{2}:\d{2}:\d{2}$/);
});

test('readTime with the homeassistant source reads the entities', () => {
  const parts = readTime({
    settings: {
      time_source: 'homeassistant',
      time_entity: 'sensor.time',
      date_entity: 'sensor.date',
    },
    entities: {
      'sensor.time': { state: '09:41' },
      'sensor.date': { state: '2024-06-15' },
    },
  });
  assert.deepEqual(parts, {
    time: '09:41:00',
    date: '2024-06-15',
    hours: 9,
    minutes: 41,
    seconds: 0,
  });
});

test('readTime with the homeassistant source returns null without the time entity', () => {
  assert.equal(
    readTime({
      settings: {
        time_source: 'homeassistant',
        time_entity: 'sensor.time',
        date_entity: 'sensor.date',
      },
      entities: { 'sensor.date': { state: '2024-06-15' } },
    }),
    null,
  );
});

test('readTime with the homeassistant source returns null without the date entity', () => {
  assert.equal(
    readTime({
      settings: {
        time_source: 'homeassistant',
        time_entity: 'sensor.time',
        date_entity: 'sensor.date',
      },
      entities: { 'sensor.time': { state: '09:41' } },
    }),
    null,
  );
});

test('readTime treats unknown/unavailable entity states as no data', () => {
  const settings = {
    time_source: 'homeassistant',
    time_entity: 'sensor.time',
    date_entity: 'sensor.date',
  };
  assert.equal(
    readTime({
      settings,
      entities: {
        'sensor.time': { state: 'unknown' },
        'sensor.date': { state: '2024-06-15' },
      },
    }),
    null,
  );
  assert.equal(
    readTime({
      settings,
      entities: {
        'sensor.time': { state: '09:41' },
        'sensor.date': { state: 'unavailable' },
      },
    }),
    null,
  );
});
