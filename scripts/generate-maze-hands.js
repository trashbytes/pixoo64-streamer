#!/usr/bin/env node
// Generates the first-person hand sprites for the maze page
// (pages/maze/assets/hands/*.png), nearest-neighbour, no smoothing.
// Run: node scripts/generate-maze-hands.js
//
// The panel is 64x64 and the sprites sit in its bottom corners, so both are
// built from a solid silhouette with a one-pixel dark outline and shaded
// inside. The torch's flame and haft are drawn with spans and a disc-free
// teardrop. The sword is a diagonal, which a span cannot express: its art is
// authored sideways at three times the drawn resolution and then rotated onto
// the pose, so a 4-pixel blade can carry an edge, a face and a spine. Edit a
// shape, rerun, look at the PNGs.

import { createCanvas } from 'canvas';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

// The torch stays 24x24; the sword is a 30x30 sprite (the largest that still
// fits the corner with a one-pixel margin).
const TORCH_SIZE = 24;
const SWORD_SIZE = 30;
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../pages/maze/assets/hands');

const PALETTE = {
  o: '#07060a', // outline
  s: '#c98b52', // skin
  S: '#8e5530', // skin shade
  l: '#eeb886', // skin light
  g: '#4b2d19', // grip / haft dark
  G: '#744a27', // grip / haft
  H: '#a06a37', // haft light
  I: '#2a2c36', // iron dark
  i: '#3f4350', // guard, shaded iron
  m: '#8d94a3', // steel shade
  M: '#dde5f0', // steel
  W: '#b07a45', // grip: the brighter wrap line
  a: '#8a2005', // flame outer, dark
  b: '#e04f0c', // flame outer
  c: '#ff8f22', // flame mid
  d: '#ffd24e', // flame core
  e: '#fff6d2', // flame core hot
};

const canvasOf = (width = TORCH_SIZE, height = width) =>
  Array.from({ length: height }, () => new Array(width).fill('.'));

// Paints one pixel, ignoring marks that are transparent.
function put(rows, x, y, key) {
  if (x < 0 || y < 0 || y >= rows.length || x >= rows[0].length || key === '.') return;
  rows[y][x] = key;
}

// A run of one colour on one row, both ends included.
function span(rows, y, x0, x1, key) {
  for (let x = x0; x <= x1; x++) put(rows, x, y, key);
}

// Every opaque pixel touching a hole becomes outline: that dark edge is what
// keeps a small sprite readable against any stone.
function outline(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const copy = rows.map((row) => row.slice());
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rows[y][x] === '.' || rows[y][x] === 'o') continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || ny >= height || nx >= width) continue;
        if (rows[ny][nx] === '.') copy[ny][nx] = 'o';
      }
    }
  }
  return copy;
}

function toPng(rows, file) {
  const height = rows.length;
  const width = rows[0].length;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const key = rows[y][x];
      if (key === '.') continue;
      const color = PALETTE[key];
      if (!color) throw new Error(`unknown palette key "${key}" at ${x},${y} in ${file}`);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  fs.writeFileSync(path.join(OUT, file), canvas.toBuffer('image/png'));
  return file;
}

// The torch haft: a wrapped handle held in front of the body, leaning right as
// it rises toward the hand, with the collar and the fist on top. Listed bottom
// to top so the flame sits on the last rows.
const HAFT = [
  [20, 13, 15, 'o'],
  [19, 12, 15, 'G'],
  [18, 12, 14, 'G'],
  [17, 11, 14, 'G'],
  [16, 11, 13, 'G'],
  [15, 10, 13, 'G'],
  [14, 10, 12, 'G'],
  [13, 9, 12, 'G'],
  [12, 9, 11, 'G'],
  [11, 8, 11, 'H'],
  [10, 8, 10, 'G'],
  [9, 7, 10, 'H'],
  [8, 7, 9, 'G'],
];
const COLLAR = [
  [7, 6, 11, 'I'],
  [6, 6, 10, 'I'],
];
// The fist: a rounded block around the haft, lighter on the back of the hand
// (the right, toward the screen edge), with a thumb over the grip, a line
// between the fingers and the palm and two knuckles, so it reads as a hand and
// not as a lump on the stick.
const FIST_ROWS = [
  [7, 6, 11],
  [6, 5, 11],
  [5, 5, 11],
  [4, 5, 10],
  [3, 6, 9],
];

