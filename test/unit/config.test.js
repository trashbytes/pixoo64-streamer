import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { loadConfig, DEFAULTS, warnUnknownRotationPages } from '#config';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpRoot = path.join(repoRoot, 'tmp', 'unit-config');

function writeConfig(name, contents) {
  fs.mkdirSync(tmpRoot, { recursive: true });
  const file = path.join(tmpRoot, `${name}.yaml`);
  fs.writeFileSync(file, contents);
  return file;
}

const ENV_KEYS = [
  'PIXOO_CONFIG',
  'PIXOO_HA_TOKEN',
  'PIXOO_HA_IP',
  'PIXOO_HA_PROTOCOL',
  'PIXOO_HA_PORT',
  'PIXOO_IP',
  'PIXOO_TIMEOUT',
  'PIXOO_RECONNECT_DELAY',
  'PIXOO_WHITE_BALANCE',
  'PIXOO_WHITE_BALANCE_INTERVAL',
  'PIXOO_PREVIEW_HOST',
  'PIXOO_PREVIEW_PORT',
  'PIXOO_PREVIEW_DELAY',
  'PIXOO_STATE_FILE',
];

function withEnv(values, fn) {
  const saved = {};
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, values);
  try {
    return fn();
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('missing config file yields the built-in defaults', () => {
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    const config = loadConfig({ file: path.join(tmpRoot, 'does-not-exist.yaml') });
    assert.deepEqual(config.server.host, DEFAULTS.server.host);
    assert.equal(config.server.port, DEFAULTS.server.port);
    assert.equal(config.display.pixoo.host, '');
    assert.deepEqual(config.control.triggers, []);
    assert.equal(config.homeassistant.token, 'token-1');
  });
});

test('yaml overrides defaults and is deeply merged', () => {
  const file = writeConfig(
    'merge',
    [
      'display:',
      '  pixoo:',
      '    host: 10.0.0.5',
      '    timeout: 1234',
      'server:',
      '  port: 5010',
    ].join('\n'),
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    const config = loadConfig({ file });
    assert.equal(config.display.pixoo.host, '10.0.0.5');
    assert.equal(config.display.pixoo.timeout, 1234);
    assert.equal(config.display.pixoo.reconnectDelay, DEFAULTS.display.pixoo.reconnectDelay);
    assert.equal(config.server.port, 5010);
    assert.equal(config.server.host, DEFAULTS.server.host);
  });
});

test('environment variables take precedence over yaml', () => {
  const file = writeConfig(
    'env',
    [
      'homeassistant:',
      '  host: from-yaml',
      '  port: 1111',
      'display:',
      '  pixoo:',
      '    host: pixoo-from-yaml',
      'server:',
      '  port: 4321',
    ].join('\n'),
  );
  withEnv(
    {
      PIXOO_HA_TOKEN: 'token-1',
      PIXOO_HA_IP: 'from-env',
      PIXOO_HA_PORT: '2222',
      PIXOO_IP: 'pixoo-from-env',
      PIXOO_PREVIEW_PORT: '5010',
      PIXOO_PREVIEW_DELAY: '99',
    },
    () => {
      const config = loadConfig({ file });
      assert.equal(config.homeassistant.host, 'from-env');
      assert.equal(config.homeassistant.port, 2222);
      assert.equal(config.display.pixoo.host, 'pixoo-from-env');
      assert.equal(config.server.port, 5010);
      assert.equal(config.server.previewDelay, 99);
    },
  );
});

test('white balance parses "r,g,b" and invalid values list every problem', () => {
  const file = writeConfig(
    'white-balance',
    ['display:', '  pixoo:', '    whiteBalance:', '      rgb: [1, 2, 300]'].join('\n'),
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    assert.throws(
      () => loadConfig({ file }),
      (error) => {
        assert.ok(error.problems.some((p) => p.includes('whiteBalance.rgb')));
        return true;
      },
    );
  });
});

test('validation lists several problems at once', () => {
  const file = writeConfig(
    'broken',
    [
      'homeassistant:',
      '  port: not-a-number',
      'server:',
      '  port: -5',
      '  previewDelay: -1',
      'control:',
      '  debounce: -3',
      '  triggers:',
      '    - type: state',
      '      action: select',
      '    - type: bogus',
      '      action: nope',
    ].join('\n'),
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    try {
      loadConfig({ file });
      assert.fail('expected loadConfig to throw');
    } catch (error) {
      assert.ok(error.problems.length >= 5, `expected many problems, got ${error.problems.length}`);
      assert.ok(error.problems.some((p) => p.includes('server.port')));
      assert.ok(error.problems.some((p) => p.includes('server.previewDelay')));
      assert.ok(error.problems.some((p) => p.includes('homeassistant.port')));
      assert.ok(error.problems.some((p) => p.includes('control.debounce')));
      assert.ok(error.problems.some((p) => p.includes('must define an entity')));
      assert.ok(error.problems.some((p) => p.includes("must be 'state' or 'event'")));
    }
  });
});

test('the token never appears in the error text', () => {
  const secret = 'super-secret-token-value';
  const file = writeConfig('invalid-secret', 'server:\n  port: -1\n');
  withEnv({ PIXOO_HA_TOKEN: secret }, () => {
    try {
      loadConfig({ file });
      assert.fail('expected loadConfig to throw');
    } catch (error) {
      assert.ok(!error.message.includes(secret));
      assert.ok(!JSON.stringify(error.problems).includes(secret));
    }
  });
});

