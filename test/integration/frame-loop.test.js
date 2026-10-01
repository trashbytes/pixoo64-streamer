import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { bootApp } from '../helpers/app.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// A page whose render suspends before it paints. If the render loop pushes the
// canvas without waiting for render() to settle, the first frame carries only
// clear() (transparent) and never the overlay. The regression this guards
// against was one in every 50 frames on the live panel (weather awaits
// store.set every 10 s).
const PAGE_JS = `
import { definePage } from '#pages/page-kit.js';
import { drawBox, resolution } from '#core/canvas.js';

export default definePage(import.meta.url, {
  async render() {
    await new Promise((resolve) => setTimeout(resolve, 5));
    drawBox({
      x: 0,
      y: 0,
      width: resolution.x,
      height: resolution.y,
      fillStyle: '#ff0000',
    });
  },
});
`;

function writeSyntheticPages() {
  const root = path.join(repoRoot, 'tmp');
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'frame-loop-'));
  const pageDir = path.join(dir, 'slow');
  fs.mkdirSync(pageDir, { recursive: true });
  fs.writeFileSync(path.join(pageDir, 'page.js'), PAGE_JS);
  fs.writeFileSync(
    path.join(pageDir, 'config.yaml'),
    'order: 0\nframerate: 5\nbackground: false\n',
  );
  return dir;
}

// Waits for the next frame on the preview bus, with a timeout so the test can
// never hang.
function waitForFrame(streamBus, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      streamBus.off('display', onFrame);
      reject(new Error('timed out waiting for a frame'));
    }, timeout);
    function onFrame(frame) {
      clearTimeout(timer);
      streamBus.off('display', onFrame);
      resolve(frame);
    }
    streamBus.on('display', onFrame);
  });
}

test('a frame is pushed only after an async render has settled', async (t) => {
  const pagesDir = writeSyntheticPages();
  let framePromise = null;

  const app = await bootApp({
    homeassistant: false,
    pagesDir,
    // Runs after createApp and before start(), so the subscription is in place
    // before the loop pushes its first frame.
    beforeStart: async (handle) => {
      framePromise = waitForFrame(handle.display.streamBus);
    },
  });
  t.after(async () => {
    await app.stop();
    fs.rmSync(pagesDir, { recursive: true, force: true });
  });

  const firstFrame = (await framePromise).data;
  assert.equal(firstFrame.length, 64 * 64 * 4);

  // The page's whole-canvas red overlay must be present in the very first
  // frame, proving the loop pushed only after render() settled.
  for (let i = 0; i < firstFrame.length; i += 4) {
    assert.equal(firstFrame[i], 255, 'red channel');
    assert.equal(firstFrame[i + 1], 0, 'green channel');
    assert.equal(firstFrame[i + 2], 0, 'blue channel');
    assert.equal(firstFrame[i + 3], 255, 'alpha channel');
  }
});
