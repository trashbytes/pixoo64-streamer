// DWD rain nowcast helpers for the weather page. Pure: no canvas, no I/O, no
// store — the page turns the numbers here into pixels.

export const RAIN_THRESHOLD = 0.05; // mm/h; below this the radar counts as dry

const BUCKET_COUNT = 12;
const BUCKET_MS = 10 * 60 * 1000;

// Formats a Date as HH:MM in the configured zone. The container usually runs
// UTC, so the zone must never come from the process.
function formatTime(date, timezone) {
  return date.toLocaleTimeString('de-DE', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function readPoints(entity) {
  const data = entity?.attributes?.data;
  if (!Array.isArray(data)) return [];

  const points = [];
  for (const entry of data) {
    const time = new Date(entry?.datetime);
    const mm = Number(entry?.value);
    if (Number.isNaN(time.getTime()) || !Number.isFinite(mm)) continue;
    points.push({ time, mm });
  }
  points.sort((a, b) => a.time - b.time);
  return points;
}

function bucketize(points) {
  const buckets = new Array(BUCKET_COUNT).fill(0);
  const start = points[0].time.getTime();
  for (const point of points) {
    const index = Math.floor((point.time.getTime() - start) / BUCKET_MS);
    if (index < 0 || index >= BUCKET_COUNT) continue;
    buckets[index] = Math.max(buckets[index], point.mm);
  }
  return buckets;
}

// Returns null when there is no usable series (missing entity, no array, fewer
// than two points, every entry unusable). Never throws.
export function readNowcast(entity) {
  const points = readPoints(entity);
  if (points.length < 2) return null;

  const isWet = (point) => point.mm >= RAIN_THRESHOLD;
  const rainsNow = isWet(points[0]);

  let startsAt = null;
  let endsAt = null;
  if (rainsNow) {
    const firstDry = points.find((point) => !isWet(point));
    endsAt = firstDry ? firstDry.time : null;
  } else {
    const firstWet = points.find(isWet);
    startsAt = firstWet ? firstWet.time : null;
  }

  return { points, buckets: bucketize(points), rainsNow, startsAt, endsAt };
}

// The timing tail for the strip's label row, or null when there is no time to
// show (dry window, or rain that runs past the end of the nowcast). German copy
// on purpose: it is what the household reads.
export function timingLabel(nowcast, timezone) {
  if (!nowcast) return null;
  if (nowcast.rainsNow) {
    return nowcast.endsAt ? `BIS ${formatTime(nowcast.endsAt, timezone)}` : null;
  }
  return nowcast.startsAt ? `AB ${formatTime(nowcast.startsAt, timezone)}` : null;
}
