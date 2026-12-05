// Display manager. The only module that knows about hardware. Every frame is
// published on the preview bus; the Pixoo is driven only when the device is
// online, every display.active condition matches the current entities and the
// optional display.schedule window contains the current time.
//
// Two hardware modes:
//   frames - one HTTP POST per frame. Allows overlays, but is capped at ~7 fps by
//            the device's per-request cost (measured: ~150 ms for a 12 KB frame,
//            and the device serialises requests, so concurrency does not help).
//   gif    - a whole animation is published as a URL and the panel decodes it
//            itself (measured 25-28 fps sustained). Overlays are impossible: the
//            panel draws the frames, not us.
//
// In gif mode the render loop still runs and feeds the browser preview, but the
// panel is not pushed per frame — it is handed an animation and told when the next
// one is due, which is what makes playback seamless.

import { streamBus } from './preview.js';
import { createPixooDriver } from './pixoo.js';
import { createNativeGifDriver } from './native-gif.js';
import { createLogger } from '#core/log.js';
import { isWithinWindow } from '#core/time.js';

function matches(condition, entities) {
  const entity = entities[condition.entity];
  if (!entity) return false;
  const value = condition.attribute
    ? entity.attributes?.[condition.attribute]
    : entity.state;
  if (condition.equals === undefined) return true;
  return value === condition.equals;
}

const MINUTE = 60 * 1000;

export function createDisplay({
  pixooConfig,
  resolution,
  active = [],
  schedule = null,
  state,
  log,
  homeassistantConfigured = false,
  now = () => Date.now(),
  // Supplied by the server layer: encodes frames into a GIF the panel can fetch
  // and returns its URL. Absent means gif mode cannot run, so frames mode is used.
  publishGif = null,
}) {
  const logger = log ?? createLogger('display');
  const driver = createPixooDriver(pixooConfig, resolution, { log: logger });
  // Whether the panel is currently driven by whole-animation playback instead of
  // per-frame pushes. This is per page, not global: only a page that can hand over
  // a finished animation asks for it, and every other page keeps the frame path.
  let mode = 'frames';
  const gifCapable = pixooConfig.mode === 'gif' && Boolean(pixooConfig.host) && Boolean(publishGif);
  const gifDriver = gifCapable
    ? createNativeGifDriver({
      host: pixooConfig.host,
      log: createLogger('pixoo-gif'),
      getUrl: publishGif,
      // The gif driver posts directly instead of through pixoo-api, so it applies
      // the panel's white balance itself (the device resets it on a power cycle).
      whiteBalance: pixooConfig.whiteBalance,
    })
    : null;
  let activeState = false;
  let warnedNoHomeAssistant = false;

  // The window only changes once a minute, so the render loop (which calls this
  // per frame) must not build an Intl formatter every time. Cache the result for
  // the minute it was computed in.
  let scheduleStamp = -Infinity;
  let scheduleActive = true;

  function withinSchedule() {
    if (!schedule) return true;
    const stamp = Math.floor(now() / MINUTE);
    if (stamp !== scheduleStamp) {
      scheduleStamp = stamp;
      scheduleActive = isWithinWindow(schedule, new Date(stamp * MINUTE));
    }
    return scheduleActive;
  }

  function isActive(entities) {
    // Without HA configured the conditions can never be evaluated. A silently
    // dark display is the worst outcome, so treat it as active and warn once.
    // A configured-but-disconnected HA keeps returning false (fail safe).
    if (active.length > 0 && !homeassistantConfigured) {
      if (!warnedNoHomeAssistant) {
        warnedNoHomeAssistant = true;
        logger.warn(
          'display.active conditions cannot be evaluated without Home Assistant, treating the display as active',
        );
      }
      return true;
    }
    return active.every((condition) => matches(condition, entities));
  }

  // Explains why the display is (in)active: 'ok', 'no-pixoo',
  // 'ha-conditions', 'schedule' or 'no-homeassistant'.
  function reasonFor(conditionsSatisfied) {
    if (active.length > 0 && !homeassistantConfigured) return 'no-homeassistant';
    if (!conditionsSatisfied) return 'ha-conditions';
    if (!withinSchedule()) return 'schedule';
    return 'ok';
  }

  function push(imageData) {
    streamBus.emit('display', imageData);
    activeState = isActive(state.entities);
    // In gif mode the panel owns its timing. A per-frame push would compete with
    // the running animation — and it is the capped path.
    if (mode === 'gif') return Promise.resolve();
    if (driver.status().online && activeState && withinSchedule()) {
      return driver.push(imageData);
    }
    return Promise.resolve();
  }

  // Hand a finished animation to the panel and stop pushing frames. The panel keeps
  // playing it until the next one arrives, which is what removes the per-frame
  // latency ceiling entirely.
  //
  // Mode only flips on success: a failed handover must not leave the display
  // suppressing pushes, or the panel would freeze on a stale animation while nothing
  // new is sent. A failure is also throttled, because pages call this from `render`
  // and an unreachable device would otherwise be retried on every frame.
  let gifRetryAt = 0;
  async function showGif({ name, file, key }) {
    if (!gifDriver) return { ok: false, reason: 'gif-mode-disabled' };
    activeState = isActive(state.entities);
    if (!activeState || !withinSchedule()) return { ok: false, reason: 'inactive' };
    if (Date.now() < gifRetryAt) return { ok: false, reason: 'retry-wait' };

    const result = await gifDriver.show({ name, file, key });
    if (result.ok || result.reason === 'unchanged') {
      mode = 'gif';
      gifRetryAt = 0;
    } else if (result.reason !== 'busy') {
      gifRetryAt = Date.now() + 5000;
    }
    return result;
  }

  // Return to per-frame pushes (the page is no longer showing a whole animation).
  function frames() {
    if (mode === 'gif') gifDriver?.forget();
    mode = 'frames';
  }

  function status() {
    activeState = isActive(state.entities);
    const driverStatus = mode === 'gif' ? gifDriver.status() : driver.status();
    const active = activeState && withinSchedule();
    let reason = reasonFor(activeState);
    if (reason === 'ok' && !driverStatus.online) reason = 'no-pixoo';
    return {
      pixoo: { ...driverStatus, mode },
      active,
      reason,
    };
  }

  function stop() {
    driver.stop();
    gifDriver?.stop();
  }

  return { push, showGif, frames, status, stop, streamBus, gifCapable, mode: () => mode };
}