function torchBase() {
  const rows = canvasOf();
  for (const [y, x0, x1, key] of HAFT) span(rows, y, x0, x1, key);
  for (const [y, x0, x1, key] of COLLAR) span(rows, y, x0, x1, key);
  const [top] = FIST_ROWS[0];
  for (const [y, x0, x1] of FIST_ROWS) {
    for (let x = x0; x <= x1; x++) {
      const back = x >= x1 - 1;
      const lit = y === top + 1 && x < x1;
      put(rows, x, y, back ? 's' : lit ? 'l' : 's');
    }
  }
  // The back of the hand catches the most light, the fingers less.
  span(rows, 3, 8, 9, 'S');
  span(rows, 4, 9, 10, 'S');
  // The thumb crosses the haft from the left.
  span(rows, 4, 6, 8, 'l');
  put(rows, 9, 4, 'S');
  // Knuckle notches on the front.
  put(rows, 7, 5, 'S');
  put(rows, 7, 6, 'S');
  return rows;
}

// A flame on top of the haft: an outer drop shape, a hot core, and a lean that
// changes per frame, with the base sitting on the collar.
function flame(frame) {
  const rows = canvasOf();
  const lean = [-0.6, 0, 0.7][frame];
  const cx = 7.5 + lean * 0.8;
  const cy = -1.4;
  // Outer body: a teardrop, wider at the bottom than at the tip.
  for (let y = 0; y <= 8; y++) {
    const t = y / 8;
    const width = 1.1 + 2.6 * Math.sin(Math.PI * 0.5 * Math.min(1, t * 1.35));
    const centre = cx + lean * (1 - t) * 1.6;
    const x0 = Math.round(centre - width);
    const x1 = Math.round(centre + width);
    span(rows, y, x0, x1, y > 6 ? 'a' : 'b');
  }
  // Mid flame and the bright core, offset the other way so the fire curls.
  for (let y = 2; y <= 7; y++) {
    const t = (y - 2) / 5;
    const width = 0.8 + 1.7 * Math.sin(Math.PI * 0.5 * Math.min(1, t * 1.4));
    const centre = cx + lean * (1 - t) * 1.0 + 0.4;
    span(rows, y, Math.round(centre - width), Math.round(centre + width), 'c');
  }
  for (let y = 3; y <= 7; y++) {
    const centre = cx + 0.4 + lean * (1 - (y - 3) / 4);
    span(rows, y, Math.round(centre - 1), Math.round(centre + 0.5), y >= 6 ? 'd' : 'e');
  }
  return rows;
}

function torch(frame) {
  const rows = torchBase();
  const fire = flame(frame);
  for (let y = 0; y < TORCH_SIZE; y++) {
    for (let x = 0; x < TORCH_SIZE; x++) if (fire[y][x] !== '.') rows[y][x] = fire[y][x];
  }
  return outline(rows);
}

// The sword: a 30x30 sprite, the largest that still fits the bottom-right
// corner of the 64x64 view with a one-pixel margin, and the same 30x30 box for
// both frames so the swap never moves the hand.
//
// The art is authored once, in the sword's own frame, at three times the drawn
// resolution (one sprite pixel is a third of a frame pixel). That is what makes
// the shading readable: a 4-pixel blade gets a lit edge, a steel face and a
// shaded spine. The frame is then rotated onto the pose and sampled with a
// majority vote per frame pixel, and `outline()` lays the dark edge on every
// side afterwards, so the border is one pixel wide whatever the angle.

// Both frames keep the hilt in the bottom-right corner: `guard` is the point on
// the frame where the crossguard sits and `angle` the blade's lean from straight
// up (negative is up-left). Rest holds the blade 55 degrees up-left, out of the
// corner toward the view's centre; swing has pulled it back across to 36
// degrees, with speed lines behind it, so a hit reads as a strike, not a blink.
const SWORD_POSES = {
  rest: { angle: -55, guard: [21, 17] },
  swing: { angle: -36, guard: [21, 18], streak: true },
};

// One character per sprite pixel, x to the right, y down, rotated onto the
// pose. Nothing here has an outline yet.
//
//   rows 0-3    the blade: a lit face, a shaded spine, a single-pixel point
//   rows 4-6    the ricasso: the blade one pixel wider on each side
//   rows 7-9    the crossguard: a bar two pixels wider than the blade on each
//               side, bright steel across the middle, iron under it
//   rows 10-14  the grip: a dark leather wrap with a lit edge and a brighter
//               wrap line, so the handle reads as a handle
//   rows 15-17  the pommel: an iron knob, one pixel wider than the grip
const SWORD_SPRITE = [
  '...M....',
  '....MMm.',
  '...MMMm.',
  '...MMMm.',
  '..MMMMmm',
  '..MMMMmm',
  '..MMMMmm',
  'IMmmmMI.',
  'IMMMMMI.',
  'IIIIIII.',
  '..GGGg..',
  '..GGGg..',
  '..GWGg..',
  '..GGGg..',
  '.IIIIII.',
  'IIIIIiII',
  '.IIIIII.',
];

