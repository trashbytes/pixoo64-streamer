// Rendering engine: the shared 64x64 canvas, the Pixoo hardware connection,
// the asset loader and the drawing helpers used by pages.

import * as path from 'path';
import { fileURLToPath } from 'url';
import { createCanvas, loadImage, registerFont, ImageData } from 'canvas';
import { glob } from 'glob';
import fs from 'fs';
import { GifReader } from 'omggif';
import { PixooAPI } from 'pixoo-api';
import { EventEmitter } from 'events';
import { config } from './config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Canvas
export const resolution = {
  x: 64,
  y: 64,
};

const canvas = createCanvas(resolution.x, resolution.y);
export const context = canvas.getContext('2d');
context.quality = 'nearest';
context.patternQuality = 'nearest';
context.antialias = 'none';
context.imageSmoothingEnabled = false;

var fonts = {
  6: 'Berkelium1541.ttf',
  8: 'PetMe128.ttf',
  10: 'Berkelium64.ttf',
  16: 'PetMe1282Y.ttf',
  20: 'Boxy-Bold.ttf',
};
Object.values(fonts).forEach(function (fontfile) {
  registerFont(path.join(__dirname, 'assets', 'fonts', fontfile), {
    family: fontfile,
  });
});

// Emits the rendered frame to the browser preview (see pixoo64.js /stream).
export const streamBus = new EventEmitter();

// Pixoo hardware
var pixooOnline = false;
var pixooActive = false;
var lastUpdate = 0;
const pixoo = new PixooAPI(config.pixoo.host, resolution.x);

function pixooConnect(initial) {
  pixoo
    .initialize()
    .then(() => {
      setTimeout(
        function () {
          pixooOnline = true;
        },
        initial ? 0 : config.pixoo.reconnectDelay,
      );
    })
    .catch(() => {
      pixooOnline = false;
      setTimeout(pixooConnect, config.pixoo.timeout);
    });
}
pixooConnect(true);

// Set by the render loop from controls.js (e.g. the display is switched on).
export function setActive(active) {
  pixooActive = active;
}

export function pager(input, max) {
  return ((input % max) + max) % max;
}

export function display() {
  var imageData = context.getImageData(0, 0, resolution.x, resolution.y);
  streamBus.emit('display', imageData);
  if (pixooOnline) {
    if (pixooActive) {
      for (let y = 0; y < resolution.y; y++) {
        for (let x = 0; x < resolution.x; x++) {
          const pixelIndex = (y * resolution.x + x) * 4;
          const r = imageData.data[pixelIndex];
          const g = imageData.data[pixelIndex + 1];
          const b = imageData.data[pixelIndex + 2];
          const color = [r, g, b];
          pixoo.drawPixel(0 + x, 0 + y, color);
        }
      }
      if (Date.now() - lastUpdate > config.pixoo.whiteBalance.interval) {
        pixoo.setWhiteBalance(...config.pixoo.whiteBalance.rgb);
        lastUpdate = Date.now();
      }
      return Promise.race([
        pixoo.push(),
        new Promise((_, reject) =>
          setTimeout(() => reject(), config.pixoo.timeout),
        ),
      ]).catch(() => {
        pixooOnline = false;
        setTimeout(pixooConnect, config.pixoo.timeout);
      });
    }
    return Promise.resolve();
  }
  return Promise.resolve();
}

// Assets
export const assets = {};
export const gifs = {};

export function loadGifFrames(filePath) {
  const gifData = fs.readFileSync(filePath);
  const reader = new GifReader(gifData);
  var width = reader.width;
  var height = reader.height;
  var frameCount = reader.numFrames();

  const frames = [];

  for (let i = 0; i < frameCount; i++) {
    const pixels = new Uint8Array(width * height * 4);
    reader.decodeAndBlitFrameRGBA(i, pixels);
    const imageData = new ImageData(
      new Uint8ClampedArray(pixels.buffer),
      width,
      height,
    );

    frames.push({
      imageData: imageData,
      delay: reader.frameInfo(i).delay * 10,
    });
  }

  return frames;
}

glob('assets/*.{png,gif,jpg}', { cwd: __dirname }).then(function (as) {
  for (const a of as) {
    const file = path.resolve(__dirname, a);
    if (file.endsWith('.gif')) {
      assets[path.basename(file)] = loadGifFrames(file);
    } else {
      loadImage(file).then((i) => {
        assets[path.basename(file)] = i;
      });
    }
  }
});

