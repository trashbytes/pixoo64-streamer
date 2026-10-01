import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { createState } from '../../src/core/state.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('createState starts from the defaults even after another state was mutated', async () => {
  const root = path.join(repoRoot, 'tmp');
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'state-'));
  const firstFile = path.join(dir, 'first.json');
  const secondFile = path.join(dir, 'second.json');

  try {
    const first = await createState(firstFile);
    assert.equal(first.db.data.page, 0);

    first.db.data.page = 1;
    first.db.data.autoplay = true;
    await first.store('clock').set('offset', 42);
    await first.close();

    const second = await createState(secondFile);
    assert.equal(second.db.data.page, 0);
    assert.equal(second.db.data.background, 0);
    assert.equal(second.db.data.autoplay, false);
    assert.deepEqual(second.db.data.pages, {});
    assert.equal(second.store('clock').get('offset', null), null);
    await second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
