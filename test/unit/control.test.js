import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createControl } from '../../src/control/index.js';

function setup({ triggers, debounce = 0, pageCount = 4, page = 0 } = {}) {
  const writes = [];
  const db = {
    data: { page, pages: {} },
    async write() {
      writes.push(JSON.parse(JSON.stringify(db.data)));
    },
  };
  const state = { entities: {}, action: '' };
  const control = createControl({
    config: { control: { debounce, triggers } },
    db,
    state,
    pageCount: () => pageCount,
  });
  return { control, db, state, writes };
}

function entity(id, value, ts = 1, attributes = {}) {
  return {
    entity_id: id,
    state: value,
    attributes,
    last_changed: `2026-01-01T00:00:0${ts}.000Z`,
    last_updated: `2026-01-01T00:00:0${ts}.000Z`,
  };
}

// A modern ZHA event entity: its state stays `unknown`; the pressed action
// lives in `attributes.event_type`.
function eventEntity(id, eventType, ts = 1) {
  return entity(id, 'unknown', ts, { event_type: eventType });
}

test('state trigger matches a to list', async () => {
  const { control, state } = setup({
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['single', 'toggle'], action: 'select' },
    ],
  });
  // The first sighting is a baseline; the match happens on the next change.
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'idle') });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'toggle', 2) });
  assert.equal(state.action, 'select');
});

test('state trigger honours from', async () => {
  const { control, state } = setup({
    triggers: [
      { type: 'state', entity: 'sensor.knob', from: ['idle'], to: ['single'], action: 'select' },
    ],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'idle') });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single', 2) });
  assert.equal(state.action, 'select');
});

test('on: change ignores an update without a timestamp move', async () => {
  const { control, state } = setup({
    triggers: [{ type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select' }],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, '');
});

test('on: any fires even when nothing changed', async () => {
  const { control, state } = setup({
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select', on: 'any' },
    ],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, 'select');
});

// The first sighting of an entity is a baseline with the default `on: change`:
// a fresh start (or a reconnect) must not replay the current value as a change.
test('on: change does not fire on the first sighting', async () => {
  const { control, state } = setup({
    triggers: [{ type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select' }],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, '');
});

// ...but the snapshot is still stored, so the next real change matches.
test('on: change fires on a real change after the baseline', async () => {
  const { control, state } = setup({
    triggers: [{ type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select' }],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'idle') });
  assert.equal(state.action, '');

  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single', 2) });
  assert.equal(state.action, 'select');
});

test('on: any fires on the first sighting', async () => {
  const { control, state } = setup({
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select', on: 'any' },
    ],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, 'select');
});

// `from:` keeps its meaning with the baseline rule: the first sighting cannot
// match a `from` because there is no previous value yet, and the change after
// the baseline is compared against the stored one.
test('from still matches a change after the baseline', async () => {
  const { control, state } = setup({
    triggers: [
      { type: 'state', entity: 'sensor.knob', from: ['idle'], to: ['single'], action: 'select' },
    ],
  });
  // First sighting: baseline, no fire even though `to` matches.
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, '');

  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'idle', 2) });
  assert.equal(state.action, '');

  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single', 3) });
  assert.equal(state.action, 'select');
});

// A reconnect re-delivers the same snapshot. The stored baseline must survive
// so the unchanged snapshot does not fire.
test('on: change does not fire when a reconnect re-delivers the same snapshot', async () => {
  const { control, state } = setup({
    triggers: [{ type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select' }],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, '');

  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, '');
});

test('global debounce suppresses rapid repeats', async () => {
  const { control, state } = setup({
    debounce: 60_000,
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select', on: 'any' },
    ],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, 'select');
  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, '');
});

test('per-trigger debounce overrides the global default', async () => {
  const { control, state } = setup({
    debounce: 60_000,
    triggers: [
      {
        type: 'state',
        entity: 'sensor.knob',
        to: ['single'],
        action: 'select',
        on: 'any',
        debounce: 0,
      },
    ],
  });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, 'select');
});

test('page shift moves and wraps the page index', async () => {
  const { control, db } = setup({
    page: 0,
    pageCount: 4,
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['next'], action: 'switch', page: 1 },
    ],
  });
  // Baseline first; the page only shifts on a real change.
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'idle') });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'next', 2) });
  assert.equal(db.data.page, 1);

  db.data.page = 3;
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'idle', 3) });
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'next', 4) });
  assert.equal(db.data.page, 0);
});

test('next_page and prev_page move the page from a state trigger', async () => {
  const { control, db } = setup({
    page: 0,
    pageCount: 4,
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['next'], action: 'next_page', on: 'any' },
      { type: 'state', entity: 'sensor.knob', to: ['prev'], action: 'prev_page', on: 'any' },
    ],
  });

  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'next') });
  assert.equal(db.data.page, 1);

  db.data.page = 3;
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'next', 2) });
  assert.equal(db.data.page, 0);

  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'prev', 3) });
  assert.equal(db.data.page, 3);
});

