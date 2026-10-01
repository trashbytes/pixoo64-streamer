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

export function createDisplay({ pixooConfig, resolution, active = [], state, log }) {
  const logger = log ?? createLogger('display');
  const driver = createPixooDriver(pixooConfig, resolution, { log: logger });
  let activeState = false;

  function isActive(entities) {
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
