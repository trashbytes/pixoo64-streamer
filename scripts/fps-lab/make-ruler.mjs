#!/usr/bin/env node
// Generate a "ruler" GIF: a 2-LED-wide white bar sweeps the panel exactly once per
// second, so the bar's on-screen position encodes GIF time.
//
// Why a ruler: a screen recording cannot tell you how fast the panel plays. With
// this content, one full sweep = one second OF GIF TIME. If a sweep takes 1.0 s of
// wall clock the panel plays at nominal speed; 2.0 s means it plays at half speed.
//
//   node make-ruler.mjs --fps 25 --seconds 6 --out ruler-25.gif
//
// Rates above 28 fps are pointless: the panel renders ~29 distinct frames/second
// and silently drops the rest (see docs/panel-framerate.md).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

const fps = Number(opt('fps', 25));
const seconds = Number(opt('seconds', 6));
const out = opt('out', `ruler-${fps}fps.gif`);
const PANEL = 64;

if (!Number.isFinite(fps) || fps < 1 || fps > 60) {
  console.error('make-ruler: --fps must be 1..60');
  process.exit(1);
}
if (!Number.isFinite(seconds) || seconds < 1) {
  console.error('make-ruler: --seconds must be positive');
  process.exit(1);
}

const tmp = fs.mkdtempSync('ruler-');
const total = Math.round(fps * seconds);

for (let i = 0; i < total; i++) {
  const px = Buffer.alloc(PANEL * PANEL * 3, 0);
  // One sweep per second: the step within the current second decides the x position.
  const step = i % fps;
  const x0 = Math.round((step / fps) * (PANEL - 2));
  for (let y = 0; y < PANEL; y++) {
    for (let w = 0; w < 2; w++) {
      const x = x0 + w;
      if (x >= PANEL) continue;
      const o = (y * PANEL + x) * 3;
      px[o] = 255; px[o + 1] = 255; px[o + 2] = 255;
    }
  }
  fs.writeFileSync(path.join(tmp, `${String(i).padStart(4, '0')}.ppm`),
    Buffer.concat([Buffer.from(`P6\n${PANEL} ${PANEL}\n255\n`), px]));
}

execFileSync('ffmpeg', [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-framerate', String(fps), '-i', path.join(tmp, '%04d.ppm'),
  // passthrough + no offsetting: every frame is a whole picture, and nothing is
  // duplicated or dropped on the way into the GIF.
  '-fps_mode', 'passthrough',
  '-gifflags', '-offsetting-transdiff',
  '-loop', '0', out,
], { stdio: 'inherit' });

fs.rmSync(tmp, { recursive: true, force: true });

const kb = (fs.statSync(out).size / 1024).toFixed(0);
console.log(`${out}: ${total} frames, ${seconds}s at ${fps} fps (${kb} KB)`);
if (fps > 28) {
  console.warn(`warn: ${fps} fps is above the panel's ~29 fps ceiling; expect dropped frames`);
}
