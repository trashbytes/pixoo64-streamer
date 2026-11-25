#!/usr/bin/env node
// Measure a panel's real play rate from a screen recording of a ruler GIF.
//
//   node measure-recording.mjs recording.mp4 [--fps 25]
//
// Prints the measured sweep period: 1.000 s means the panel plays at nominal speed.
// The `--fps` value is only used to report the effective frame rate.
//
// Method, and why the other methods failed first:
//   - Counting distinct bar positions is noise-prone: a 5 fps GIF once "measured"
//     8.9 fps because a centroid drifts between capture frames.
//   - Fitting a slope over whole sweeps is biased low: the frames at each wrap
//     contain a teleport, which drags the fit (it reported 0.92x on a correct 1.0x).
//   - Counting wraps is honest but needs a robust wrap detector: the bar must be in
//     the right part of the panel and then in the left part one frame later. That is
//     what this does, and then it takes the MEDIAN inter-wrap interval, dropping
//     intervals that differ by more than 25% (a missed wrap doubles an interval).
//
// Validated against ground truth: rulers at 5/25/50 fps are read back as 1.00x from
// both 30 fps and 240 fps recordings.

import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const file = args[0];
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const nominal = Number(opt('fps', 0));

if (!file) {
  console.error('usage: node measure-recording.mjs <recording.mp4> [--fps N]');
  process.exit(1);
}

// Analysis resolution and the brightness floor that separates the bar from the room.
const W = 480;
const H = 640;
const TH = 190;

const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'stream=avg_frame_rate,nb_frames',
  '-show_entries', 'format=duration', '-of', 'json', file], { encoding: 'utf8' }));
const [num, den] = String(meta.streams?.[0]?.avg_frame_rate ?? '60/1').split('/').map(Number);
const captureFps = den ? num / den : 60;
const duration = Number(meta.format?.duration) || 0;

const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file,
  '-vf', `scale=${W}:${H}`, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
  { maxBuffer: 1.5 * 1024 ** 3, encoding: 'buffer' });
const fb = W * H;
const frames = Math.floor(raw.length / fb);
if (frames === 0) {
  console.error('measure: no frames decoded');
  process.exit(2);
}

// Panel box: the union of tall bright columns over the clip. A bar column is tall,
// the room is not, so this finds the panel without knowing where it is.
let x0 = W;
let x1 = -1;
for (let f = 0; f < frames; f += 3) {
  const off = f * fb;
  for (let x = 0; x < W; x++) {
    let count = 0;
    for (let y = 0; y < H; y++) if (raw[off + y * W + x] >= TH) count++;
    if (count < H * 0.15) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
  }
}
if (x1 < 0) {
  console.error('measure: no bar found — is the panel in frame and lit?');
  process.exit(3);
}
const span = x1 - x0;

// Bar centre per frame, measured only inside the panel box.
const pos = new Float64Array(frames).fill(NaN);
for (let f = 0; f < frames; f++) {
  const off = f * fb;
  let sumW = 0;
  let sumX = 0;
  for (let y = 0; y < H; y++) {
    for (let x = x0; x <= x1; x++) {
      const v = raw[off + y * W + x];
      if (v < TH) continue;
      sumW += v;
      sumX += v * x;
    }
  }
  if (sumW > 0) pos[f] = (sumX / sumW - x0) / span;
}

// A wrap: the last measurable position was on the right, the next measurable one is
// on the left. Intermediate frames may be unmeasurable — video compression dims a bar
// that sits right at the panel edge, and requiring adjacent frames misses the wrap
// entirely (that produced zero wraps on a correct 25 fps clip).
const wraps = [];
const wrapGaps = [];
let lastValid = -1;
for (let f = 0; f < frames; f++) {
  if (Number.isNaN(pos[f])) continue;
  if (lastValid >= 0 && pos[lastValid] > 0.6 && pos[f] < 0.4) {
    wraps.push(f);
    wrapGaps.push(f - lastValid);
  }
  lastValid = f;
}

const intervals = [];
for (let i = 1; i < wraps.length; i++) intervals.push((wraps[i] - wraps[i - 1]) / captureFps);

let kept = intervals;
let period = null;
if (intervals.length) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  // A missed wrap doubles an interval; those outliers must not skew the rate.
  kept = intervals.filter((v) => Math.abs(v - median) / median < 0.25).sort((a, b) => a - b);
  if (kept.length < 2) kept = sorted;
  period = kept[Math.floor(kept.length / 2)];
}

console.log(`recording   ${frames} frames @ ${captureFps} fps, ${duration.toFixed(1)}s`);
console.log(`panel box   x ${x0 * (960 / W)}..${x1 * (960 / W)} (of 960)`);
console.log(`wraps       ${wraps.length} found, ${kept.length} intervals used`);
if (period === null) {
  console.log(`period      not measurable — the ruler never wrapped (too short a clip?)`);
  process.exit(4);
}
console.log(`period      ${period.toFixed(3)} s  => plays at ${(1 / period).toFixed(2)}x nominal`);
if (nominal > 0) {
  console.log(`effective   ${(nominal / period).toFixed(1)} fps (nominal ${nominal})`);
}
if (kept.length > 2) {
  console.log(`spread      ${kept[0].toFixed(2)}..${kept.at(-1).toFixed(2)} s`);
}