glob('assets/gifs/*.{png,gif,jpg}', { cwd: __dirname }).then(function (as) {
  for (const a of as) {
    const file = path.resolve(__dirname, a);
    if (file.endsWith('.gif')) {
      gifs[path.basename(file)] = loadGifFrames(file);
    }
  }
});

// Drawing helpers
export function drawAsset(a, x, y, frame, alpha = 1) {
  context.globalAlpha = alpha;
  a = a || assets[a];
  if (a) {
    var as = Array.isArray(a) ? a : [a];
    frame = frame || 0;
    var a = as[frame % as.length];
    if (a.imageData) {
      context.putImageData(a.imageData, x, y);
    } else {
      context.drawImage(a, x, y);
    }
  }
  context.globalAlpha = 1;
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
  if (font === false || Object.values(fonts).indexOf(font) === -1) {
    font = fonts[size]
      ? ' "' + fonts[size] + '"'
      : fonts[size / 2]
        ? ' "' + fonts[size / 2] + '"'
        : ' sans-serif';
  } else {
    font = ' "' + font + '"';
  }
  context.font = size + 'px' + font;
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
  var combined_metrics = {
    x: x,
    y: y,
    width: 0,
    height: 0,
  };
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

  var words = text.split(' ');
  var line = '';
  var lineCount = 0;
  var maxWidth = 0;

  for (var n = 0; n < words.length; n++) {
    var testLine = line + words[n] + ' ';
    var metrics = drawText({
      mode: 'measure',
      text: testLine.trim(),
      size: size,
      font: font,
    });
    var testWidth = Math.round(metrics.width) + 1;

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
      if (outline != false) {
        drawText({
          text: line.trim(),
          x: x - 1,
          y: y + lineCount * size,
          size: size,
          font: font,
          color: outline,
          align: align,
        });
        drawText({
          text: line.trim(),
          x: x + 1,
          y: y + lineCount * size,
          size: size,
          font: font,
          color: outline,
          align: align,
        });
        drawText({
          text: line.trim(),
          x: x,
          y: y + lineCount * size - 1,
          size: size,
          font: font,
          color: outline,
          align: align,
        });
        drawText({
          text: line.trim(),
          x: x,
          y: y + lineCount * size + 1,
          size: size,
          font: font,
          color: outline,
          align: align,
        });
      } else {
        if (shadow !== false) {
          drawText({
            text: line.trim(),
            x: x,
            y: y + lineCount * size + 1,
            size: size,
            font: font,
            color: shadow,
            align: align,
          });
        }
      }
      drawText({
        text: line.trim(),
        x: x,
        y: y + lineCount * size,
        size: size,
        font: font,
        color: color,
        align: align,
      });
      combined_metrics.width = Math.max(combined_metrics.width, testWidth);
      combined_metrics.height += size;
      line = words[n] + ' ';
      lineCount++;
    } else {
      line = testLine;
    }
  }
  if (testWidth > maxWidth) {
    maxWidth = testWidth;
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

  if (outline != false) {
    drawText({
      text: line.trim(),
      x: x - 1,
      y: y + lineCount * size,
      size: size,
      font: font,
      color: outline,
      align: align,
    });
    drawText({
      text: line.trim(),
      x: x + 1,
      y: y + lineCount * size,
      size: size,
      font: font,
      color: outline,
      align: align,
    });
    drawText({
      text: line.trim(),
      x: x,
      y: y + lineCount * size - 1,
      size: size,
      font: font,
      color: outline,
      align: align,
    });
    drawText({
      text: line.trim(),
      x: x,
      y: y + lineCount * size + 1,
      size: size,
      font: font,
      color: outline,
      align: align,
    });
  } else {
    if (shadow !== false) {
      drawText({
        text: line.trim(),
        x: x,
        y: y + lineCount * size + 1,
        size: size,
        font: font,
        color: shadow,
        align: align,
      });
    }
  }
  drawText({
    text: line.trim(),
    x: x,
    y: y + lineCount * size,
    size: size,
    font: font,
    color: color,
    align: align,
  });
  combined_metrics.width = Math.max(combined_metrics.width, testWidth);
  combined_metrics.height += size;
  return combined_metrics;
}
