// controls.js — adapt this file to your own Home Assistant setup.
//
// This is the only place that knows how your input device is wired up: which
// entity reports actions, which states mean what, and which entity tells us
// whether the physical display should be driven. Everyone's HA is different,
// so edit freely.

import { db, state } from './state.js';

// Entity that reports the action of your input device (e.g. a rotary knob).
const CONTROL_ENTITY = 'sensor.knob_1_pixoo_action';

// Entity whose brightness decides whether the physical Pixoo is driven.
const PIXOO_LIGHT_ENTITY = 'light.pixoo_64_light';

// Debounce for input actions (ms): events closer together than this are ignored.
const INPUT_DEBOUNCE = 1000;

// Map Home Assistant action states to internal actions. The optional `page`
// property additionally shifts the current page (positive = forward).
const ACTIONS = {
  single: { action: 'select' },
  toggle: { action: 'select' },
  rotate_right: { action: 'right' },
  brightness_step_up: { action: 'right' },
  rotate_left: { action: 'left' },
  brightness_step_down: { action: 'left' },
  color_temperature_step_up: { action: 'switch', page: -1 },
  color_temperature_step_down: { action: 'switch', page: 1 },
};

let lastInput = 0;

// Called on every Home Assistant state update.
export function handleEntities(entities) {
  var now = Date.now();
  if (now - lastInput <= INPUT_DEBOUNCE) {
    return;
  }
  var mapping = ACTIONS[entities[CONTROL_ENTITY]?.state];
  if (!mapping) {
    return;
  }
  lastInput = now;
  state.lastAction = mapping.action;
  if (mapping.page) {
    db.update((data) => {
      data.pager += mapping.page;
    });
  }
}

// Whether the physical Pixoo should be driven right now.
export function isDisplayActive(entities) {
  return entities[PIXOO_LIGHT_ENTITY]?.attributes?.brightness == 255;
}
