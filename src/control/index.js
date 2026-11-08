// Control engine: maps Home Assistant entity updates and events to actions
// according to the declarative trigger list in config.yaml. There is no page
// that reads the input device itself.

import { createLogger } from '#core/log.js';
import { matchStateTrigger, matchEventTrigger } from './triggers.js';
import { createActionDispatcher } from './actions.js';

export function createControl({
  config,
  db,
  state,
  pageCount,
  log,
  onPageChange,
  onBackdrop,
}) {
  const logger = log ?? createLogger('control');
  const { debounce: globalDebounce = 1000, triggers = [] } = config.control;
  const dispatcher = createActionDispatcher({
    db,
    state,
    pageCount,
    onPageChange,
    onBackdrop,
  });
  const lastFired = new Map();
  const previous = new Map();

  // The debounce window is shared by every trigger of the same input source,
  // not by trigger index: one physical gesture can arrive as several triggers
  // (a knob turn emits `brightness_step` plus a `direction` attribute, or a
  // follow-up gesture milliseconds later), so keying per input collapses such a
  // burst into one action. This restores the legacy behaviour, which kept a
  // single timestamp per input device.
  function debounceKey(trigger) {
    return trigger.type === 'event' ? `event:${trigger.event_type}` : `state:${trigger.entity}`;
  }

  // A fired action is the one thing that cannot be inspected afterwards: the
  // entity only carries the gesture, and a gesture with no matching trigger
  // looks exactly like a broken input. One line per action makes that visible.
  function describe(trigger, matched) {
    const input = trigger.entity ?? trigger.event_type;
    const attributes = Object.entries(trigger.attributes ?? {})
      .map(([key, value]) => `${key}=${value}`)
      .join(' ');
    const target = matched ?? '';
    return [
      `${input}: ${target}${attributes ? ` (${attributes})` : ''} -> ${trigger.action}`,
      trigger.page ? `${trigger.page > 0 ? '+' : ''}${trigger.page} page(s)` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  async function fire(trigger, matched) {
    const debounce = trigger.debounce ?? globalDebounce;
    const key = debounceKey(trigger);
    const now = Date.now();
    if (debounce > 0 && lastFired.has(key)) {
      if (now - lastFired.get(key) < debounce) {
        logger.debug(`trigger for ${key} ignored (debounce)`);
        return;
      }
    }
    lastFired.set(key, now);
    logger.info(describe(trigger, matched));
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
        await fire(trigger, fired);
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
      const fired = matchEventTrigger(trigger, event);
      if (fired !== null) {
        await fire(trigger, fired);
      }
    }
  }

  return { handleEntities, handleEvent, dispatch: dispatcher.dispatch };
}
