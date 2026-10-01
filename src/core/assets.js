// Asset loading. A directory is scanned recursively and returned as a flat
// map of forward-slash relative paths to either an Image (png/jpg) or an array
// of decoded GIF frames.

import * as fs from 'fs';
import * as path from 'path';
import { glob } from 'glob';
import { loadImage, ImageData } from 'canvas';
import { GifReader } from 'omggif';

export function loadGifFrames(filePath) {
  const gifData = fs.readFileSync(filePath);
  const reader = new GifReader(gifData);
  const width = reader.width;
  const height = reader.height;
  const frameCount = reader.numFrames();
  const frames = [];

  for (let i = 0; i < frameCount; i++) {
    const pixels = new Uint8Array(width * height * 4);
    reader.decodeAndBlitFrameRGBA(i, pixels);
    frames.push({
      imageData: new ImageData(
        new Uint8ClampedArray(pixels.buffer),
        width,
        height,
      ),
      delay: reader.frameInfo(i).delay * 10,
    });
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
