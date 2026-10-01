// Boots the whole app on an ephemeral port against the mock Home Assistant and
// mock Pixoo. Every test must clean up with t.after(stop).

import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { loadConfig } from '#config';
import { createApp } from '../../src/app.js';
import { startMockHa } from './mock-ha.js';
import { startMockPixoo } from './mock-pixoo.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function bootApp(options = {}) {
  const withHomeAssistant = options.homeassistant !== false;
  const ha = withHomeAssistant
    ? await startMockHa({ token: 'test-token' })
    : null;
  // Entities the app should see on its very first snapshot. Seeded before the
  // connection so `get_states` returns them and the first `onEntities` carries
  // them, which is what a restart against a live Home Assistant looks like.
  if (ha && options.entities) {
    await ha.setEntities(options.entities);
  }
  const pixoo = options.pixoo ? await startMockPixoo() : null;

  const tmpRoot = path.join(repoRoot, 'tmp');
  fs.mkdirSync(tmpRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'test-'));
  const configFile = path.join(dir, 'config.yaml');
  const stateFile = path.join(dir, 'db.json');

  const config = {
    homeassistant: {
      protocol: 'http',
      host: ha ? ha.host : '',
      port: ha ? ha.port : 8123,
      events: options.events ?? [],
    },
    display: {
      active: options.active ?? [],
      rotation: options.rotation ?? { interval: 0, durations: {}, only: [] },
      pixoo: {
        host: pixoo ? pixoo.host : '',
        timeout: 2000,
        reconnectDelay: 200,
        whiteBalance: { rgb: [100, 100, 40], interval: 0 },
      },
    },
    server: {
      host: '127.0.0.1',
      port: 0,
      previewDelay: 0,
    },
    control: options.control ?? { debounce: 0, triggers: [] },
  };

  const yaml = serialize(config);
  fs.writeFileSync(configFile, yaml);

  const savedToken = process.env.PIXOO_HA_TOKEN;
  const savedState = process.env.PIXOO_STATE_FILE;
  if (withHomeAssistant) process.env.PIXOO_HA_TOKEN = 'test-token';
  else delete process.env.PIXOO_HA_TOKEN;
  process.env.PIXOO_STATE_FILE = stateFile;

  const loaded = loadConfig({ file: configFile });

  // Restore the environment so tests do not leak into each other.
  if (savedToken === undefined) delete process.env.PIXOO_HA_TOKEN;
  else process.env.PIXOO_HA_TOKEN = savedToken;
  if (savedState === undefined) delete process.env.PIXOO_STATE_FILE;
  else process.env.PIXOO_STATE_FILE = savedState;

  const app = await createApp(loaded, options.pagesDir ? { pagesDir: options.pagesDir } : {});
  // A test needs this to subscribe to the preview bus before the first frame
  // is pushed.
  if (options.beforeStart) await options.beforeStart(app);
  const handle = await app.start();
  const address = handle.address;
  const port = typeof address === 'object' ? address.port : loaded.server.port;

  return {
    app,
    ha,
    pixoo,
    config: loaded,
    port,
    async stop() {
      await app.stop();
      if (ha) await ha.close();
      if (pixoo) await pixoo.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// Minimal YAML serializer for the (plain object) test config, so we exercise
// the real YAML loading path without hand-writing YAML strings per test.
// Arrays are written as flow sequences ("[a, b]") when they hold only scalars,
// and as block sequences when they hold objects (the control trigger list).
function serialize(value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) return serializeArray(value, indent, pad);
  if (value !== null && typeof value === 'object') {
    if (Object.keys(value).length === 0) return '{}';
    return Object.entries(value)
      .map(([key, item]) => {
        if (isBlock(item)) {
          return `${pad}${key}:\n${serialize(item, indent + 2)}`;
        }
        return `${pad}${key}: ${serialize(item, indent + 2)}`;
      })
      .join('\n');
  }
  return serializeScalar(value);
}

// A value needs its own indented block when it is a mapping, or a non-empty
// array that holds at least one object (a block sequence).
function isBlock(value) {
  if (value === null || typeof value !== 'object') return false;
  if (!Array.isArray(value)) return Object.keys(value).length > 0;
  return value.some((item) => item !== null && typeof item === 'object');
}

function serializeArray(value, indent, pad) {
  if (value.length === 0) return '[]';
  if (value.every((item) => item === null || typeof item !== 'object')) {
    return `[${value.map(serializeScalar).join(', ')}]`;
  }
  return value
    .map((item) => `${pad}- ${serialize(item, indent + 2).trimStart()}`)
    .join('\n');
}

function serializeScalar(value) {
  if (typeof value === 'string') {
    return value === '' ? "''" : JSON.stringify(value);
  }
  return String(value);
}
