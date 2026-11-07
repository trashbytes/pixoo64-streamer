#!/usr/bin/env node
// Generates the first-person hand sprites for the maze page
// (pages/maze/assets/hands/*.png) at 24x24, nearest-neighbour, no smoothing.
// Run: node scripts/generate-maze-hands.js
//
// The panel is 64x64 and the sprites sit in its bottom corners, so both are
// built from a solid silhouette with a one-pixel dark outline and shaded
// inside: the torch's flame and haft are drawn with spans and a disc-free
// teardrop, the sword is listed pixel by pixel (it is a diagonal, which a span
// cannot express). Edit a shape, rerun, look at the PNGs.

import { createCanvas } from 'canvas';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const SIZE = 24;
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
  m: '#8d94a3', // steel shade
  M: '#dde5f0', // steel
  w: '#ffffff', // steel edge highlight
  a: '#8a2005', // flame outer, dark
  b: '#e04f0c', // flame outer
  c: '#ff8f22', // flame mid
  d: '#ffd24e', // flame core
  e: '#fff6d2', // flame core hot
};

const canvasOf = () => Array.from({ length: SIZE }, () => new Array(SIZE).fill('.'));

// Paints one pixel, ignoring marks that are transparent.
function put(rows, x, y, key) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || key === '.') return;
  rows[y][x] = key;
}

// A run of one colour on one row, both ends included.
function span(rows, y, x0, x1, key) {
  for (let x = x0; x <= x1; x++) put(rows, x, y, key);
}

// Every opaque pixel touching a hole becomes outline: that dark edge is what
// keeps a 24-pixel sprite readable against any stone.
function outline(rows) {
  const copy = rows.map((row) => row.slice());
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (rows[y][x] === '.' || rows[y][x] === 'o') continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
        if (rows[ny][nx] === '.') copy[ny][nx] = 'o';
      }
    }
  }
  return copy;
}

function toPng(rows, file) {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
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
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) if (fire[y][x] !== '.') rows[y][x] = fire[y][x];
  }
  return outline(rows);
}

// The sword: explicit 24x24 art. The blade runs from the bottom-right corner up
// to the top-middle, three texels wide per row so it stays steel at native size
// (a white edge on the upper-left, collinear with the blade's dark spine, and the
// shaded steel around them). The crossguard crosses it at row 12; the grip and
// the pommel run down into the corner.
const SWORD = [
  '........................',
  '......................o.',
  '....................oMwo',
  '...................oMwoo',
  '..................oMmoo.',
  '.................oMmoo..',
  '................oMmoo...',
  '...............oMmoo....',
  '..............oMmoo.....',
  '.............oMmoo......',
  '............oMmoo.......',
  '...........oMmoo........',
  '.........oIMMoI.........',
  '......oIIIIIoIIIIo......',
  '.......oGGmGGGo.........',
  '........oGmGGo..........',
  '.........oGgGo..........',
  '.........oGgGo..........',
  '.........oGgGo..........',
  '.........oIooo..........',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
];
// The swing frame: the same sword thumbed back and down, the blade turning
// flatter, so a hit reads as a strike instead of a one-frame blink.
function swingArt(art) {
  const rows = canvasOf();
  for (let y = 0; y < SIZE - 2; y++) {
    for (let x = 3; x < SIZE; x++) rows[y + 2][x - 3] = art[y][x];
  }
  return rows.map((row) => row.join(''));
}

function fromArt(art) {
  const rows = canvasOf();
  art.forEach((line, y) => {
    if (line.length !== SIZE) throw new Error(`sword row ${y} is ${line.length} wide`);
    line.split('').forEach((key, x) => put(rows, x, y, key));
  });
  return rows;
}

const written = [];
for (let frame = 0; frame < 3; frame++) written.push(toPng(torch(frame), `torch${frame}.png`));
written.push(toPng(fromArt(SWORD), 'sword0.png'));
written.push(toPng(fromArt(swingArt(SWORD)), 'sword1.png'));
console.log(`wrote ${written.join(', ')} to ${OUT}`);
