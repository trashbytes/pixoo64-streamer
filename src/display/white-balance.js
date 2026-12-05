// White balance. The panel resets it to the factory setting on every power cycle
// and a device reboot does not fail a push, so the interval timer alone lets the
// panel run on the factory value until the next tick. The value is therefore
// applied on every (re)connect as well, and kept fresh by its own timer.
//
// Posts directly instead of going through pixoo-api, because the gif driver has no
// client object and both drivers must apply exactly the same command.

import { createLogger } from '#core/log.js';

export function createWhiteBalance({ host, rgb, interval, log, onFailure = null }) {
  const logger = log ?? createLogger('white-balance');
  let timer = null;
  let stopped = false;

  async function post() {
    const res = await fetch(`http://${host}/post`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Command: 'Device/SetWhiteBalance',
        RValue: rgb[0],
        GValue: rgb[1],
        BValue: rgb[2],
      }),
      signal: AbortSignal.timeout(5000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep the text for the error */ }
    if (json?.error_code !== 0) {
      throw new Error(`device rejected Device/SetWhiteBalance: ${text.slice(0, 140)}`);
    }
  }

  // Applies the configured value. Never throws: `onFailure` lets the owning driver
  // react (the frame driver goes offline and reconnects, which re-applies it), and
  // the return value says whether it worked.
  async function apply() {
    if (stopped || !host) return false;
    try {
      await post();
      logger.debug(`white balance applied (${rgb.join(',')})`);
      return true;
    } catch (error) {
      logger.warn(`could not apply the white balance (${error?.message ?? error})`);
      onFailure?.();
      return false;
    }
  }

  function start() {
    if (stopped || !host || !(interval > 0)) return;
    clearInterval(timer);
    timer = setInterval(apply, interval);
    if (timer.unref) timer.unref();
  }

  function stop() {
    stopped = true;
    clearInterval(timer);
  }

  if (host && interval > 0) start();

  return { apply, start, stop };
}
