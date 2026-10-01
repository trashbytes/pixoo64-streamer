import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { loadPages } from '#pages/loader.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpRoot = path.join(repoRoot, 'tmp', 'unit-pages');

function pageModule({ defaultSettings = {} } = {}) {
  return [
    "import { definePage } from '#pages/page-kit.js';",
    `export default definePage(import.meta.url, {`,
    `  defaults: ${JSON.stringify(defaultSettings)},`,
    `  render() {},`,
    `});`,
  ].join('\n');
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
