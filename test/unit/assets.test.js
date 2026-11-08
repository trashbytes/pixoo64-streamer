import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GifReader } from 'omggif';
import { loadGifFrames } from '../../src/core/assets.js';

// test/fixtures/delta.gif is 4 frames of 8x8: red, with a 2x2 white corner
// appearing in the third one. ffmpeg's transdiff only stores the rectangles
// that changed, so every frame after the first is a delta.
const FIXTURE = new URL('../fixtures/delta.gif', import.meta.url).pathname;

// A delta frame carries one rectangle and leaves the rest of the picture to the
// previous frame. Decoding each frame into a fresh buffer punches a hole in
// everything that frame does not cover.
test('loadGifFrames composites delta frames instead of leaving holes', () => {
  const reader = new GifReader(readFileSync(FIXTURE));
  // The test only proves anything while the fixture really is delta-encoded.
  assert.ok(
    reader.frameInfo(2).width < reader.width,
    'fixture is not delta-encoded',
  );

  const frames = loadGifFrames(FIXTURE);
  assert.equal(frames.length, reader.numFrames());

  for (const [index, frame] of frames.entries()) {
    const data = frame.imageData.data;
    for (let pixel = 0; pixel < data.length / 4; pixel += 1) {
      assert.equal(data[pixel * 4 + 3], 255, `frame ${index}, pixel ${pixel} is transparent`);
    }
  }

  const at = (frame, x, y) => {
    const p = (y * reader.width + x) * 4;
    return [...frames[frame].imageData.data.slice(p, p + 3)];
  };
  const isRed = ([r, g, b]) => r > 200 && g < 64 && b < 64;
  const isWhite = ([r, g, b]) => r > 200 && g > 200 && b > 100;

  // The third frame paints a 2x2 corner; everything it does not cover keeps the
  // red of the frames before it. A per-frame buffer would leave those pixels
  // black - that is the hole this test exists for.
  assert.ok(isWhite(at(2, 0, 0)), `corner is ${at(2, 0, 0)}`);
  assert.ok(isRed(at(2, 2, 2)), `edge is ${at(2, 2, 2)}`);
  assert.ok(isRed(at(2, 7, 7)), `far corner is ${at(2, 7, 7)}`);
  // The fourth frame only restates one pixel: the corner must survive.
  assert.ok(isWhite(at(3, 0, 0)), `corner after the delta is ${at(3, 0, 0)}`);
  assert.ok(isRed(at(3, 4, 4)), `middle after the delta is ${at(3, 4, 4)}`);
});
