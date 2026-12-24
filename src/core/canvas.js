// The shared 64x64 canvas and the drawing helpers every page uses. Output is
// kept byte-for-byte identical to the legacy renderer: smoothing, antialiasing
// and interpolation stay disabled so the LED pixels stay crisp.

import * as path from 'path';
import { fileURLToPath } from 'url';
import { createCanvas, registerFont } from 'canvas';

export const resolution = { x: 64, y: 64 };

const fonts = {
  6: 'Berkelium1541.ttf',
  8: 'PetMe128.ttf',
  10: 'Berkelium64.ttf',
  16: 'PetMe1282Y.ttf',
  20: 'Boxy-Bold.ttf',
};
// Named fonts have no default size key; select them with the `font` option at
// their native pixel size (Retro Pixel Thick and Sergamon: 16 px).
const extraFonts = ['retro-pixel-thick.ttf', 'Sergamon.ttf'];

const fontDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'fonts',
);

for (const fontfile of [...Object.values(fonts), ...extraFonts]) {
  registerFont(path.join(fontDir, fontfile), { family: fontfile });
}

const canvas = createCanvas(resolution.x, resolution.y);
export const context = canvas.getContext('2d');
context.quality = 'nearest';
context.patternQuality = 'nearest';
context.antialias = 'none';
context.imageSmoothingEnabled = false;

// Positive modulo helper, re-exported here so pages can import it alongside
// the other drawing helpers.
export { pager } from './pager.js';

// Reset the canvas to full transparency.
export function clear() {
  context.clearRect(0, 0, resolution.x, resolution.y);
}

export function drawAsset(asset, x, y, frame, alpha = 1) {
  context.globalAlpha = alpha;
  if (asset) {
    const frames = Array.isArray(asset) ? asset : [asset];
    const current = frames[(frame || 0) % frames.length];
    if (current.imageData) {
      context.putImageData(current.imageData, x, y);
    } else {
      context.drawImage(current, x, y);
    }
  }
  context.globalAlpha = 1;
}

const assetShadowCache = new WeakMap();

function assetShadow(current, shadow) {
  let shadows = assetShadowCache.get(current);
  if (!shadows) {
    shadows = new Map();
    assetShadowCache.set(current, shadows);
  }
  if (shadows.has(shadow)) return shadows.get(shadow);
  const shadowCanvas = createCanvas(current.width, current.height);
  const shadowContext = shadowCanvas.getContext('2d');
  if (current.imageData) {
    shadowContext.putImageData(current.imageData, 0, 0);
  } else {
    shadowContext.drawImage(current, 0, 0);
  }
  shadowContext.globalCompositeOperation = 'source-in';
  shadowContext.fillStyle = shadow;
  shadowContext.fillRect(0, 0, current.width, current.height);
  shadows.set(shadow, shadowCanvas);
  return shadowCanvas;
}

// Draws the asset's silhouette one pixel lower under the asset, matching the
// shadow offset and colour used by drawBox and renderText.
export function drawAssetWithShadow(
  asset,
  x,
  y,
  frame = 0,
  alpha = 1,
  shadow = 'rgba(0,0,0,0.25)',
) {
  if (!asset) return;
  const frames = Array.isArray(asset) ? asset : [asset];
  const current = frames[(frame || 0) % frames.length];
  if (!current) return;
  const silhouette = assetShadow(current, shadow);
  context.globalAlpha = alpha;
  context.drawImage(silhouette, x, y + 1);
  context.globalAlpha = 1;
  drawAsset(asset, x, y, frame, alpha);
}

export function drawBox({
  x = 0,
  y = 0,
  width = 1,
  height = 1,
  fillStyle = '#000',
  lineWidth = 0,
  strokeStyle = '#fff',
  shadow = false,
}) {
  if (width > 0 && height > 0) {
    if (shadow) {
      context.beginPath();
      context.rect(x, y + 1, width, height);
      context.fillStyle = shadow;
      context.fill();
    }
    context.beginPath();
    context.rect(x, y, width, height);
    context.fillStyle = fillStyle;
    context.fill();
    if (lineWidth > 0) {
      context.lineWidth = lineWidth;
      context.strokeStyle = strokeStyle;
      context.strokeRect(
        x - lineWidth / 2,
        y - lineWidth / 2,
        width + lineWidth,
        height + lineWidth,
      );
    }
  }
}