test('right and left are handed to the page and do not move the page', async () => {
  const { control, db, state } = setup({
    page: 0,
    pageCount: 4,
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['right'], action: 'right', on: 'any' },
      { type: 'state', entity: 'sensor.knob', to: ['left'], action: 'left', on: 'any' },
    ],
  });

  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'right') });
  assert.equal(state.action, 'right');
  assert.equal(db.data.page, 0);

  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'left', 2) });
  assert.equal(state.action, 'left');
  assert.equal(db.data.page, 0);
});

test('attribute trigger fires on every update, including a repeated value', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['single'],
        action: 'select',
      },
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['rotate_right'],
        action: 'right',
      },
    ],
  });

  // The first sighting is a baseline: `single` matches `to`, but nothing fires.
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'single'),
  });
  assert.equal(state.action, '');

  state.action = '';
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'rotate_right', 2),
  });
  assert.equal(state.action, 'right');

  // The attribute returns to `single`; last_updated moves, so it fires again.
  state.action = '';
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'single', 3),
  });
  assert.equal(state.action, 'select');
});

test('attribute value outside the to list does not fire', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['single'],
        action: 'select',
      },
    ],
  });
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'hold'),
  });
  assert.equal(state.action, '');
});

test('from compares against the previous attribute value', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        from: ['single'],
        to: ['rotate_right'],
        action: 'right',
      },
    ],
  });

  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'rotate_right'),
  });
  assert.equal(state.action, '');

  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'single', 2),
  });
  assert.equal(state.action, '');

  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'rotate_right', 3),
  });
  assert.equal(state.action, 'right');
});

test('a missing attribute does not fire and does not throw', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'sensor.knob',
        attribute: 'event_type',
        to: ['single'],
        action: 'select',
      },
    ],
  });

  await assert.doesNotReject(
    control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') }),
  );
  assert.equal(state.action, '');
});

test('event trigger with and without a data match', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'event',
        event_type: 'zwave_js_value_notification',
        data: { node_id: 5, value: 'KeyPressed2x' },
        action: 'next_page',
      },
      {
        type: 'event',
        event_type: 'mobile_app_notification_action',
        action: 'select',
      },
    ],
  });

  await control.handleEvent({
    event_type: 'zwave_js_value_notification',
    data: { node_id: 5, value: 'KeyPressed2x' },
  });
  assert.equal(state.action, '');

  await control.handleEvent({
    event_type: 'zwave_js_value_notification',
    data: { node_id: 6, value: 'KeyPressed2x' },
  });
  assert.equal(state.action, '');

  await control.handleEvent({ event_type: 'mobile_app_notification_action', data: {} });
  assert.equal(state.action, 'select');
});

test('next_page and prev_page move the page from an event trigger', async () => {
  const { control, db } = setup({
    page: 0,
    pageCount: 4,
    triggers: [
      { type: 'event', event_type: 'go_next', action: 'next_page' },
      { type: 'event', event_type: 'go_prev', action: 'prev_page' },
    ],
  });
  await control.handleEvent({ event_type: 'go_next', data: {} });
  assert.equal(db.data.page, 1);
  await control.handleEvent({ event_type: 'go_prev', data: {} });
  assert.equal(db.data.page, 0);
  await control.handleEvent({ event_type: 'go_prev', data: {} });
  assert.equal(db.data.page, 3);
});

test('a page action is handed over exactly once', async () => {
  const { control, state } = setup({
    triggers: [{ type: 'event', event_type: 'pick', action: 'select' }],
  });
  await control.handleEvent({ event_type: 'pick', data: {} });
  assert.equal(state.action, 'select');

  // The render loop consumes it; nothing re-fires on its own.
  state.action = '';
  await control.handleEvent({ event_type: 'other', data: {} });
  assert.equal(state.action, '');
});

// A1 regression: three state triggers on the same entity. A single update must
// fire exactly the matching trigger, even though the first trigger does not
// match. With the old code the first trigger overwrote the previous snapshot
// and blocked the rest.
test('A1 regression: every trigger on one entity sees the same change', async () => {
  const { control, state, db } = setup({
    debounce: 0,
    page: 0,
    pageCount: 4,
    triggers: [
      { type: 'state', entity: 'sensor.knob_1_pixoo_action', to: ['single', 'toggle'], action: 'select' },
      { type: 'state', entity: 'sensor.knob_1_pixoo_action', to: ['rotate_right', 'brightness_step_up'], action: 'right' },
      { type: 'state', entity: 'sensor.knob_1_pixoo_action', to: ['rotate_left', 'brightness_step_down'], action: 'left' },
    ],
  });

  await control.handleEntities({
    'sensor.knob_1_pixoo_action': entity('sensor.knob_1_pixoo_action', 'idle'),
  });

  // rotate_right matches trigger 1, not trigger 0 (which used to poison it).
  await control.handleEntities({
    'sensor.knob_1_pixoo_action': entity('sensor.knob_1_pixoo_action', 'rotate_right', 2),
  });
  assert.equal(state.action, 'right');
  assert.equal(db.data.page, 0);

  state.action = '';
  await control.handleEntities({
    'sensor.knob_1_pixoo_action': entity('sensor.knob_1_pixoo_action', 'rotate_left', 3),
  });
  assert.equal(state.action, 'left');
});
