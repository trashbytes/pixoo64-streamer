// Home Assistant connection: long-lived token auth, entity subscription and
// one event subscription per required event type. Entity updates and events
// are both forwarded to the control engine. Reconnection uses setupRetry: -1,
// so the connection keeps retrying forever.
//
// Event subscriptions are (re)established on every "ready" event, because a
// reconnect drops them. A Set of currently-subscribed types prevents duplicates
// when a connection is already healthy.

import WebSocket from 'ws';
globalThis.WebSocket = WebSocket;
import {
  createConnection,
  subscribeEntities,
  createLongLivedTokenAuth,
} from 'home-assistant-js-websocket';
import { createLogger } from '#core/log.js';

export function createHomeAssistant({ config, state, onEntities, onEvent, log }) {
  const logger = log ?? createLogger('ha');
  const { protocol, host, port, token } = config.homeassistant;
  let connection = null;
  let connected = false;
  let stopped = false;
  // Event types with a live subscription. Exposed via status() so callers can
  // wait for the subscription they depend on instead of racing "connected".
  const subscribed = new Set();

  function eventTypes() {
    const fromTriggers = config.control.triggers
      .filter((trigger) => trigger.type === 'event')
      .map((trigger) => trigger.event_type)
      .filter(Boolean);
    return [...new Set([...fromTriggers, ...(config.homeassistant.events ?? [])])];
  }

  async function subscribeEventType(eventType) {
    if (subscribed.has(eventType)) return;
    try {
      await connection.subscribeEvents((event) => {
        onEvent?.({ event_type: eventType, data: event.data ?? {} });
      }, eventType);
      subscribed.add(eventType);
      logger.debug(`subscribed to event "${eventType}"`);
    } catch (error) {
      logger.warn(
        `could not subscribe to event "${eventType}": ${error?.message ?? error}`,
      );
    }
  }

  async function subscribeRequiredEvents() {
    for (const eventType of eventTypes()) {
      await subscribeEventType(eventType);
    }
  }

  async function connect() {
    if (stopped) return;
    if (!host) {
      logger.warn('no homeassistant.host configured, running without Home Assistant');
      return;
    }
    const url = `${protocol}://${host}:${port}`;
    try {
      const auth = createLongLivedTokenAuth(url, token);
      connection = await createConnection({ auth, setupRetry: -1 });

      connection.addEventListener('disconnected', () => {
        connected = false;
        // The server forgets the subscriptions when the socket drops; allow
        // them to be re-established on the next "ready".
        subscribed.clear();
        logger.warn('Home Assistant connection lost, reconnecting');
      });
      connection.addEventListener('ready', () => {
        connected = true;
        logger.info('Home Assistant connection established');
        subscribeRequiredEvents();
      });

      subscribeEntities(connection, (entities) => {
        state.entities = entities;
        onEntities?.(entities);
      });

      // The first "ready" may have fired during createConnection, before the
      // listener above was attached, so also subscribe here.
      connected = true;
      await subscribeRequiredEvents();
    } catch (error) {
      connected = false;
      subscribed.clear();
      logger.warn(
        `Home Assistant connection failed: ${error?.message ?? error}`,
      );
    }
  }

  function status() {
    return { configured: Boolean(host), connected, subscribedEvents: [...subscribed] };
  }

  function stop() {
    stopped = true;
    connected = false;
    subscribed.clear();
    connection?.close();
  }

  connect();

  return { status, stop, subscribeRequiredEvents };
}
