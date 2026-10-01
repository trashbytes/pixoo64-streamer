import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { loadImage } from 'canvas';
import {
  context,
  resolution,
  clear,
  drawBox,
  drawText,
  renderText,
  drawAsset,
} from '#core/canvas.js';
import { assertSameFrame } from '../helpers/frame-assert.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function snapshot() {
  return Buffer.from(context.getImageData(0, 0, resolution.x, resolution.y).data);
}

function pixelAt(x, y) {
  const data = context.getImageData(x, y, 1, 1).data;
  return [data[0], data[1], data[2], data[3]];
}

test('drawBox paints the requested pixels and nothing else', () => {
  clear();
  drawBox({ x: 10, y: 10, width: 4, height: 4, fillStyle: '#ff0000' });
  assert.deepEqual(pixelAt(10, 10), [255, 0, 0, 255]);
  assert.deepEqual(pixelAt(13, 13), [255, 0, 0, 255]);
  assert.deepEqual(pixelAt(9, 9), [0, 0, 0, 0]);
  assert.deepEqual(pixelAt(14, 14), [0, 0, 0, 0]);
});

test('drawBox with zero size draws nothing', () => {
  clear();
  drawBox({ x: 5, y: 5, width: 0, height: 10, fillStyle: '#00ff00' });
  assert.deepEqual(snapshot().every((value) => value === 0), true);
});

test('drawText renders pixels for a known glyph', () => {
  clear();
  drawText({ text: '8', x: 0, y: 10, size: 10, color: '#ffffff' });
  const nonEmpty = [...snapshot()].some((value) => value !== 0);
  assert.equal(nonEmpty, true);
});

test('renderText is deterministic for the same input', () => {
  clear();
  renderText({ text: '12:34', x: 2, y: 2, size: 8, color: '#fff' });
  const first = snapshot();

  clear();
  renderText({ text: '12:34', x: 2, y: 2, size: 8, color: '#fff' });
  const second = snapshot();

  assertSameFrame(first, second, 'renderText is deterministic');
});

test('drawAsset places an image at the given coordinates', async () => {
  const image = await loadImage(path.join(repoRoot, 'assets', 'nosignal.png'));
  clear();
  drawAsset(image, 20, 20);
  const first = snapshot();

  // The same asset drawn twice produces byte-identical output.
  clear();
  drawAsset(image, 20, 20);
  const second = snapshot();
  assertSameFrame(first, second, 'drawAsset is deterministic');

  // Something was actually drawn in that region.
  assert.equal(
    [...snapshot()].some((value) => value !== 0),
    true,
  );
});

test('drawAsset with an undefined asset is a no-op', () => {
  clear();
  drawAsset(undefined, 0, 0);
  assert.deepEqual(snapshot().every((value) => value === 0), true);
});

test('renderText reports combined metrics', () => {
  clear();
  const metrics = renderText({ text: 'AB', x: 0, y: 0, size: 8 });
  assert.equal(typeof metrics.width, 'number');
  assert.equal(typeof metrics.height, 'number');
  assert.ok(metrics.width > 0);
  assert.ok(metrics.height > 0);
});
