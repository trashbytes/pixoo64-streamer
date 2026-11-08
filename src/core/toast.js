// A transient message for the bottom of the panel. The panel has no status
// line, so this is the only feedback a gesture gets: a control action or a page
// posts one, and the app draws it after the page render, so it is never painted
// over. Text only — no icon assets — in the small (size 6) font.
//
// The box is tinted, not solid: the pixels underneath are darkened in place, so
// the preview and the panel show the same thing (the hardware driver drops
// alpha, a translucent fill would turn solid black there).

import { context, resolution, drawText } from '#core/canvas.js';

export const TOAST_MS = 3000;
const SIZE = 6;
// Gap to the left, right and bottom edge, and the padding inside the box.
const MARGIN = 2;
const PADDING_X = 3;
const PADDING_Y = 2;
// One line plus its leading. A size-6 baseline sits 6 px below the line's top.
const LINE_HEIGHT = 7;
const BASELINE = 6;
// How much of the panel shows through the box.
const TINT = 0.25;

let current = null; // { lines, at }

function measure(text) {
  return Math.round(drawText({ mode: 'measure', text, size: SIZE }).width);
}

// Words are wrapped, and a word that is wider than the whole line is broken by
// character — a toast must never run out of the box.
function wrap(text) {
  const limit = resolution.x - MARGIN * 2 - PADDING_X * 2;
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    let candidate = line ? `${line} ${word}` : word;
    while (measure(candidate) > limit && candidate.length > 1) {
      if (line) {
        lines.push(line);
        line = '';
        candidate = word;
        continue;
      }
      let cut = candidate.length - 1;
      while (cut > 1 && measure(candidate.slice(0, cut)) > limit) cut--;
      lines.push(candidate.slice(0, cut));
      candidate = candidate.slice(cut);
    }
    line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}

// Post a message; it replaces whatever is on screen and stays for TOAST_MS.
export function toast(text) {
  const value = String(text ?? '').trim();
  if (!value) return;
  current = { lines: wrap(value), at: Date.now() };
}

function tint(top, width, height) {
  const image = context.getImageData(MARGIN, top, width, height);
  const pixels = image.data;
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = Math.round(pixels[i] * TINT);
    pixels[i + 1] = Math.round(pixels[i + 1] * TINT);
    pixels[i + 2] = Math.round(pixels[i + 2] * TINT);
    pixels[i + 3] = 255;
  }
  context.putImageData(image, MARGIN, top);
}

// Drawn by the app after the page has rendered, before the frame is pushed.
export function drawToast() {
  if (!current) return;
  if (Date.now() - current.at > TOAST_MS) {
    current = null;
    return;
  }

  const { lines } = current;
  const width = resolution.x - MARGIN * 2;
  const height = lines.length * LINE_HEIGHT + PADDING_Y * 2;
  const top = resolution.y - MARGIN - height;

  tint(top, width, height);
  lines.forEach((line, index) => {
    // Centred by measurement: renderText's centre branch derives its wrap width
    // from x, which would break a line that is already wrapped.
    drawText({
      text: line,
      x: Math.round((resolution.x - measure(line)) / 2),
      y: top + PADDING_Y + BASELINE + index * LINE_HEIGHT,
      size: SIZE,
      color: '#ffffff',
    });
  });
}
