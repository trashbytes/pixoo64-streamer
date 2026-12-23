import { drawBox } from './canvas.js';

// ASCII 0x20..0x7F 4x4 glyph cells, rows stored with MSB = left column, from
// https://github.com/Michaelangel007/nanofont3x4 (commit dbd373a).
// Font glyph data is free/copyleft; source code is CC0 1.0 — see
// assets/fonts/nanofont3x4-LICENSE.txt.
const GLYPHS = [
  0x0000, 0x4400, 0xaa00, 0xaee0, 0x64c4, 0xce60, 0x4c60, 0x4000,
  0x4840, 0x4240, 0x6600, 0x4e40, 0x0088, 0x0e00, 0x0080, 0x2480,
  0x4a40, 0x8440, 0xc460, 0xe6e0, 0xae20, 0x64c0, 0x8ee0, 0xe220,
  0x6ec0, 0xee20, 0x4040, 0x0448, 0x4840, 0xe0e0, 0x4240, 0x6240,
  0xcc20, 0x4ea0, 0xcee0, 0x6860, 0xcac0, 0xece0, 0xec80, 0xcae0,
  0xaea0, 0x4440, 0x22c0, 0xaca0, 0x88e0, 0xeea0, 0xeaa0, 0xeae0,
  0xee80, 0xeac0, 0xcea0, 0x64c0, 0xe440, 0xaae0, 0xaa40, 0xaee0,
  0xa4a0, 0xa440, 0xe4e0, 0xc8c0, 0x8420, 0x6260, 0x4a00, 0x00e0,
  0x8400, 0x04c0, 0x8cc0, 0x0cc0, 0x4cc0, 0x08c0, 0x4880, 0x0ccc,
  0x8cc0, 0x0880, 0x0448, 0x8ca0, 0x8840, 0x0ce0, 0x0ca0, 0x0cc0,
  0x0cc8, 0x0cc4, 0x0c80, 0x0480, 0x4c60, 0x0ae0, 0x0a40, 0x0e60,
  0x0cc0, 0x0ae2, 0x0840, 0x6c60, 0x4444, 0xc6c0, 0x6c00, 0xa4a4,
];
const FIRST = 0x20;
const SPACING = 1;
const cache = new Map();

// Trim each glyph to its inked bounding box and advance by glyph width + 1 px,
// like the upstream reference renderer.
function glyphFor(char) {
  const code = char.charCodeAt(0);
  if (cache.has(code)) return cache.get(code);
  if (code < FIRST || code >= FIRST + GLYPHS.length) {
    cache.set(code, null);
    return null;
  }
  if (code === 0x20) {
    const space = { rows: [0, 0, 0, 0], width: 3, height: 3 };
    cache.set(code, space);
    return space;
  }
  const value = GLYPHS[code - FIRST];
  const rows = [0, 1, 2, 3].map((row) => (value >> (12 - row * 4)) & 0xf);
  let width = 0;
  let height = 0;
  for (let row = 0; row < 4; row++) {
    if (rows[row] !== 0) height = row + 1;
    for (let col = 0; col < 4; col++) {
      if ((rows[row] & (1 << (3 - col))) !== 0 && col + 1 > width) width = col + 1;
    }
  }
  const glyph = { rows, width, height };
  cache.set(code, glyph);
  return glyph;
}

export function measureNanofont(text) {
  let width = 0;
  let count = 0;
  for (const char of String(text)) {
    const glyph = glyphFor(char);
    if (!glyph) continue;
    width += glyph.width + (count > 0 ? SPACING : 0);
    count++;
  }
  return width;
}

export function drawNanofont({ text, x = 0, y = 0, color = '#fff', align = 'left' }) {
  const value = String(text);
  const width = measureNanofont(value);
  let cursorX =
    align === 'right' ? x - width : align === 'center' ? x - Math.round(width / 2) : x;
  for (const char of value) {
    const glyph = glyphFor(char);
    if (!glyph) continue;
    for (let row = 0; row < glyph.height; row++) {
      const bits = glyph.rows[row];
      for (let col = 0; col < glyph.width; col++) {
        if ((bits & (1 << (3 - col))) !== 0) {
          drawBox({ x: cursorX + col, y: y + row, width: 1, height: 1, fillStyle: color });
        }
      }
    }
    cursorX += glyph.width + SPACING;
  }
}
