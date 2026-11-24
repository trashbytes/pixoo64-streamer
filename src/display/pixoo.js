// Pixoo64 hardware driver. Wraps pixoo-api with reconnection, a per-frame
// push timeout and a periodic white-balance refresh. Failures never throw to
// the caller: the device is simply marked offline and a reconnect is scheduled.

import { PixooAPI } from 'pixoo-api';
import { createLogger } from '#core/log.js';

export function createPixooDriver(pixooConfig, resolution, { log } = {}) {
  const logger = log ?? createLogger('pixoo');
  const enabled = Boolean(pixooConfig.host);
  let online = false;
  let lastWhiteBalance = 0;
  let reconnectTimer = null;
  let stopped = false;
  let pixoo = null;

  if (enabled) {
    pixoo = new PixooAPI(pixooConfig.host, resolution.x);
  }

  function scheduleReconnect(delay) {
    if (stopped) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, delay);
    if (reconnectTimer.unref) reconnectTimer.unref();
  }

  // The panel keeps whatever channel it was last on, and after a power cycle that
  // is Divoom's cloud channel, where the official app's own GIFs play while our
  // pushes go into the custom channel unseen. Selecting it on connect — and again
  // every few minutes, because a device reboot does not fail a push — keeps the
  // panel on the stream this service draws.
  const CHANNEL_CUSTOM = 3;
  const CHANNEL_REFRESH_MS = 5 * 60 * 1000;
  let lastChannelSelect = 0;

  async function selectCustomChannel(force = false) {
    if (!force && Date.now() - lastChannelSelect < CHANNEL_REFRESH_MS) return;
    lastChannelSelect = Date.now();
    try {
      const res = await fetch(`http://${pixooConfig.host}/post`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Command: 'Channel/SetIndex', SelectIndex: CHANNEL_CUSTOM }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (error) {
      logger.warn(`could not select the custom channel (${error?.message ?? error})`);
    }
  }

  async function connect() {
    if (stopped || !enabled) return;
    try {
      await pixoo.initialize();
      online = true;
      logger.info(`connected to Pixoo at ${pixooConfig.host}`);
      await selectCustomChannel(true);
    } catch (error) {
      online = false;
      logger.warn(`Pixoo unavailable (${error?.message ?? error}), retrying`);
      scheduleReconnect(pixooConfig.reconnectDelay);
    }
  }

  async function refreshWhiteBalance() {
    const { interval, rgb } = pixooConfig.whiteBalance;
    if (interval > 0 && Date.now() - lastWhiteBalance > interval) {
      lastWhiteBalance = Date.now();
      try {
        await pixoo.setWhiteBalance(...rgb);
      } catch {
        online = false;
        scheduleReconnect(pixooConfig.reconnectDelay);
      }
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
    await refreshWhiteBalance();
    await selectCustomChannel();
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