test('a configured host without a token is a validation error', () => {
  const file = writeConfig('host-no-token', 'homeassistant:\n  host: ha.local\n');
  withEnv({}, () => {
    try {
      loadConfig({ file });
      assert.fail('expected loadConfig to throw');
    } catch (error) {
      assert.ok(error.message.includes('PIXOO_HA_TOKEN'));
    }
  });
});

test('no host and no token loads without Home Assistant', () => {
  withEnv({}, () => {
    const config = loadConfig({ file: path.join(tmpRoot, 'nope.yaml') });
    assert.equal(config.homeassistant.host, '');
    assert.equal(config.homeassistant.token, undefined);
  });
});

test('an omitted display.schedule is fine and defaults to null', () => {
  const file = writeConfig('no-schedule', 'display:\n  active: []\n');
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    const config = loadConfig({ file });
    assert.equal(config.display.schedule, null);
  });
});

test('a valid display.schedule is parsed', () => {
  const file = writeConfig(
    'schedule-ok',
    [
      'display:',
      '  schedule:',
      "    from: '07:00'",
      "    to: '23:00'",
      '    timezone: Europe/Berlin',
    ].join('\n'),
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    const config = loadConfig({ file });
    assert.deepEqual(config.display.schedule, {
      from: '07:00',
      to: '23:00',
      timezone: 'Europe/Berlin',
    });
  });
});

test('a malformed display.schedule is rejected with a clear message', () => {
  const file = writeConfig(
    'schedule-bad',
    ['display:', '  schedule:', '    from: 7am', "    to: '25:00'"].join('\n'),
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    try {
      loadConfig({ file });
      assert.fail('expected loadConfig to throw');
    } catch (error) {
      assert.ok(error.problems.some((p) => p.includes('display.schedule.from')));
      assert.ok(error.problems.some((p) => p.includes('display.schedule.to')));
    }
  });
});

test('a schedule with no from/to is rejected', () => {
  const file = writeConfig('schedule-empty', 'display:\n  schedule:\n    timezone: UTC\n');
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    assert.throws(
      () => loadConfig({ file }),
      (error) => {
        assert.ok(error.problems.some((p) => p.includes('display.schedule.from')));
        assert.ok(error.problems.some((p) => p.includes('display.schedule.to')));
        return true;
      },
    );
  });
});

test('display.rotation defaults to off with no durations and no allowlist', () => {
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    const config = loadConfig({ file: path.join(tmpRoot, 'nope-rotation.yaml') });
    assert.deepEqual(config.display.rotation, {
      interval: 0,
      durations: {},
      only: [],
    });
  });
});

test('a valid display.rotation is parsed', () => {
  const file = writeConfig(
    'rotation-ok',
    [
      'display:',
      '  rotation:',
      '    interval: 30000',
      '    durations:',
      '      gifs: 60000',
      '      clock: 15000',
      '    only: [gifs, clock]',
    ].join('\n'),
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    const config = loadConfig({ file });
    assert.deepEqual(config.display.rotation, {
      interval: 30000,
      durations: { gifs: 60000, clock: 15000 },
      only: ['gifs', 'clock'],
    });
  });
});

test('a negative rotation interval is rejected', () => {
  const file = writeConfig('rotation-bad-interval', 'display:\n  rotation:\n    interval: -1\n');
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    try {
      loadConfig({ file });
      assert.fail('expected loadConfig to throw');
    } catch (error) {
      assert.ok(
        error.problems.some((p) => p.includes('display.rotation.interval')),
      );
    }
  });
});

test('a negative rotation duration is rejected with the page name', () => {
  const file = writeConfig(
    'rotation-bad-duration',
    ['display:', '  rotation:', '    durations:', '      clock: -5'].join('\n'),
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    try {
      loadConfig({ file });
      assert.fail('expected loadConfig to throw');
    } catch (error) {
      assert.ok(
        error.problems.some((p) => p.includes('display.rotation.durations.clock')),
      );
    }
  });
});

test('a non-numeric rotation interval is rejected', () => {
  const file = writeConfig(
    'rotation-bad-type',
    "display:\n  rotation:\n    interval: soon\n",
  );
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    assert.throws(
      () => loadConfig({ file }),
      (error) => {
        assert.ok(error.problems.some((p) => p.includes('display.rotation.interval')));
        return true;
      },
    );
  });
});

test('an unknown rotation duration page name is a warning, not an error', () => {
  const warnings = [];
  const logger = {
    debug() {},
    info() {},
    warn: (message) => warnings.push(message),
    error() {},
  };
  const config = {
    display: { rotation: { interval: 1000, durations: { clock: 5000, mystery: 1 } } },
  };
  const unknown = warnUnknownRotationPages(config, ['gifs', 'clock'], logger);
  assert.deepEqual(unknown, ['mystery']);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('mystery'));
});

test('unknown top-level keys are warnings, not errors', () => {
  const file = writeConfig('unknown', 'mysteryKey: 42\n');
  withEnv({ PIXOO_HA_TOKEN: 'token-1' }, () => {
    const config = loadConfig({ file });
    assert.equal(config.mysteryKey, undefined);
    assert.equal(config.homeassistant.token, 'token-1');
  });
});
