#!/usr/bin/env node
// Turn a GIF into a panel background: 64x64, one exact palette, the pixel-exact
// downscale.
//
// The panel now plays GIFs natively (see `panel: gif` on the gifs page), so a
// background is no longer re-timed to a 5 fps render loop. The default therefore
// keeps the SOURCE's timing: a 12 fps GIF plays at 12 fps. Pass --fps only to
// deliberately re-time a clip.
//
// Measured device limit: ~29 distinct frames per second are actually shown, so
// rates above ~28 fps gain nothing but produce a slower, heavier file. The script
// warns above that.
//
//   node scripts/gif-to-panel.js in.gif [name] [options]
//
// The gifs page registers every `*.gif` under `pages/gifs/assets/backgrounds/`
// in sorted order, so dropping the result there is all it takes to make it a
// selectable background. Nothing here touches the repo's state.
//
// Options:
//   --out <dir>    target directory (default pages/gifs/assets/backgrounds)
//   --fps <n>      frames shown per second (default 5, the panel's rate)
//   --frames <n>   keep at most n frames (the loop gets shorter)
//   --force        overwrite an existing file
//   --dry-run      print the plan and the ffmpeg call, write nothing
//
// Why the kernel matters: a source that is a whole multiple of 64 (320x320 is
// exactly 5x) is downscaled with `neighbor`, which takes every 5th pixel — the
// literal pixel grid the art was drawn on, no averaging. Anything else uses the
// box average, because nearest on a fractional ratio drops whole rows of pixels
// and makes thin lines crawl. Neither kernel rings, and `area` is the only
// downscaler that cannot.

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const PANEL = 64;
// 0 means "keep the source timing". Re-timing is only wanted on request now that
// the panel decodes the file itself.
const DEFAULT_FPS = 0;
// Measured: the panel shows ~29 distinct frames per second. Above that, frames are
// silently dropped, so a higher rate only costs weight and playback speed accuracy.
const PANEL_MAX_FPS = 28;
const DEFAULT_DIR = 'pages/gifs/assets/backgrounds';
// What the existing backgrounds look like: a 6-16 s loop, comfortably under a
// couple of hundred kilobytes. Both are budget limits (memory, load time), not
// hard rules, so the script only warns.
// The gifs page holds one background for 60 s, so a loop longer than that gets
// cut mid-way; beyond it, `--frames` is the answer.
const LONG_LOOP_S = 60;
const BIG_FILE_KB = 250;

function fail(message) {
  console.error(`gif-to-panel: ${message}`);
  process.exit(1);
}

