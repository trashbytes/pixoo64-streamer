// Global configuration for pixoo64-streamer.
//
// Required values have no default and must be provided via the environment
// (see .env.example). Everything else falls back to a sensible default so the
// app can still run out of the box. Page-specific values (Home Assistant
// entity IDs, framerate, ...) live at the top of each file in pages/, and Home
// Assistant input handling lives in controls.js.

function env(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

function envInt(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    throw new Error(
      'Environment variable ' +
        name +
        ' must be an integer, got "' +
        value +
        '".',
    );
  }
  return parsed;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      'Missing required environment variable ' +
        name +
        '. Copy .env.example to .env and run with --env-file=.env.',
    );
  }
  return value;
}

export const config = {
  homeassistant: {
    protocol: env('PIXOO_HA_PROTOCOL', 'http'),
    host: requireEnv('PIXOO_HA_IP'),
    port: envInt('PIXOO_HA_PORT', 8123),
    token: requireEnv('PIXOO_HA_TOKEN'),
  },
  pixoo: {
    host: requireEnv('PIXOO_IP'),
    timeout: envInt('PIXOO_TIMEOUT', 5000),
    reconnectDelay: envInt('PIXOO_RECONNECT_DELAY', 5000),
    whiteBalance: {
      rgb: env('PIXOO_WHITE_BALANCE', '100,100,40')
        .split(',')
        .map((value) => Number.parseInt(value.trim(), 10)),
      interval: envInt('PIXOO_WHITE_BALANCE_INTERVAL', 6 * 60 * 60 * 1000),
    },
  },
  server: {
    port: envInt('PIXOO_PREVIEW_PORT', 5000),
    host: env('PIXOO_PREVIEW_HOST', '0.0.0.0'),
  },
  client: {
    previewDelay: envInt('PIXOO_PREVIEW_DELAY', 180),
  },
};
