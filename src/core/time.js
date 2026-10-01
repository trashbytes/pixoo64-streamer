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

// The minute of the day (0..1439) in a named zone, or null when the zone is
// unknown. Goes through zonedParts so the configured zone decides, never the
// container's TZ.
export function minutesOfDay(timezone, date = new Date()) {
  const parts = zonedParts(timezone, date);
  if (!parts) return null;
  return parts.hours * 60 + parts.minutes;
}

// Parses an "HH:MM" window bound into minutes of the day. Returns null for a
// malformed value, so a bad window never silently matches.
function parseBound(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

// Tests whether an instant falls inside a daily time window. `from` is
// inclusive, `to` is exclusive; `from` later than `to` wraps over midnight and
// `from === to` is a 24-hour window (always active). Returns false for a bad
// timezone or a malformed window rather than throwing.
export function isWithinWindow({ from, to, timezone } = {}, date = new Date()) {
  const start = parseBound(from);
  const end = parseBound(to);
  if (start === null || end === null) return false;

  const now = minutesOfDay(timezone, date);
  if (now === null) return false;

  if (start === end) return true;
  if (start < end) return now >= start && now < end;
  // Wrap over midnight: e.g. 22:00-06:00.
  return now >= start || now < end;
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
