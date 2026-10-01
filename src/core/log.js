// Tiny leveled logger. All messages are prefixed with [pixoo64] and written in
// English. The level is read from PIXOO_LOG_LEVEL (default 'info'); 'silent'
// suppresses everything, which is what tests use.

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

function resolveLevel() {
  const value = (process.env.PIXOO_LOG_LEVEL || 'info').toLowerCase();
  return LEVELS[value] ?? LEVELS.info;
}

function format(level, args) {
  return [`[pixoo64] ${level}:`, ...args];
}

export function createLogger(name = '') {
  const prefix = name ? `[${name}]` : '';
  const emit = (level, method, args) => {
    if (resolveLevel() > LEVELS[level]) {
      return;
    }
    if (prefix) {
      console[method](`[pixoo64]${prefix} ${level}:`, ...args);
    } else {
      console[method](...format(level, args));
    }
  };
  return {
    debug: (...args) => emit('debug', 'log', args),
    info: (...args) => emit('info', 'log', args),
    warn: (...args) => emit('warn', 'warn', args),
    error: (...args) => emit('error', 'error', args),
  };
}

export const log = createLogger();
