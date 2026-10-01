// Display manager. The only module that knows about hardware. Every frame is
// published on the preview bus; the Pixoo is driven only when the device is
// online, every display.active condition matches the current entities and the
// optional display.schedule window contains the current time.

import { streamBus } from './preview.js';
import { createPixooDriver } from './pixoo.js';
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
}) {
  const logger = log ?? createLogger('display');
  const driver = createPixooDriver(pixooConfig, resolution, { log: logger });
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
    if (driver.status().online && activeState && withinSchedule()) {
      return driver.push(imageData);
    }
    return Promise.resolve();
  }

  function status() {
    activeState = isActive(state.entities);
    const online = driver.status().online;
    const active = activeState && withinSchedule();
    let reason = reasonFor(activeState);
    if (reason === 'ok' && !online) reason = 'no-pixoo';
    return { pixoo: driver.status(), active, reason };
  }

  function stop() {
    driver.stop();
  }

  return { push, status, stop, streamBus };
}
