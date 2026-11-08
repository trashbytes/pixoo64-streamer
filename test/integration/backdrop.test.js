import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { bootApp } from '../helpers/app.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// A page that declares itself a backdrop and fills the canvas red, and one that
// paints a small green corner: whatever the second page does not cover must
// still be the first page's red.
const BACKDROP_PAGE = `
import { definePage } from '#pages/page-kit.js';
import { drawBox, resolution } from '#core/canvas.js';

export default definePage(import.meta.url, {
  render() {},
  backdrop() {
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

const PLAIN_PAGE = `
import { definePage } from '#pages/page-kit.js';

export default definePage(import.meta.url, {
  render() {},
});
`;

const FRONT_PAGE = `
import { definePage } from '#pages/page-kit.js';
import { drawBox } from '#core/canvas.js';

export default definePage(import.meta.url, {
  render() {
    drawBox({ x: 0, y: 0, width: 8, height: 8, fillStyle: '#00ff00' });
  },
});
`;

function writePages() {
  const root = path.join(repoRoot, 'tmp');
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'backdrop-'));
  for (const [name, source, config] of [
    ['bg', BACKDROP_PAGE, 'order: 0\nframerate: 5\nbackground: true\nbackdrop: true\n'],
    ['front', FRONT_PAGE, 'order: 1\nframerate: 5\nbackground: true\n'],
    ['plain', PLAIN_PAGE, 'order: 2\nframerate: 5\nbackground: false\n'],
  ]) {
    const pageDir = path.join(dir, name);
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, 'page.js'), source);
    fs.writeFileSync(path.join(pageDir, 'config.yaml'), config);
  }
  return dir;
}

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

function pixel(frame, x, y) {
  const offset = (y * 64 + x) * 4;
  return [...frame.slice(offset, offset + 4)];
}

test('a backdrop page is drawn under the page on screen', async (t) => {
  const pagesDir = writePages();
  let framePromise = null;

  const app = await bootApp({
    homeassistant: false,
    pagesDir,
    beforeStart: async (handle) => {
      handle.state.db.data.page = 1; // "front"
      handle.state.db.data.backdrop = 'bg';
      framePromise = waitForFrame(handle.display.streamBus);
    },
  });
  t.after(async () => {
    await app.stop();
    fs.rmSync(pagesDir, { recursive: true, force: true });
  });

  const frame = (await framePromise).data;
  assert.deepEqual(pixel(frame, 2, 2), [0, 255, 0, 255], 'front page corner');
  assert.deepEqual(pixel(frame, 32, 32), [255, 0, 0, 255], 'backdrop pixel');
});

// "BG off" must leave the page on its own pixels: no implicit gif, no page
// rendered behind it — that is what makes a backdrop switch free the decoder.
test('no backdrop draws nothing behind the pages', async (t) => {
  const pagesDir = writePages();
  let framePromise = null;

  const app = await bootApp({
    homeassistant: false,
    pagesDir,
    beforeStart: async (handle) => {
      handle.state.db.data.page = 1; // "front": a green corner, nothing else
      handle.state.db.data.backdrop = null;
      framePromise = waitForFrame(handle.display.streamBus);
    },
  });
  t.after(async () => {
    await app.stop();
    fs.rmSync(pagesDir, { recursive: true, force: true });
  });

  const frame = (await framePromise).data;
  assert.deepEqual(pixel(frame, 2, 2), [0, 255, 0, 255], 'front page corner');

  // Count opaque pixels: the page paints exactly its 8x8 corner, so any other
  // opaque pixel would have to come from a backdrop that must not be drawn.
  const painted = [];
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      if (frame[(y * 64 + x) * 4 + 3] !== 0) painted.push(`${x},${y}`);
    }
  }
  assert.equal(painted.length, 8 * 8, 'only the page itself may be painted');
  assert.equal(
    painted.every((coordinate) => {
      const [x, y] = coordinate.split(',').map(Number);
      return x < 8 && y < 8;
    }),
    true,
    'nothing outside the page corner may be painted',
  );
});

// The panel has no status line: a global action must confirm itself, or the
// long press looks like nothing happened.
test('a backdrop change draws a confirmation over the current page', async (t) => {
  const pagesDir = writePages();

  const app = await bootApp({
    homeassistant: false,
    pagesDir,
    // "plain" paints nothing, so any lit pixel comes from the confirmation.
    beforeStart: async (handle) => {
      handle.state.db.data.page = 2;
    },
  });
  t.after(async () => {
    await app.stop();
    fs.rmSync(pagesDir, { recursive: true, force: true });
  });

  const bus = app.app.display.streamBus;
  const blank = await waitForFrame(bus);
  assert.equal(
    [...blank.data].every((value) => value === 0),
    true,
    'the plain page must not paint anything',
  );

  const lit = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      bus.off('display', onFrame);
      reject(new Error('no confirmation frame within 5s'));
    }, 5000);
    function onFrame(frame) {
      if ([...frame.data].every((value) => value === 0)) return;
      clearTimeout(timer);
      bus.off('display', onFrame);
      resolve(frame);
    }
    bus.on('display', onFrame);
  });

  await fetch(`http://127.0.0.1:${app.port}/api/action`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'backdrop' }),
  });

  const notice = await lit;
  assert.equal(notice.data.length, 64 * 64 * 4);
});

test('the backdrop action selects the active page and clears it again', async (t) => {
  const pagesDir = writePages();

  const app = await bootApp({ homeassistant: false, pagesDir });
  t.after(async () => {
    await app.stop();
    fs.rmSync(pagesDir, { recursive: true, force: true });
  });

  const status = async () =>
    (await fetch(`http://127.0.0.1:${app.port}/api/status`)).json();
  const action = (name) =>
    fetch(`http://127.0.0.1:${app.port}/api/action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: name }),
    });

  // The active page (bg) can be a backdrop; a second press clears it again.
  await action('backdrop');
  assert.equal((await status()).backdrop, 'bg');
  await action('backdrop');
  assert.equal((await status()).backdrop, null);

  // "front" declares no backdrop: the press must not select it.
  await action('next_page');
  await action('backdrop');
  const after = await status();
  assert.equal(after.activePage, 'front');
  assert.equal(after.backdrop, null);
});
