// Trigger matching. A trigger is a plain object from config.yaml; these
// helpers decide whether a given Home Assistant update fires it.

function toList(value) {
  if (value === undefined || value === null) return null;
  return Array.isArray(value) ? value : [value];
}

function matchesValue(list, value) {
  if (list === null) return true;
  return list.includes(value);
}

// State triggers fire on a state change. With on: 'change' (default) the
// entity's state or its last_changed/last_updated timestamp must have moved
// since the previous update. on: 'any' fires on every update.
export function matchStateTrigger(trigger, entity, previous) {
  if (!entity) return null;

  const to = toList(trigger.to);
  if (!matchesValue(to, entity.state)) return null;

  const from = toList(trigger.from);
  if (from !== null) {
    const previousValue = previous?.state;
    if (!matchesValue(from, previousValue)) return null;
  }

  if ((trigger.on ?? 'change') === 'any') {
    return entity.state;
  }

  const changed =
    !previous ||
    previous.state !== entity.state ||
    previous.last_changed !== entity.last_changed ||
    previous.last_updated !== entity.last_updated;
  return changed ? entity.state : null;
}

function isSubset(data, expected) {
  if (!expected) return true;
  return Object.entries(expected).every(([key, value]) => {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      return isSubset(data?.[key] ?? {}, value);
    }
    return data?.[key] === value;
  });
}

export function matchEventTrigger(trigger, event) {
  if (event.event_type !== trigger.event_type) return null;
  if (!isSubset(event.data ?? {}, trigger.data)) return null;
  return trigger.event_type;
}
