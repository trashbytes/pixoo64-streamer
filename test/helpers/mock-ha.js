// Mock Home Assistant WebSocket server speaking the real protocol that
// home-assistant-js-websocket expects:
//   auth_required -> auth -> auth_ok
//   get_states, subscribe_events (state_changed + arbitrary types)
// Tests inject states and events deterministically.

import { WebSocketServer } from 'ws';

// Advertise a pre-2022.4 version so the client uses the get_states +
// subscribe_events("state_changed") path, which is simple to mock.
const HA_VERSION = '2022.3.0';

export async function startMockHa({ token = 'test-token' } = {}) {
  const wss = new WebSocketServer({ port: 0 });
  const sockets = new Set();
  const subscriptions = new Map(); // ws -> Map(eventType -> subscriptionId)
  let entities = {};

  function send(ws, message) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  wss.on('connection', (ws) => {
    sockets.add(ws);
    subscriptions.set(ws, new Map());
    send(ws, { type: 'auth_required', ha_version: HA_VERSION });

    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      switch (message.type) {
        case 'auth':
          if (message.access_token === token) {
            send(ws, { type: 'auth_ok', ha_version: HA_VERSION });
          } else {
            send(ws, { type: 'auth_invalid', message: 'Invalid access token' });
          }
          break;
        case 'supported_features':
          break;
        case 'get_states': {
          const states = Object.values(entities).map((entity) => ({
            entity_id: entity.entity_id,
            state: entity.state,
            attributes: entity.attributes ?? {},
            last_changed: entity.last_changed ?? new Date().toISOString(),
            last_updated: entity.last_updated ?? new Date().toISOString(),
            context: { id: 'mock', parent_id: null, user_id: null },
          }));
          send(ws, { id: message.id, type: 'result', success: true, result: states });
          break;
        }
        case 'subscribe_events': {
          const eventType = message.event_type ?? null;
          subscriptions.get(ws).set(eventType ?? '*', message.id);
          send(ws, { id: message.id, type: 'result', success: true, result: null });
          break;
        }
        case 'unsubscribe_events': {
          for (const [key, id] of subscriptions.get(ws)) {
            if (id === message.subscription) subscriptions.get(ws).delete(key);
          }
          send(ws, { id: message.id, type: 'result', success: true, result: null });
          break;
        }
        case 'ping':
          send(ws, { id: message.id, type: 'result', success: true, result: {} });
          break;
        default:
          send(ws, {
            id: message.id,
            type: 'result',
            success: false,
            error: { code: 'unknown_command', message: `unknown ${message.type}` },
          });
      }
    });

    ws.on('close', () => {
      sockets.delete(ws);
      subscriptions.delete(ws);
    });
  });

  await new Promise((resolve) => wss.once('listening', resolve));
  const { port } = wss.address();

  function broadcastEvent(eventType, data) {
    const event = {
      event_type: eventType,
      data,
      origin: 'LOCAL',
      time_fired: new Date().toISOString(),
      context: { id: 'mock', parent_id: null, user_id: null },
    };
    for (const ws of sockets) {
      for (const [key, subscriptionId] of subscriptions.get(ws)) {
        if (key === eventType || key === '*') {
          send(ws, { id: subscriptionId, type: 'event', event });
        }
      }
    }
  }

  return {
    host: '127.0.0.1',
    port,
    url: `http://127.0.0.1:${port}`,
    token,
    async setEntities(next) {
      entities = next;
    },
    async setState(entity) {
      entities[entity.entity_id] = entity;
      broadcastEvent('state_changed', {
        entity_id: entity.entity_id,
        old_state: null,
        new_state: entity,
      });
    },
    broadcastEvent,
    subscribedTypes(ws = [...sockets][0]) {
      return [...(subscriptions.get(ws)?.keys() ?? [])];
    },
    async close() {
      for (const ws of sockets) ws.terminate();
      await new Promise((resolve) => wss.close(resolve));
    },
  };
}