// Sprite pixels per frame pixel: a frame pixel covers SWORD_STEP x SWORD_STEP
// sprite pixels, so the sampling grid never shifts and the blade's shading is
// readable at native size.
const SWORD_STEP = 3;
// Sprite row of the crossguard's top, and the column of the blade's centre line.
const SWORD_BASE = 7;
const SWORD_HALF = 4;
// Frame pixels from the crossguard to the tip: 7 sprite rows at this step, which
// is the reach that leaves the blade inside the 30x30 box at these angles and
// leaves the hilt a pixel off the frame's edge.
const SWORD_REACH = 12;

function sword(pose) {
  const rows = canvasOf(SWORD_SIZE, SWORD_SIZE);
  // The sprite is turned about the crossguard: every hand-drawn part is offset
  // from it, so the hilt hangs below it whatever the blade's angle.
  const [gx, gy] = pose.guard;
  const angle = (pose.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Sprite rows per frame pixel.
  const scale = SWORD_REACH / 7;

  for (let y = 0; y < SWORD_SIZE; y++) {
    for (let x = 0; x < SWORD_SIZE; x++) {
      // Nine sub-samples per frame pixel. The pixel takes the colour most of
      // them agree on, and is left empty when nothing is covered: the majority
      // vote keeps the lit edge a line instead of a chessboard and turns the
      // grip's lean into whole-pixel steps.
      const votes = new Map();
      for (let i = 0; i < SWORD_STEP; i++) {
        for (let j = 0; j < SWORD_STEP; j++) {
          const dx = x + (i + 0.5) / SWORD_STEP - gx;
          const dy = y + (j + 0.5) / SWORD_STEP - gy;
          // Height above the guard, and the distance from the blade's centre.
          const up = (dx * sin - dy * cos) / scale;
          const across = dx * cos + dy * sin;
          const key = SWORD_SPRITE[SWORD_BASE - Math.round(up)]?.[Math.round(SWORD_HALF - across)] ?? '.';
          votes.set(key, (votes.get(key) ?? 0) + 1);
        }
      }
      let winner = '.';
      for (const [key, count] of votes) if (count >= (votes.get(winner) ?? 0)) winner = key;
      put(rows, x, y, winner);
    }
  }

  // A stray pixel with no neighbour is not part of the sword: a rotation can
  // leave one floating off the pommel.
  for (let y = 0; y < SWORD_SIZE; y++) {
    for (let x = 0; x < SWORD_SIZE; x++) {
      if (rows[y][x] === '.') continue;
      if (neighbours(rows, x, y) === 0) rows[y][x] = '.';
    }
  }

  // The streak is painted under the sword and before the outline, so it hides
  // behind the blade where the two overlap and still gets its own dark edge.
  if (pose.streak) {
    // Three speed lines trailing the blade's lit edge, each parallel to the
    // blade and a pixel further out across it: the blade's own path in the air,
    // so a hit reads as a strike. They start on the blade and leave it as they
    // run down toward the hand.
    const lines = [
      { gap: 1.6, from: 0, to: 7 },
      { gap: 3.2, from: 2, to: 9 },
      { gap: 4.8, from: 4, to: 10 },
    ];
    for (const line of lines) {
      for (let along = line.from; along <= line.to; along++) {
        // `along` runs down the blade from the guard; `gap` across it, to the
        // lit side, which is the upper left.
        const x = Math.round(gx + sin * along - cos * line.gap);
        const y = Math.round(gy + cos * along - sin * line.gap);
        if (rows[y]?.[x] !== '.') continue;
        put(rows, x, y, along > line.to - 3 ? 'I' : 'm');
      }
    }
  }
  return outline(rows);
}

// How many of a pixel's eight neighbours are drawn.
function neighbours(rows, x, y) {
  let count = 0;
  for (let ny = y - 1; ny <= y + 1; ny++) {
    for (let nx = x - 1; nx <= x + 1; nx++) {
      if (nx === x && ny === y) continue;
      if (nx < 0 || ny < 0 || nx >= SWORD_SIZE || ny >= SWORD_SIZE) continue;
      if (rows[ny][nx] !== '.') count++;
    }
  }
  return count;
}

const written = [];
for (let frame = 0; frame < 3; frame++) written.push(toPng(torch(frame), `torch${frame}.png`));
written.push(toPng(sword(SWORD_POSES.rest), 'sword0.png'));
written.push(toPng(sword(SWORD_POSES.swing), 'sword1.png'));
console.log(`wrote ${written.join(', ')} to ${OUT}`);
