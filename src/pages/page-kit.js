// definePage() — the contract every page uses. A page module calls it with its
// own import.meta.url (so the loader can find the page directory), a set of
// defaults for its settings block and, optionally, a setup and render function.

import { resolution, renderText } from '#core/canvas.js';

export function definePage(metaUrl, definition) {
  return Object.freeze({
    metaUrl,
    defaults: definition.defaults ?? {},
    requires: definition.requires ?? null,
    setup: definition.setup ?? null,
    render: definition.render ?? null,
    // A page that declares `backdrop: true` in config.yaml must implement this:
    // it draws a complete frame that the app composites under every page.
    backdrop: definition.backdrop ?? null,
  });
}

// Whether an entity currently carries a usable value. HA marks a missing value
// as 'unknown' or 'unavailable'; neither counts as present.
function hasValue(entity) {
  const state = entity?.state;
  return (
    state !== undefined &&
    state !== null &&
    state !== '' &&
    state !== 'unknown' &&
    state !== 'unavailable'
  );
}

// The single guard every page calls before it reads an entity, a date or an
// asset. Returns null when the page has everything it needs, otherwise a reason:
//   { kind: 'unconfigured' }
//   { kind: 'offline' }
//   { kind: 'missing-entity', entity: 'sensor.xyz' }
//
// Checks run in that order. "offline" only applies while no required entity has
// a value yet: a dropped connection must not blank the display while the last
// known values are still good. `required` is the list of entity ids the page
// cannot work without; the first one without a value is reported so the user
// sees exactly which id is wrong.
export function noDataReason({ homeassistant, entities = {}, required = [] } = {}) {
  if (!homeassistant?.configured) return { kind: 'unconfigured' };

  const present = required.filter((entity) => hasValue(entities[entity]));
  if (present.length === 0 && !homeassistant.connected) {
    return { kind: 'offline' };
  }

  const missing = required.find((entity) => !hasValue(entities[entity]));
  if (missing) return { kind: 'missing-entity', entity: missing };

  return null;
}

// Draws the message for a noDataReason() result: centred, wrapped and without
// any assets. A long entity id is drawn smaller rather than overflowing the
// 64x64 grid.
export function drawNoData(reason) {
  if (!reason) return;

  let text;
  let size = 8;
  if (reason.kind === 'unconfigured') text = 'No Home Assistant';
  else if (reason.kind === 'offline') text = 'Home Assistant offline';
  else if (reason.kind === 'missing-entity') {
    text = `Entity not found: ${reason.entity}`;
    size = reason.entity.length > 18 ? 6 : 8;
  } else return;

  renderText({
    text,
    x: resolution.x / 2,
    y: 20,
    align: 'center',
    size,
    color: '#fff',
    linebreak: resolution.x - 4,
  });
}