function probe(file) {
  const json = execFileSync(
    'ffprobe',
    [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,nb_frames,r_frame_rate:format=duration,size',
      '-of', 'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  const { streams, format } = JSON.parse(json);
  const stream = streams?.[0];
  if (!stream) fail(`${file} has no video stream`);
  const [num, den] = String(stream.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    width: stream.width,
    height: stream.height,
    frames: Number(stream.nb_frames) || null,
    fps: den ? num / den : 0,
    duration: Number(format?.duration) || 0,
    bytes: Number(format?.size) || fs.statSync(file).size,
  };
}

function slug(value) {
  return value
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseArgs(argv) {
  const options = { out: DEFAULT_DIR, fps: DEFAULT_FPS, frames: 0, force: false, dryRun: false };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') options.out = argv[++i];
    else if (arg === '--fps') options.fps = Number(argv[++i]);
    else if (arg === '--frames') options.frames = Number(argv[++i]);
    else if (arg === '--force') options.force = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg.startsWith('-')) fail(`unknown option ${arg}`);
    else positional.push(arg);
  }
  if (positional.length === 0) fail('usage: gif-to-panel.js <file.gif> [name] [--out dir]');
  if (!Number.isFinite(options.fps) || options.fps < 0) fail('--fps must be zero (keep source timing) or a positive number');
  return { input: positional[0], name: positional[1], ...options };
}

const { input, name, out, frames: maxFrames, force, dryRun } = parseArgs(process.argv.slice(2));

if (!fs.existsSync(input)) fail(`${input} does not exist`);

const source = probe(input);
if (source.width < PANEL || source.height < PANEL) {
  fail(`source is ${source.width}x${source.height}, smaller than ${PANEL}x${PANEL}`);
}

// A source-timed conversion keeps every frame and its own delay, so the panel shows
// the clip at the rate it was authored. A requested --fps renumbers frames onto the
// new timeline instead of dropping any.
function parseArgsFps(argv, source) {
  const i = argv.indexOf('--fps');
  const requested = i === -1 ? DEFAULT_FPS : Number(argv[i + 1]);
  if (requested > 0) return requested;
  // Source timing: the GIF's own average rate. A still image has none, so fall back
  // to a single frame per second rather than dividing by zero.
  const rate = source.fps > 0 ? source.fps : 1;
  return Math.min(PANEL_MAX_FPS, Math.max(1, Math.round(rate)));
}

const fps = parseArgsFps(process.argv.slice(2), source);

// A square crop keeps a non-square source filling the panel instead of
// letterboxing it into black bars; a square source needs no crop at all.
const square = source.width === source.height
  ? ''
  : `crop='min(iw,ih)':'min(iw,ih)':(iw-min(iw,ih))/2:(ih-min(iw,ih))/2,`;
const exact = source.width === source.height && source.width % PANEL === 0;
const kernel = exact ? 'neighbor' : 'area';
const limit = maxFrames > 0 ? `trim=end_frame=${maxFrames},` : '';

// One palette for the whole clip (stats_mode=full) so the animation never
// shifts colour between frames, no dithering because dither noise is exactly
// what a 64 px LED panel shows as crawling dots, and a reserved transparency
// slot so a source with alpha stays transparent.
// Every source frame is kept and renumbered onto the panel's timeline: frame N
// is shown at N/fps seconds. A time-based `fps=5` would instead drop frames from
// a faster source, which is exactly the loss this avoids — the loop grows
// longer, never choppier.
const chain = [
  `${limit}setpts=N/(${fps}*TB)`,
  square + `scale=${PANEL}:${PANEL}:flags=${kernel}`,
  'split[a][b];[a]palettegen=stats_mode=full:max_colors=256:reserve_transparent=1[p];'
    + '[b][p]paletteuse=dither=none:alpha_threshold=128',
].join(',');

const target = path.join(out, `${name ? slug(name) : slug(path.basename(input))}.gif`);
if (!dryRun && fs.existsSync(target) && !force) {
  fail(`${target} exists (use --force to overwrite)`);
}

fs.mkdirSync(out, { recursive: true });
// -offsetting and -transdiff off: the encoder would otherwise store only the
// rectangles that changed, and a background has to paint the whole panel. Delta
// frames are also where holes come from when anything downstream decodes them
// frame by frame (the panel does).
const args = [
  '-y', '-i', input, '-vf', chain, '-an',
  // No frame duplication or dropping on the way out: what setpts laid down is
  // what the file contains.
  '-fps_mode', 'passthrough',
  '-gifflags', '-offsetting-transdiff',
  '-loop', '0', target,
];

// Every source frame survives, so the count is the source's own.
const plannedFrames = Math.max(1, source.frames || Math.round(source.duration * source.fps) || 1);

console.log(`source  ${source.width}x${source.height}, ${source.fps.toFixed(2)} fps, `
  + `${source.frames ?? '?'} frames, ${source.duration.toFixed(2)} s, ${(source.bytes / 1024).toFixed(0)} KB`);
console.log(`plan    ${PANEL}x${PANEL} at ${fps} fps (~${plannedFrames} frames, ~${(plannedFrames / fps).toFixed(1)} s), `
  + `${exact ? `neighbor (${source.width / PANEL}x exact)` : 'area (fractional ratio)'}`
  + `${maxFrames > 0 ? `, capped at ${maxFrames} frames` : ''}`);
console.log(`target  ${target}`);

if (dryRun) {
  console.log(`ffmpeg ${args.map((a) => (a.includes(',') || a.includes(' ') ? `'${a}'` : a)).join(' ')}`);
  process.exit(0);
}

execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });

const result = probe(target);
const loop = result.duration;
const warnings = [];
if (loop > LONG_LOOP_S) {
  warnings.push(`loop is ${loop.toFixed(1)} s (over ${LONG_LOOP_S} s) — use --frames to shorten it`);
}
if (result.bytes / 1024 > BIG_FILE_KB) {
  warnings.push(`file is ${(result.bytes / 1024).toFixed(0)} KB — most backgrounds stay under ${BIG_FILE_KB} KB`);
}

console.log(`done    ${result.width}x${result.height}, ${result.frames ?? '?'} frames, `
  + `${loop.toFixed(2)} s, ${(result.bytes / 1024).toFixed(0)} KB`);
for (const warning of warnings) console.warn(`warn    ${warning}`);
console.log('The gifs page picks it up on the next start; the toast shows the file name.');
