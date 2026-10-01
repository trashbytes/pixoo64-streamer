import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHomeAssistant } from '../../src/homeassistant/index.js';
import { startMockHa } from '../helpers/mock-ha.js';

function baseConfig(ha, overrides = {}) {
  return {
    homeassistant: {
      protocol: 'http',
      host: ha.host,
      port: ha.port,
      token: overrides.token ?? ha.token,
      events: overrides.events ?? [],
    },
    control: {
      debounce: 0,
      triggers: overrides.triggers ?? [],
    },
  };
}

function silentLog() {
  return { debug() {}, info() {}, warn() {}, error() {} };
}

async function waitFor(predicate, timeout = 3000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) {
      throw new Error('timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('the auth handshake succeeds with the right token', async (t) => {
  const ha = await startMockHa({ token: 'right-token' });
  const state = { entities: {}, action: '' };
  const instance = createHomeAssistant({
    config: baseConfig(ha, { token: 'right-token' }),
    state,
    onEntities() {},
    onEvent() {},
    log: silentLog(),
  });
  t.after(async () => {
    instance.stop();
    await ha.close();
  });

  await waitFor(() => instance.status().connected);
  assert.equal(instance.status().connected, true);
});

test('auth fails with a wrong token', async (t) => {
  const ha = await startMockHa({ token: 'right-token' });
  const state = { entities: {}, action: '' };
  const instance = createHomeAssistant({
    config: baseConfig(ha, { token: 'wrong-token' }),
    state,
    onEntities() {},
    onEvent() {},
    log: silentLog(),
  });
  t.after(async () => {
    instance.stop();
    await ha.close();
  });

  // Give the client time to attempt the handshake and fail.
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(instance.status().connected, false);
});

test('entities arrive through subscribeEntities', async (t) => {
  const ha = await startMockHa({ token: 'test-token' });
  await ha.setEntities({
    'sensor.temperature': {
      entity_id: 'sensor.temperature',
      state: '21',
      attributes: {},
    },
  });

  const state = { entities: {}, action: '' };
  let received = null;
  const instance = createHomeAssistant({
    config: baseConfig(ha),
    state,
    onEntities: (entities) => {
      received = entities;
    },
    onEvent() {},
    log: silentLog(),
  });
  t.after(async () => {
    instance.stop();
    await ha.close();
  });

  await waitFor(() => received && received['sensor.temperature']);
  assert.equal(state.entities['sensor.temperature'].state, '21');
  assert.equal(received['sensor.temperature'].state, '21');
});

test('a subscribed event type reaches the onEvent callback', async (t) => {
  const ha = await startMockHa({ token: 'test-token' });
  const state = { entities: {}, action: '' };
  const events = [];
  const instance = createHomeAssistant({
    config: baseConfig(ha, {
      triggers: [
        { type: 'event', event_type: 'my_custom_event', action: 'next_page' },
      ],
    }),
    state,
    onEntities() {},
    onEvent: (event) => events.push(event),
    log: silentLog(),
  });
  t.after(async () => {
    instance.stop();
    await ha.close();
  });

  await waitFor(() => ha.subscribedTypes().includes('my_custom_event'));
  ha.broadcastEvent('my_custom_event', { value: 'hello' });

  await waitFor(() => events.length > 0);
  assert.equal(events[0].event_type, 'my_custom_event');
  assert.deepEqual(events[0].data, { value: 'hello' });
});

test('an unused event type is not subscribed', async (t) => {
  const ha = await startMockHa({ token: 'test-token' });
  const state = { entities: {}, action: '' };
  const instance = createHomeAssistant({
    config: baseConfig(ha, {
      triggers: [
        { type: 'event', event_type: 'used_event', action: 'next_page' },
      ],
    }),
    state,
    onEntities() {},
    onEvent() {},
    log: silentLog(),
  });
  t.after(async () => {
    instance.stop();
    await ha.close();
  });

  await waitFor(() => ha.subscribedTypes().includes('used_event'));
  const types = ha.subscribedTypes();
  assert.ok(types.includes('used_event'));
  assert.ok(types.includes('state_changed'));
  assert.ok(!types.includes('unused_event'));
});

test('event types listed in homeassistant.events are subscribed too', async (t) => {
  const ha = await startMockHa({ token: 'test-token' });
  const state = { entities: {}, action: '' };
  const instance = createHomeAssistant({
    config: baseConfig(ha, { events: ['extraneous_event'] }),
    state,
    onEntities() {},
    onEvent() {},
    log: silentLog(),
  });
  t.after(async () => {
    instance.stop();
    await ha.close();
  });

  await waitFor(() => ha.subscribedTypes().includes('extraneous_event'));
  assert.ok(ha.subscribedTypes().includes('extraneous_event'));
});
