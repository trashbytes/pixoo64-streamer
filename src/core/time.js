// The single place that reads wall-clock time. Both the clock page and (later)
// the display schedule go through here, so a page's timezone setting is honoured
// instead of the container's TZ. Nothing here depends on HA being configured.

const PROCESS_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

// Calendar math for one instant, evaluated in a named zone. Never reads the
// container's TZ unless `timezone` is absent. Returns null for an
// unknown/invalid timezone rather than throwing.
export function zonedParts(timezone, date = new Date()) {
  const zone = timezone || PROCESS_TIMEZONE;
  if (!zone) return null;

  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
  } catch {
    // An unknown timezone makes Intl throw a RangeError; treat it as "no data".
    return null;
  }

  const value = (type) => parts.find((part) => part.type === type)?.value;
  const hours = Number(value('hour'));
  const minutes = Number(value('minute'));
  const seconds = Number(value('second'));
  const year = value('year');
  const month = value('month');
  const day = value('day');

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds) ||
    !year ||
    !month ||
    !day
  ) {
    return null;
  }

  const pad = (n) => String(n).padStart(2, '0');
  return {
    time: `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`,
    date: `${year}-${month}-${day}`,
    hours,
    minutes,
    seconds,
  };
}

// Reads a usable wall-clock time for a page. `settings.time_source` selects the
// source; anything that cannot produce a value returns null, and callers treat
// null as "no data".
export function readTime({ settings = {}, entities = {} } = {}) {
  const source = settings.time_source ?? 'system';

  if (source === 'homeassistant') {
    const timeState = entities[settings.time_entity]?.state;
    const dateState = entities[settings.date_entity]?.state;
    if (!isUsable(timeState) || !isUsable(dateState)) return null;

    // An HA sensor.time is HH:MM, so there are no seconds to be had.
    const [hours, minutes] = String(timeState)
      .split(':')
      .map((part) => Number(part));
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;

    const pad = (n) => String(n).padStart(2, '0');
    return {
      time: `${pad(hours)}:${pad(minutes)}:00`,
      date: String(dateState),
      hours,
      minutes,
      seconds: 0,
    };
  }

  return zonedParts(settings.timezone);
}

// HA marks an entity with no value as 'unknown' or 'unavailable'; neither is a
// usable clock reading.
function isUsable(state) {
  return (
    state !== undefined &&
    state !== null &&
    state !== '' &&
    state !== 'unknown' &&
    state !== 'unavailable'
  );
}
