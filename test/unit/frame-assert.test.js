import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  frameDigest,
  diffSummary,
  assertSameFrame,
} from '../helpers/frame-assert.js';

function frame(paint = () => {}) {
  const buffer = Buffer.alloc(64 * 64 * 4);
  paint(buffer);
  return buffer;
}

function setPixel(buffer, x, y, rgba) {
  const offset = (y * 64 + x) * 4;
  buffer[offset] = rgba[0];
  buffer[offset + 1] = rgba[1];
  buffer[offset + 2] = rgba[2];
  buffer[offset + 3] = rgba[3];
}

test('identical frames pass and report a stable digest', () => {
  const a = frame((b) => setPixel(b, 3, 4, [10, 20, 30, 255]));
  const b = frame((buf) => setPixel(buf, 3, 4, [10, 20, 30, 255]));
  assert.equal(frameDigest(a), frameDigest(b));
  assert.doesNotThrow(() => assertSameFrame(a, b, 'identical'));
});

test('a one-pixel difference is reported as exactly one differing pixel', () => {
  const actual = frame();
  const expected = frame((b) => setPixel(b, 7, 9, [255, 0, 0, 255]));

  const summary = diffSummary(actual, expected);
  assert.equal(summary.differing, 1);
  assert.equal(summary.total, 64 * 64);
  assert.equal(summary.firstX, 7);
  assert.equal(summary.firstY, 9);

  assert.throws(
    () => assertSameFrame(actual, expected, 'one pixel'),
    (error) => {
      assert.match(error.message, /one pixel/);
      assert.match(error.message, /1\/4096 pixels differ/);
      assert.match(error.message, /first at \(7, 9\)/);
      assert.doesNotMatch(error.message, /0 0 0 0/);
      return true;
    },
  );
});

test('a large difference fails with a compact message and the first coordinate', () => {
  const actual = frame();
  const expected = frame((b) => {
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) setPixel(b, x, y, [1, 2, 3, 255]);
    }
  });

  const summary = diffSummary(actual, expected);
  assert.equal(summary.differing, 64 * 64);
  assert.equal(summary.firstX, 0);
  assert.equal(summary.firstY, 0);

  assert.throws(
    () => assertSameFrame(actual, expected, 'all pixels'),
    (error) => {
      assert.match(error.message, /all pixels/);
      assert.match(error.message, /4096\/4096 pixels differ/);
      assert.ok(error.message.length < 300, 'the failure message stays short');
      return true;
    },
  );
});

test('the digest changes when the pixels change', () => {
  const a = frame();
  const b = frame((buf) => setPixel(buf, 0, 0, [0, 0, 0, 255]));
  assert.notEqual(frameDigest(a), frameDigest(b));
});
