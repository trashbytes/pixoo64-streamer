import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createControl } from '../../src/control/index.js';

function setup({
  triggers,
  debounce = 0,
  pageCount = 4,
  page = 0,
  onBackdrop = null,
} = {}) {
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
    onBackdrop,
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

// A turn on the ZHA knob reports the gesture and its direction in two separate
// attributes: `event_type: brightness_step` plus `direction: up|down`.
function knobTurn(id, direction, ts = 1) {
  return entity(id, 'unknown', ts, { event_type: 'brightness_step', direction });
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

// D1: the debounce window belongs to the input source, not to a trigger index.
// One physical gesture can arrive as several triggers (a burst of different
// gestures from one device), and the legacy code collapsed that into a single
// action with one timestamp per input.
test('D1: two state triggers on one entity share one debounce window', async () => {
  const { control, state } = setup({
    debounce: 60_000,
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select', on: 'any' },
      { type: 'state', entity: 'sensor.knob', to: ['double'], action: 'switch', on: 'any' },
    ],
  });

  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, 'select');

  // The second trigger is on the same entity: it must be suppressed inside the
  // window even though its own index never fired before.
  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'double', 2) });
  assert.equal(state.action, '');
});

test('D1: the shared window expires and the second trigger then fires', async () => {
  const { control, state } = setup({
    debounce: 5,
    triggers: [
      { type: 'state', entity: 'sensor.knob', to: ['single'], action: 'select', on: 'any' },
      { type: 'state', entity: 'sensor.knob', to: ['double'], action: 'switch', on: 'any' },
    ],
  });

  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'single') });
  assert.equal(state.action, 'select');

  await new Promise((resolve) => setTimeout(resolve, 15));
  state.action = '';
  await control.handleEntities({ 'sensor.knob': entity('sensor.knob', 'double', 2) });
  assert.equal(state.action, 'switch');
});

test('D1: triggers on different entities do not share a debounce window', async () => {
  const { control, state } = setup({
    debounce: 60_000,
    triggers: [
      { type: 'state', entity: 'sensor.knob_a', to: ['single'], action: 'select', on: 'any' },
      { type: 'state', entity: 'sensor.knob_b', to: ['single'], action: 'switch', on: 'any' },
    ],
  });

  await control.handleEntities({ 'sensor.knob_a': entity('sensor.knob_a', 'single') });
  assert.equal(state.action, 'select');

  state.action = '';
  await control.handleEntities({ 'sensor.knob_b': entity('sensor.knob_b', 'single') });
  assert.equal(state.action, 'switch');
});

test('D1: event triggers are debounced per event type', async () => {
  const { control, state } = setup({
    debounce: 60_000,
    triggers: [
      { type: 'event', event_type: 'go_next', action: 'select' },
      { type: 'event', event_type: 'go_next', action: 'switch' },
    ],
  });

  await control.handleEvent({ event_type: 'go_next', data: {} });
  assert.equal(state.action, 'select');

  // Same event type: suppressed by the window even though it is another index.
  state.action = '';
  await control.handleEvent({ event_type: 'go_next', data: {} });
  assert.equal(state.action, '');
});

test('D1: a different event type is not blocked by another type window', async () => {
  const { control, state } = setup({
    debounce: 60_000,
    triggers: [
      { type: 'event', event_type: 'go_next', action: 'select' },
      { type: 'event', event_type: 'go_other', action: 'switch' },
    ],
  });

  await control.handleEvent({ event_type: 'go_next', data: {} });
  assert.equal(state.action, 'select');

  state.action = '';
  await control.handleEvent({ event_type: 'go_other', data: {} });
  assert.equal(state.action, 'switch');
});

// D2: `attributes` narrows the gesture with a second attribute.
test('D2: attributes match narrows a gesture (hit)', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['brightness_step'],
        attributes: { direction: 'up' },
        action: 'right',
      },
    ],
  });

  await control.handleEntities({
    'event.knob_1_pixoo_action': knobTurn('event.knob_1_pixoo_action', 'up'),
  });
  assert.equal(state.action, '');
  state.action = '';
  await control.handleEntities({
    'event.knob_1_pixoo_action': knobTurn('event.knob_1_pixoo_action', 'up', 2),
  });
  assert.equal(state.action, 'right');
});

