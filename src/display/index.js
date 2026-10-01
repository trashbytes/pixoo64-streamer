// Display manager. The only module that knows about hardware. Every frame is
// published on the preview bus; the Pixoo is driven only when the device is
// online and every display.active condition matches the current entities.

import { streamBus } from './preview.js';
import { createPixooDriver } from './pixoo.js';
import { createLogger } from '#core/log.js';

function matches(condition, entities) {
  const entity = entities[condition.entity];
  if (!entity) return false;
  const value = condition.attribute
    ? entity.attributes?.[condition.attribute]
    : entity.state;
  if (condition.equals === undefined) return true;
  return value === condition.equals;
}

export function createDisplay({
  pixooConfig,
  resolution,
  active = [],
  state,
  log,
  homeassistantConfigured = false,
}) {
  const logger = log ?? createLogger('display');
  const driver = createPixooDriver(pixooConfig, resolution, { log: logger });
  let activeState = false;
  let warnedNoHomeAssistant = false;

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

  function push(imageData) {
    streamBus.emit('display', imageData);
    activeState = isActive(state.entities);
    if (driver.status().online && activeState) {
      return driver.push(imageData);
    }
    return Promise.resolve();
  }

  function status() {
    activeState = isActive(state.entities);
    return { pixoo: driver.status(), active: activeState };
  }

  function stop() {
    driver.stop();
  }

  return { push, status, stop, streamBus };
}
