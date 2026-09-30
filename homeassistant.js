// Home Assistant connection: subscribes to all entity states, stores them in
// the shared state and forwards updates to controls.js.

import WebSocket from 'ws';
globalThis.WebSocket = WebSocket;
import {
  createConnection,
  subscribeEntities,
  createLongLivedTokenAuth,
} from 'home-assistant-js-websocket';
import { config } from './config.js';
import { state } from './state.js';
import { handleEntities } from './controls.js';

export function connectHomeAssistant() {
  (async () => {
    const auth = createLongLivedTokenAuth(
      config.homeassistant.protocol +
        '://' +
        config.homeassistant.host +
        ':' +
        config.homeassistant.port,
      config.homeassistant.token,
    );
    const setupRetry = -1;

    const connection = await createConnection({ auth, setupRetry });
    subscribeEntities(connection, (es) => {
      state.entities = es;
      handleEntities(es);
    });
  })();
}