test('D2: attributes miss does not fire', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['brightness_step'],
        attributes: { direction: 'up' },
        action: 'right',
      },
    ],
  });

  await control.handleEntities({
    'event.knob_1_pixoo_action': knobTurn('event.knob_1_pixoo_action', 'down'),
  });
  state.action = '';
  await control.handleEntities({
    'event.knob_1_pixoo_action': knobTurn('event.knob_1_pixoo_action', 'down', 2),
  });
  assert.equal(state.action, '');
});

test('D2: a missing listed attribute never matches', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['brightness_step'],
        attributes: { direction: 'up' },
        action: 'right',
      },
    ],
  });

  // Same gesture, no `direction` attribute at all.
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'brightness_step'),
  });
  state.action = '';
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity('event.knob_1_pixoo_action', 'brightness_step', 2),
  });
  assert.equal(state.action, '');
});

test('D2: attributes match recursively on nested values', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'sensor.knob',
        to: ['single'],
        attributes: { meta: { zone: 'kitchen' }, kind: 'turn' },
        action: 'select',
      },
    ],
  });

  await control.handleEntities({
    'sensor.knob': entity('sensor.knob', 'single', 1, {
      meta: { zone: 'kitchen', extra: 1 },
      kind: 'turn',
    }),
  });
  assert.equal(state.action, '');
  state.action = '';
  await control.handleEntities({
    'sensor.knob': entity('sensor.knob', 'single', 2, {
      meta: { zone: 'kitchen', extra: 2 },
      kind: 'turn',
    }),
  });
  assert.equal(state.action, 'select');

  state.action = '';
  await control.handleEntities({
    'sensor.knob': entity('sensor.knob', 'single', 3, {
      meta: { zone: 'hall' },
      kind: 'turn',
    }),
  });
  assert.equal(state.action, '');
});

test('D2: a trigger without attributes still fires for every value', async () => {
  const { control, state } = setup({
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['brightness_step'],
        action: 'right',
      },
    ],
  });

  await control.handleEntities({
    'event.knob_1_pixoo_action': knobTurn('event.knob_1_pixoo_action', 'up'),
  });
  assert.equal(state.action, '');
  state.action = '';
  await control.handleEntities({
    'event.knob_1_pixoo_action': knobTurn('event.knob_1_pixoo_action', 'down', 2),
  });
  assert.equal(state.action, 'right');
});

// Regression: the page triggers matched the legacy joined event names
// ('color_temperature_step_up'), which the event entity never reports — a turn
// carried the direction in an attribute and the page never changed.
test('a colour-temperature turn switches the page in both directions', async () => {
  const { control, db } = setup({
    pageCount: 6,
    page: 2,
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['color_temperature_step'],
        attributes: { direction: 'up' },
        action: 'prev_page',
      },
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['color_temperature_step'],
        attributes: { direction: 'down' },
        action: 'next_page',
      },
    ],
  });

  const turn = (direction, ts) => ({
    'event.knob_1_pixoo_action': entity('event.knob_1_pixoo_action', 'unknown', ts, {
      event_type: 'color_temperature_step',
      direction,
    }),
  });

  // First sighting is a baseline (D2), so the first turn only teaches the value.
  await control.handleEntities(turn('down', 1));
  assert.equal(db.data.page, 2);

  await control.handleEntities(turn('down', 2));
  assert.equal(db.data.page, 3, 'down turns one page forward');

  await control.handleEntities(turn('up', 3));
  assert.equal(db.data.page, 2, 'up turns one page back');

  // Without the direction attribute the turn is not this gesture.
  await control.handleEntities(
    {
      'event.knob_1_pixoo_action': entity('event.knob_1_pixoo_action', 'unknown', 4, {
        event_type: 'color_temperature_step',
      }),
    },
  );
  assert.equal(db.data.page, 2);
});

test('the backdrop action is global: it never reaches the page', async () => {
  let presses = 0;
  const { control, state } = setup({
    onBackdrop: () => {
      presses += 1;
    },
    triggers: [
      {
        type: 'state',
        entity: 'event.knob_1_pixoo_action',
        attribute: 'event_type',
        to: ['hue_stop'],
        action: 'backdrop',
      },
    ],
  });

  // The first sighting of a value is a baseline (D2), so the gesture has to
  // arrive twice: once to learn it and once to fire.
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity(
      'event.knob_1_pixoo_action',
      'hue_stop',
      1,
    ),
  });
  await control.handleEntities({
    'event.knob_1_pixoo_action': eventEntity(
      'event.knob_1_pixoo_action',
      'hue_stop',
      2,
    ),
  });

  assert.equal(presses, 1);
  assert.equal(state.action, '');
});
