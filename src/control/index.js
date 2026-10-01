// Control engine: maps Home Assistant entity updates and events to actions
// according to the declarative trigger list in config.yaml. There is no page
// that reads the input device itself.

import { createLogger } from '#core/log.js';
import { matchStateTrigger, matchEventTrigger } from './triggers.js';
import { createActionDispatcher } from './actions.js';

export function createControl({ config, db, state, pageCount, log, onPageChange }) {
  const logger = log ?? createLogger('control');
  const { debounce: globalDebounce = 1000, triggers = [] } = config.control;
  const dispatcher = createActionDispatcher({ db, state, pageCount, onPageChange });
  const lastFired = new Map();
  const previous = new Map();

  async function fire(index, trigger) {
    const debounce = trigger.debounce ?? globalDebounce;
    const now = Date.now();
    if (debounce > 0 && lastFired.has(index)) {
      if (now - lastFired.get(index) < debounce) {
        logger.debug(`trigger ${index} ignored (debounce)`);
        return;
      }
    }
    lastFired.set(index, now);
    await dispatcher.dispatch(trigger);
  }

  async function handleEntities(entities) {
    // Evaluate every trigger against the *same* snapshot of the incoming map,
    // then store the new snapshot once. Updating `previous` inside the loop
    // would make all but the first trigger on an entity compare against
    // already-updated values and never observe a change.
    const snapshot = new Map();
    for (let index = 0; index < triggers.length; index++) {
      const trigger = triggers[index];
      if (trigger.type !== 'state') continue;
      const entity = entities[trigger.entity];
      if (!entity) continue;
      if (!snapshot.has(trigger.entity)) {
        snapshot.set(trigger.entity, {
          state: entity.state,
          attributes: { ...(entity.attributes ?? {}) },
          last_changed: entity.last_changed,
          last_updated: entity.last_updated,
        });
      }
      const fired = matchStateTrigger(trigger, entity, previous.get(trigger.entity));
      if (fired !== null) {
        await fire(index, trigger);
      }
    }
    for (const [entityId, value] of snapshot) {
      previous.set(entityId, value);
    }
  }

  async function handleEvent(event) {
    for (let index = 0; index < triggers.length; index++) {
      const trigger = triggers[index];
      if (trigger.type !== 'event') continue;
      if (matchEventTrigger(trigger, event) !== null) {
        await fire(index, trigger);
      }
    }
  }

  return { handleEntities, handleEvent, dispatch: dispatcher.dispatch };
}
