// Pixoo64 hardware driver. Wraps pixoo-api with reconnection, a per-frame
// push timeout and the white-balance refresh. Failures never throw to the
// caller: the device is simply marked offline and a reconnect is scheduled.

import { PixooAPI } from 'pixoo-api';
import { createLogger } from '#core/log.js';
import { createWhiteBalance } from './white-balance.js';

export function createPixooDriver(pixooConfig, resolution, { log } = {}) {
  const logger = log ?? createLogger('pixoo');
  const enabled = Boolean(pixooConfig.host);
  let online = false;
  let reconnectTimer = null;
  let stopped = false;
  let pixoo = null;

  if (enabled) {
    pixoo = new PixooAPI(pixooConfig.host, resolution.x);
  }

  // A power cycle resets the panel to the factory white balance and does not fail
  // a push, so the value is re-applied on every connect instead of only by the
  // interval timer. A failed apply means the device is gone: go offline so the
  // reconnect that follows applies it again.
  const balance = createWhiteBalance({
    host: pixooConfig.host,
    rgb: pixooConfig.whiteBalance.rgb,
    interval: pixooConfig.whiteBalance.interval,
    log: logger,
    onFailure: () => {
      online = false;
      scheduleReconnect(pixooConfig.reconnectDelay);
    },
  });

  function scheduleReconnect(delay) {
    if (stopped) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, delay);
    if (reconnectTimer.unref) reconnectTimer.unref();
  }

  async function connect() {
    if (stopped || !enabled) return;
    try {
      await pixoo.initialize();
      online = true;
      logger.info(`connected to Pixoo at ${pixooConfig.host}`);
      await balance.apply();
    } catch (error) {
      online = false;
      logger.warn(`Pixoo unavailable (${error?.message ?? error}), retrying`);
      scheduleReconnect(pixooConfig.reconnectDelay);
    }
  }

  async function push(imageData) {
    if (!enabled || !online) return;
    for (let y = 0; y < resolution.y; y++) {
      for (let x = 0; x < resolution.x; x++) {
        const index = (y * resolution.x + x) * 4;
        pixoo.drawPixel(
          x,
          y,
          [imageData.data[index], imageData.data[index + 1], imageData.data[index + 2]],
        );
      }
    }
    try {
      await Promise.race([
        pixoo.push(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('push timeout')), pixooConfig.timeout),
        ),
      ]);
    } catch (error) {
      online = false;
      logger.warn(`Pixoo push failed (${error?.message ?? error}), reconnecting`);
      scheduleReconnect(pixooConfig.timeout);
    }
  }

  function stop() {
    stopped = true;
    online = false;
    balance.stop();
    clearTimeout(reconnectTimer);
  }

  function status() {
    return { online: enabled && online, enabled };
  }

  // A disabled driver reports offline without ever touching the network.
  if (enabled) {
    connect();
  } else {
    logger.info('no display.pixoo.host configured, running preview-only');
  }

  return { push, stop, status, connect };
}
