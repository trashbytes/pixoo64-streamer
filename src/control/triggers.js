// Trigger matching. A trigger is a plain object from config.yaml; these
// helpers decide whether a given Home Assistant update fires it.

function toList(value) {
  if (value === undefined || value === null) return null;
  return Array.isArray(value) ? value : [value];
}

// Subset match used by event `data` and by the state trigger's `attributes`.
// Every listed key must equal the target's value; nested objects are matched
// recursively. A missing key never matches.
function isSubset(data, expected) {
  if (!expected) return true;
  return Object.entries(expected).every(([key, value]) => {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      return isSubset(data?.[key] ?? {}, value);
    }
    return data?.[key] === value;
  });
}

function matchesValue(list, value) {
  if (list === null) return true;
  return list.includes(value);
}

// The value a state trigger matches against. With no `attribute` that is the
// entity state; with one it is the named attribute. A missing attribute value
// (undefined) never matches, so callers can treat undefined as "no value".
function currentValue(trigger, entity) {
  if (trigger.attribute) return entity.attributes?.[trigger.attribute];
  return entity.state;
}

function previousValue(trigger, previous) {
  if (trigger.attribute) return previous?.attributes?.[trigger.attribute];
  return previous?.state;
}

// State triggers fire on a state change. With on: 'change' (default) the
// entity's state or its last_changed/last_updated timestamp must have moved
// since the previous update. on: 'any' fires on every update.
export function matchStateTrigger(trigger, entity, previous) {
  if (!entity) return null;

  const value = currentValue(trigger, entity);
  if (value === undefined) return null;

  // `attributes` narrows a gesture that lives in one attribute (`event_type`)
  // with a second attribute (`direction`). A missing listed attribute never
  // matches, exactly like the `attribute` key itself.
  if (trigger.attributes && !isSubset(entity.attributes ?? {}, trigger.attributes)) {
    return null;
  }

  const to = toList(trigger.to);
  if (!matchesValue(to, value)) return null;

  const from = toList(trigger.from);
  if (from !== null) {
    if (!matchesValue(from, previousValue(trigger, previous))) return null;
  }

  if ((trigger.on ?? 'change') === 'any') {
    return value;
  }

  // on: 'change' treats the first sighting of an entity as a baseline: the
  // caller still stores the snapshot, but nothing fires until a later update
  // actually moves the state or a timestamp. Without this a fresh start (or a
  // reconnect) replays the entity's current value as if it had just changed.
  if (!previous) return null;

  const changed =
    previous.state !== entity.state ||
    previous.last_changed !== entity.last_changed ||
    previous.last_updated !== entity.last_updated;
  return changed ? value : null;
}

export function matchEventTrigger(trigger, event) {
  if (event.event_type !== trigger.event_type) return null;
  if (!isSubset(event.data ?? {}, trigger.data)) return null;
  return trigger.event_type;
}