export function drawText({
  mode = 'draw',
  text = 'Hello World!',
  x = 0,
  y = 0,
  align = 'left',
  size = 6,
  font = false,
  color = '#fff',
}) {
  let family;
  if (
    font === false ||
    (Object.values(fonts).indexOf(font) === -1 && extraFonts.indexOf(font) === -1)
  ) {
    family = fonts[size]
      ? ' "' + fonts[size] + '"'
      : fonts[size / 2]
        ? ' "' + fonts[size / 2] + '"'
        : ' sans-serif';
  } else {
    family = ' "' + font + '"';
  }
  context.font = size + 'px' + family;
  if (mode == 'measure') {
    return context.measureText(text.trim());
  }
  context.textAlign = align;
  context.fillStyle = color;
  context.fillText(text.trim(), x, y);
}

export function renderText({
  text = 'Hello World!',
  size = 6,
  x = 0,
  y = 0,
  color = '#fff',
  align = 'left',
  linebreak = resolution.x,
  background = false,
  shadow = false,
  outline = false,
  font = false,
} = {}) {
  const combined_metrics = { x, y, width: 0, height: 0 };
  text = String(text)
    .replace(/[^\u0000-\u00FF]/g, ' ')
    .replace(/ +/g, ' ');
  y += size;
  x += 1;
  if (align == 'left') {
    linebreak = resolution.x - x;
  }
  if (align == 'center') {
    linebreak = Math.min(resolution.x - x, resolution.x - (resolution.x - x));
  }
  if (align == 'right') {
    x -= 1;
    linebreak = resolution.x - x;
  }

  const words = text.split(' ');
  let line = '';
  let lineCount = 0;
  let testWidth = 0;

  const paint = (value) => {
    if (outline != false) {
      drawText({
        text: value,
        x: x - 1,
        y: y + lineCount * size,
        size,
        font,
        color: outline,
        align,
      });
      drawText({
        text: value,
        x: x + 1,
        y: y + lineCount * size,
        size,
        font,
        color: outline,
        align,
      });
      drawText({
        text: value,
        x,
        y: y + lineCount * size - 1,
        size,
        font,
        color: outline,
        align,
      });
      drawText({
        text: value,
        x,
        y: y + lineCount * size + 1,
        size,
        font,
        color: outline,
        align,
      });
    } else if (shadow !== false) {
      drawText({
        text: value,
        x,
        y: y + lineCount * size + 1,
        size,
        font,
        color: shadow,
        align,
      });
    }
    drawText({
      text: value,
      x,
      y: y + lineCount * size,
      size,
      font,
      color,
      align,
    });
  };

  for (let n = 0; n < words.length; n++) {
    const testLine = line + words[n] + ' ';
    const metrics = drawText({
      mode: 'measure',
      text: testLine.trim(),
      size,
      font,
    });
    testWidth = Math.round(metrics.width) + 1;

    if (testWidth > linebreak && n > 0) {
      if (background) {
        drawBox({
          x:
            align == 'left'
              ? x - 1
              : align == 'center'
                ? x - 1 - Math.round(testWidth / 2)
                : x - testWidth,
          y: y + (lineCount - 1) * size,
          width: testWidth,
          height: size + 1,
        });
      }
      paint(line.trim());
      combined_metrics.width = Math.max(combined_metrics.width, testWidth);
      combined_metrics.height += size;
      line = words[n] + ' ';
      lineCount++;
    } else {
      line = testLine;
    }
  }

  if (background) {
    drawBox({
      x:
        align == 'left'
          ? x - 1
          : align == 'center'
            ? x - 1 - Math.round(testWidth / 2)
            : x - testWidth,
      y: y + (lineCount - 1) * size,
      width: testWidth,
      height: size + 1,
      fillStyle: background !== true ? background : '#000',
    });
  }

  paint(line.trim());
  combined_metrics.width = Math.max(combined_metrics.width, testWidth);
  combined_metrics.height += size;
  return combined_metrics;
}
