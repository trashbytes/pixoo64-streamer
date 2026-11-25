// Configuration loading. Precedence is:
//   PIXOO_* environment variable > config.yaml > built-in default.
//
// The Home Assistant token is only ever read from the environment and must
// never appear in logs or error messages. Validation collects every problem and
// throws one error listing them all, so a bad config can be fixed in one go.
// Unknown top-level keys are reported as warnings, not errors.

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';
import { createLogger } from '#core/log.js';

const log = createLogger('config');

const DEFAULTS = {
  homeassistant: {
    protocol: 'http',
    host: '',
    port: 8123,
    events: [],
  },
  display: {
    active: [],
    schedule: null,
    rotation: {
      interval: 0,
      durations: {},
      only: [],
    },
    pixoo: {
      host: '',
      timeout: 5000,
      reconnectDelay: 5000,
      // 'frames' pushes one frame per POST (~7 fps ceiling, measured). 'gif'
      // hands the panel a whole animation to decode itself (measured 25-28 fps,
      // playing existing art at its authored rate), but cannot draw overlays.
      mode: 'frames',
      whiteBalance: {
        rgb: [100, 100, 40],
        interval: 6 * 60 * 60 * 1000,
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5000,
    // Address the panel uses to fetch animations. Empty means "the host's first
    // non-internal IPv4", which is what a LAN device should reach.
    publicHost: '',
    previewDelay: 180,
  },
  control: {
    debounce: 1000,
    triggers: [],
  },
};

const KNOWN_TOP_LEVEL = Object.keys(DEFAULTS);

function env(name) {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : value;
}

function mergeDeep(base, override) {
  if (
    override === null ||
    typeof override !== 'object' ||
    Array.isArray(override)
  ) {
    return override === undefined ? base : override;
  }
  const result = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      base[key] !== null &&
      typeof base[key] === 'object' &&
      !Array.isArray(base[key])
    ) {
      result[key] = mergeDeep(base[key], value);
    } else if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function readYaml(file) {
  if (!fs.existsSync(file)) {
    return {};
  }
  const raw = fs.readFileSync(file, 'utf8');
  const parsed = parseYaml(raw);
  return parsed && typeof parsed === 'object' ? parsed : {};
}

// Apply PIXOO_* overrides after YAML has been merged over the defaults.
function applyEnv(config) {
  const haIp = env('PIXOO_HA_IP');
  if (haIp !== undefined) config.homeassistant.host = haIp;
  const haProtocol = env('PIXOO_HA_PROTOCOL');
  if (haProtocol !== undefined) config.homeassistant.protocol = haProtocol;
  const haPort = env('PIXOO_HA_PORT');
  if (haPort !== undefined) config.homeassistant.port = Number(haPort);

  const pixooIp = env('PIXOO_IP');
  if (pixooIp !== undefined) config.display.pixoo.host = pixooIp;

  const timeout = env('PIXOO_TIMEOUT');
  if (timeout !== undefined) config.display.pixoo.timeout = Number(timeout);
  const reconnect = env('PIXOO_RECONNECT_DELAY');
  if (reconnect !== undefined) {
    config.display.pixoo.reconnectDelay = Number(reconnect);
  }

  const whiteBalance = env('PIXOO_WHITE_BALANCE');
  if (whiteBalance !== undefined) {
    config.display.pixoo.whiteBalance.rgb = whiteBalance
      .split(',')
      .map((value) => Number(value.trim()));
  }
  const whiteInterval = env('PIXOO_WHITE_BALANCE_INTERVAL');
  if (whiteInterval !== undefined) {
    config.display.pixoo.whiteBalance.interval = Number(whiteInterval);
  }

  const host = env('PIXOO_PREVIEW_HOST');
  if (host !== undefined) config.server.host = host;
  const port = env('PIXOO_PREVIEW_PORT');
  if (port !== undefined) config.server.port = Number(port);
  const delay = env('PIXOO_PREVIEW_DELAY');
  if (delay !== undefined) config.server.previewDelay = Number(delay);

  return config;
}

function isInteger(value) {
  return Number.isInteger(value);
}

// A real wall-clock time, not just two digits: `HH:MM` with HH 00..23 and
// MM 00..59.
function isClockTime(value) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function validate(config) {
  const problems = [];

  if (!isInteger(config.server.port) || config.server.port < 0) {
    problems.push(`server.port must be an integer >= 0, got ${config.server.port}`);
  }
  if (!isInteger(config.server.previewDelay) || config.server.previewDelay < 0) {
    problems.push(
      `server.previewDelay must be an integer >= 0, got ${config.server.previewDelay}`,
    );
  }

  if (!isInteger(config.homeassistant.port) || config.homeassistant.port <= 0) {
    problems.push(
      `homeassistant.port must be a positive integer, got ${config.homeassistant.port}`,
    );
  }
  if (!Array.isArray(config.homeassistant.events)) {
    problems.push('homeassistant.events must be a list');
  }

  const pixoo = config.display.pixoo;
  if (!isInteger(pixoo.timeout) || pixoo.timeout <= 0) {
    problems.push(`display.pixoo.timeout must be a positive integer, got ${pixoo.timeout}`);
  }
  if (!isInteger(pixoo.reconnectDelay) || pixoo.reconnectDelay < 0) {
    problems.push(
      `display.pixoo.reconnectDelay must be an integer >= 0, got ${pixoo.reconnectDelay}`,
    );
  }
  const rgb = pixoo.whiteBalance?.rgb;
  if (
    !Array.isArray(rgb) ||
    rgb.length !== 3 ||
    rgb.some((value) => !isInteger(value) || value < 0 || value > 255)
  ) {
    problems.push('display.pixoo.whiteBalance.rgb must be three integers 0..255');
  }
  if (!isInteger(pixoo.whiteBalance?.interval) || pixoo.whiteBalance.interval < 0) {
    problems.push('display.pixoo.whiteBalance.interval must be an integer >= 0');
  }

  if (!Array.isArray(config.display.active)) {
    problems.push('display.active must be a list of conditions');
  } else {
    config.display.active.forEach((condition, index) => {
      if (!condition || typeof condition !== 'object' || !condition.entity) {
        problems.push(`display.active[${index}] must define an entity`);
      }
    });
  }

  const schedule = config.display.schedule;
  if (schedule !== null && schedule !== undefined) {
    if (typeof schedule !== 'object' || Array.isArray(schedule)) {
      problems.push('display.schedule must be a mapping with "from" and "to"');
    } else {
      if (!isClockTime(schedule.from)) {
        problems.push(
          `display.schedule.from must be a time "HH:MM" (00:00-23:59), got ${JSON.stringify(schedule.from)}`,
        );
      }
      if (!isClockTime(schedule.to)) {
        problems.push(
          `display.schedule.to must be a time "HH:MM" (00:00-23:59), got ${JSON.stringify(schedule.to)}`,
        );
      }
      if (
        schedule.timezone !== undefined &&
        typeof schedule.timezone !== 'string'
      ) {
        problems.push('display.schedule.timezone must be a string');
      }
    }
  }

  const rotation = config.display.rotation;
  if (rotation !== null && rotation !== undefined) {
    if (typeof rotation !== 'object' || Array.isArray(rotation)) {
      problems.push('display.rotation must be a mapping');
    } else {
      if (!isInteger(rotation.interval) || rotation.interval < 0) {
        problems.push(
          `display.rotation.interval must be an integer >= 0, got ${rotation.interval}`,
        );
      }
      if (rotation.durations !== null && rotation.durations !== undefined) {
        if (
          typeof rotation.durations !== 'object' ||
          Array.isArray(rotation.durations)
        ) {
          problems.push('display.rotation.durations must be a mapping');
        } else {
          for (const [name, value] of Object.entries(rotation.durations)) {
            if (!isInteger(value) || value < 0) {
              problems.push(
                `display.rotation.durations.${name} must be an integer >= 0, got ${value}`,
              );
            }
          }
        }
      }
      if (rotation.only !== null && rotation.only !== undefined) {
        if (!Array.isArray(rotation.only)) {
          problems.push('display.rotation.only must be a list of page names');
        }
      }
    }
  }

  if (!isInteger(config.control.debounce) || config.control.debounce < 0) {
    problems.push(
      `control.debounce must be an integer >= 0, got ${config.control.debounce}`,
    );
  }
  if (!Array.isArray(config.control.triggers)) {
    problems.push('control.triggers must be a list');
  } else {
    config.control.triggers.forEach((trigger, index) => {
      const where = `control.triggers[${index}]`;
      if (!trigger || typeof trigger !== 'object') {
        problems.push(`${where} must be a mapping`);
        return;
      }
      if (trigger.type === 'state') {
        if (!trigger.entity) problems.push(`${where} (state) must define an entity`);
        if (!trigger.action) problems.push(`${where} (state) must define an action`);
        if (trigger.on && trigger.on !== 'change' && trigger.on !== 'any') {
          problems.push(`${where}.on must be 'change' or 'any'`);
        }
      } else if (trigger.type === 'event') {
        if (!trigger.event_type) {
          problems.push(`${where} (event) must define an event_type`);
        }
        if (!trigger.action) problems.push(`${where} (event) must define an action`);
      } else {
        problems.push(`${where}.type must be 'state' or 'event', got ${trigger.type}`);
      }
    });
  }

  return problems;
}

// A `durations` key that names no loaded page is a likely typo, but it may also
// simply be a disabled page, so it is a warning and never an error. The page
// names are only known after the loader has run, hence this is a separate step.
export function warnUnknownRotationPages(config, pageNames, logger = log) {
  const durations = config.display?.rotation?.durations;
  if (!durations) return [];
  const known = new Set(pageNames);
  const unknown = Object.keys(durations).filter((name) => !known.has(name));
  for (const name of unknown) {
    logger.warn(
      `display.rotation.durations names unknown page "${name}", it is ignored`,
    );
  }
  return unknown;
}

export function loadConfig({ file, envToken } = {}) {
  const configPath =
    file ?? process.env.PIXOO_CONFIG ?? './config.yaml';

  const yaml = readYaml(configPath);

  // Drop unknown top-level keys: warn about them, but never let a typo leak
  // into the runtime config.
  const knownYaml = {};
  for (const [key, value] of Object.entries(yaml)) {
    if (KNOWN_TOP_LEVEL.includes(key)) {
      knownYaml[key] = value;
    } else {
      log.warn(`unknown config key "${key}" is ignored`);
    }
  }

  const config = mergeDeep(DEFAULTS, knownYaml);
  applyEnv(config);

  const problems = validate(config);

  // The token is only meaningful with a host: without one the app runs
  // preview-only and must start with no token at all.
  const token = envToken ?? process.env.PIXOO_HA_TOKEN;
  if (config.homeassistant.host && !token) {
    problems.push(
      'PIXOO_HA_TOKEN is required (Home Assistant long-lived access token)',
    );
  }

  if (problems.length > 0) {
    const error = new Error(
      'Invalid configuration:\n' + problems.map((p) => `  - ${p}`).join('\n'),
    );
    error.problems = problems;
    throw error;
  }

  config.homeassistant.token = token;
  config.configPath = path.resolve(configPath);
  config.stateFile = env('PIXOO_STATE_FILE') ?? './db.json';
  return config;
}

export { DEFAULTS };
