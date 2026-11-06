// Hourly series helpers for the weather page's strip views. Pure: no canvas, no
// I/O, no store — the page turns the numbers here into pixels.

// Reads the first `count` hourly values from a DWD sensor's `data` attribute
// ([{ datetime, value }]). Returns null when there is nothing usable.
export function readHourly(entity, count = 12) {
  const data = entity?.attributes?.data;
  if (!Array.isArray(data)) return null;

  const points = [];
  for (const entry of data) {
    const time = new Date(entry?.datetime);
    const value = Number(entry?.value);
    if (Number.isNaN(time.getTime()) || !Number.isFinite(value)) continue;
    points.push({ time, value });
  }
  points.sort((a, b) => a.time - b.time);

  const window = points.slice(0, count);
  return window.length >= 2 ? window : null;
}

// Lowest and highest value of a series, for scaling and for the label.
export function range(points) {
  let min = Infinity;
  let max = -Infinity;
  for (const point of points) {
    if (point.value < min) min = point.value;
    if (point.value > max) max = point.value;
  }
  return { min, max };
}
