// Asset loading. A directory is scanned recursively and returned as a flat
// map of forward-slash relative paths to either an Image (png/jpg) or an array
// of decoded GIF frames.

import * as fs from 'fs';
import * as path from 'path';
import { glob } from 'glob';
import { loadImage, ImageData } from 'canvas';
import { GifReader } from 'omggif';

// A GIF frame may carry only the rectangle that changed since the previous one,
// and those pixels stay on screen until the disposal method says otherwise. The
// frames are therefore decoded into one persistent buffer: a delta frame
// decoded into a fresh buffer is a picture with holes in it.
export function loadGifFrames(filePath) {
  const gifData = fs.readFileSync(filePath);
  const reader = new GifReader(gifData);
  const { width, height } = reader;
  const frameCount = reader.numFrames();
  const frames = [];

  const canvas = new Uint8Array(width * height * 4);
  let previous = null;
  // Snapshot taken before a "restore to previous" frame was drawn.
  let restore = null;

  for (let i = 0; i < frameCount; i++) {
    const info = reader.frameInfo(i);

    // The previous frame's disposal applies just before this one is drawn.
    if (previous) {
      if (previous.disposal === 2) {
        // Restore to background: that frame's rectangle becomes transparent
        // again. Row by row, because the rectangle is only part of the width.
        for (let y = previous.y; y < previous.y + previous.height; y++) {
          const start = (y * width + previous.x) * 4;
          canvas.fill(0, start, start + previous.width * 4);
        }
      } else if (previous.disposal === 3 && restore) {
        canvas.set(restore);
      }
    }

    restore = info.disposal === 3 ? canvas.slice() : null;
    reader.decodeAndBlitFrameRGBA(i, canvas);
    frames.push({
      imageData: new ImageData(new Uint8ClampedArray(canvas), width, height),
      delay: info.delay * 10,
    });
    previous = info;
  }

  return frames;
}

export async function loadAssets(dir) {
  const assets = {};
  if (!fs.existsSync(dir)) {
    return assets;
  }

  const files = await glob('**/*.{png,gif,jpg,jpeg}', { cwd: dir });
  await Promise.all(
    files.map(async (relative) => {
      const key = relative.split(path.sep).join('/');
      const file = path.join(dir, relative);
      if (file.toLowerCase().endsWith('.gif')) {
        assets[key] = loadGifFrames(file);
      } else {
        assets[key] = await loadImage(file);
      }
    }),
  );

  return assets;
}
