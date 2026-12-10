import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { loadPages } from '#pages/loader.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpRoot = path.join(repoRoot, 'tmp', 'unit-pages');

function pageModule({ defaultSettings = {}, requires } = {}) {
  return [
    "import { definePage } from '#pages/page-kit.js';",
    `export default definePage(import.meta.url, {`,
    ...(requires ? [`  requires: ${JSON.stringify(requires)},`] : []),
    `  defaults: ${JSON.stringify(defaultSettings)},`,
    `  render() {},`,
    `});`,
  ].join('\n');
}

// Capture console.log/warn/error for the duration of fn so the loader's
// module-level logger can be observed.
function captureLogs(fn) {
  const lines = [];
  const methods = ['log', 'warn', 'error'];
  const saved = {};
  for (const method of methods) {
    saved[method] = console[method];
    console[method] = (...args) => lines.push(args.join(' '));
  }
  return Promise.resolve()
    .then(fn)
    .then(
      (value) => ({ value, lines }),
      (error) => {
        for (const method of methods) console[method] = saved[method];
        throw error;
      },
    )
    .finally(() => {
      for (const method of methods) console[method] = saved[method];
    });
}

function makeRoot(name) {
  const root = path.join(tmpRoot, `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function addPage(root, name, { page = pageModule(), config, assets = {} } = {}) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'page.js'), page);
  if (config !== undefined) fs.writeFileSync(path.join(dir, 'config.yaml'), config);
  for (const [relative, source] of Object.entries(assets)) {
    const file = path.join(dir, 'assets', relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(source, file);
  }
  return dir;
}

const samplePng = path.join(repoRoot, 'assets', 'nosignal.png');

test('pages are discovered in order, ties broken by name', async () => {
  const root = makeRoot('order');
  addPage(root, 'bravo', { config: 'order: 1\n' });
  addPage(root, 'alpha', { config: 'order: 1\n' });
  addPage(root, 'first', { config: 'order: 0\n' });

  const pages = await loadPages(root);
  assert.deepEqual(
    pages.map((p) => p.name),
    ['first', 'alpha', 'bravo'],
  );
});

test('directories starting with _ are ignored', async () => {
  const root = makeRoot('underscore');
  addPage(root, 'real');
  addPage(root, '_template');

  const pages = await loadPages(root);
  assert.deepEqual(
    pages.map((p) => p.name),
    ['real'],
  );
});

test('enabled: false is skipped', async () => {
  const root = makeRoot('disabled');
  addPage(root, 'on', { config: 'enabled: true\n' });
  addPage(root, 'off', { config: 'enabled: false\n' });

  const pages = await loadPages(root);
  assert.deepEqual(
    pages.map((p) => p.name),
    ['on'],
  );
});

test('config.yaml settings override definePage defaults', async () => {
  const root = makeRoot('settings');
  addPage(root, 'sample', {
    page: pageModule({ defaultSettings: { entity: 'sensor.default', size: 6 } }),
    config: 'settings:\n  entity: sensor.override\n',
  });

  const pages = await loadPages(root);
  assert.equal(pages[0].settings.entity, 'sensor.override');
  assert.equal(pages[0].settings.size, 6);
});

test('config.local.yaml overrides config.yaml without repeating it', async () => {
  const root = makeRoot('local-config');
  const dir = addPage(root, 'sample', {
    page: pageModule({ defaultSettings: { entity: 'sensor.default', size: 6 } }),
    config: 'framerate: 7\nsettings:\n  entity: sensor.placeholder\n  size: 8\n',
  });
  fs.writeFileSync(
    path.join(dir, 'config.local.yaml'),
    'settings:\n  entity: sensor.mine\n',
  );

  const pages = await loadPages(root);
  assert.equal(pages[0].settings.entity, 'sensor.mine');
  assert.equal(pages[0].settings.size, 8);
  assert.equal(pages[0].framerate, 7);
});

test('assets load with forward-slash relative keys', async () => {
  const root = makeRoot('assets');
  addPage(root, 'sample', {
    assets: { 'plain.png': samplePng, 'nested/deep.png': samplePng },
  });

  const pages = await loadPages(root);
  assert.deepEqual(Object.keys(pages[0].assets).sort(), ['nested/deep.png', 'plain.png']);
});

test('a broken page is reported and skipped, the rest still load', async () => {
  const root = makeRoot('broken');
  addPage(root, 'good');
  // Exports nothing -> the loader must reject it without crashing.
  addPage(root, 'bad', { page: 'export default {};\n' });

  const pages = await loadPages(root);
  assert.deepEqual(
    pages.map((p) => p.name),
    ['good'],
  );
});

test('a page requiring homeassistant is skipped when unconfigured', async () => {
  const root = makeRoot('requires-off');
  addPage(root, 'plain');
  addPage(root, 'needy', { page: pageModule({ requires: 'homeassistant' }) });

  const { value: pages, lines } = await captureLogs(() =>
    loadPages(root, { homeassistant: { configured: false } }),
  );
  assert.deepEqual(
    pages.map((p) => p.name),
    ['plain'],
  );
  const skipLines = lines.filter((line) => line.includes('needy'));
  assert.equal(skipLines.length, 1, 'exactly one log line per skipped page');
  assert.ok(skipLines[0].includes('requires homeassistant, skipping'));
});

test('a page requiring homeassistant is present when configured', async () => {
  const root = makeRoot('requires-on');
  addPage(root, 'plain');
  addPage(root, 'needy', { page: pageModule({ requires: 'homeassistant' }) });

  const pages = await loadPages(root, { homeassistant: { configured: true } });
  assert.deepEqual(
    pages.map((p) => p.name),
    ['needy', 'plain'],
  );
});

test('an unknown requirement is skipped with a warning', async () => {
  const root = makeRoot('requires-unknown');
  addPage(root, 'plain');
  addPage(root, 'typo', { page: pageModule({ requires: 'homeassitant' }) });

  const { value: pages, lines } = await captureLogs(() =>
    loadPages(root, { homeassistant: { configured: true } }),
  );
  assert.deepEqual(
    pages.map((p) => p.name),
    ['plain'],
  );
  const warnLines = lines.filter((line) => line.includes('typo'));
  assert.equal(warnLines.length, 1);
  assert.ok(warnLines[0].includes('unknown "homeassitant"'));
});
