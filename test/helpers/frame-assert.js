// Compact frame assertions for the pixel-snapshot tests.
//
// Comparing raw 16 KiB Buffers with assert.deepEqual is fine when the frames
// match, but a real regression makes it spend seconds building a 16 384-line hex
// dump. These helpers compare short digests instead and, on failure, report only
// the differing-pixel count and the first differing coordinate.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const WIDTH = 64;
const HEIGHT = 64;
const CHANNELS = 4;
const PIXELS = WIDTH * HEIGHT;

function asBuffer(value) {
  return Buffer.isBuffer(value) ? value : Buffer.from(value);
}

// Short sha256 hex digest of the pixels.
export function frameDigest(buffer) {
  return createHash('sha256').update(asBuffer(buffer)).digest('hex').slice(0, 12);
}

// Counts pixels whose RGBA tuple differs and finds the first such pixel.
// Reading offsets directly keeps this O(pixels) without allocating a per-byte
// diff array for the failure message.
export function diffSummary(actual, expected) {
  const a = asBuffer(actual);
  const b = asBuffer(expected);

  let differing = 0;
  let firstX = -1;
  let firstY = -1;

  for (let pixel = 0; pixel < PIXELS; pixel++) {
    const offset = pixel * CHANNELS;
    const same =
      a[offset] === b[offset] &&
      a[offset + 1] === b[offset + 1] &&
      a[offset + 2] === b[offset + 2] &&
      a[offset + 3] === b[offset + 3];
    if (same) continue;
    if (firstX === -1) {
      firstX = pixel % WIDTH;
      firstY = Math.floor(pixel / WIDTH);
    }
    differing++;
  }

  return { differing, total: PIXELS, firstX, firstY };
}

// Fails with a compact, readable message naming the label, how many pixels
// differ, the first differing coordinate and both digests. The fast path is a
// digest comparison, so identical frames cost one hash and no diff at all.
export function assertSameFrame(actual, expected, label = 'frame') {
  const actualDigest = frameDigest(actual);
  const expectedDigest = frameDigest(expected);
  if (actualDigest === expectedDigest) return;

  const { differing, total, firstX, firstY } = diffSummary(actual, expected);
  assert.fail(
    `${label}: frames differ — ${differing}/${total} pixels differ, first at ` +
      `(${firstX}, ${firstY}); actual ${actualDigest} != expected ${expectedDigest}`,
  );
}
