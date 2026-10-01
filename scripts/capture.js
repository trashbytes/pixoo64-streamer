#!/usr/bin/env node
// Headless frame capture for visual verification without hardware.
//
// Connect to a running instance:
//   node scripts/capture.js --port 5010 --frames 5 --out tmp/frames
//
// Or boot the app in-process (uses config.yaml / .env like npm start):
//   node scripts/capture.js --boot --frames 3 --out tmp/frames

import * as fs from 'fs';
import * as path from 'path';
import { parseArgs } from 'util';
import WebSocket from 'ws';
import { createCanvas } from 'canvas';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '5010' },
    host: { type: 'string', default: '127.0.0.1' },
    frames: { type: 'string', default: '5' },
    out: { type: 'string', default: 'tmp/frames' },
    boot: { type: 'boolean', default: false },
    timeout: { type: 'string', default: '10000' },
  },
});

const frameCount = Number.parseInt(values.frames, 10);
const timeout = Number.parseInt(values.timeout, 10);
const outDir = path.resolve(values.out);

async function boot() {
  const { start } = await import('../src/index.js');
  const handle = await start();
  const address = handle.address;
  const port = typeof address === 'object' ? address.port : Number(values.port);
  return { handle, port };
}

async function capture(port, host) {
  fs.mkdirSync(outDir, { recursive: true });
  const canvas = createCanvas(64, 64);
  const ctx = canvas.getContext('2d');

  return await new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${host}:${port}/stream`);
    socket.binaryType = 'arraybuffer';
    const written = [];
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`timed out after writing ${written.length} frame(s)`));
    }, timeout);

    socket.on('message', (data) => {
      const pixels = new Uint8ClampedArray(data);
      const imageData = ctx.createImageData(64, 64);
      imageData.data.set(pixels);
      ctx.putImageData(imageData, 0, 0);
      const file = path.join(outDir, `frame-${String(written.length).padStart(3, '0')}.png`);
      fs.writeFileSync(file, canvas.toBuffer('image/png'));
      written.push(file);

      if (written.length >= frameCount) {
        clearTimeout(timer);
        socket.close();
        resolve(written);
      }
    });

    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function main() {
  let booted = null;
  let port = Number(values.port);
  if (values.boot) {
    booted = await boot();
    port = booted.port;
  }

  try {
    const files = await capture(port, values.host);
    for (const file of files) {
      console.log(file);
    }
  } finally {
    if (booted) {
      await booted.handle.stop();
    }
  }
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exit(1);
});
