# Control: mapping Home Assistant to actions

All input handling lives in the `control` section of `config.yaml`. No page reads
the input device itself, and there is no `controls.js` to edit any more. Every
Home Assistant entity update and every subscribed event is evaluated against the
declarative trigger list, and matching triggers dispatch an **action**.

```yaml
control:
  debounce: 1000            # default for every trigger, overridable per trigger
  triggers:
    - type: state
      entity: sensor.knob_1_pixoo_action
      to: [single, toggle]
      action: select
    - type: state
      entity: sensor.knob_1_pixoo_action
      to: [rotate_right]
      action: right
    - type: event
      event_type: zwave_js_value_notification
      data: { node_id: 5, value: KeyPressed2x }
      action: next_page
```

A `state` trigger must define `entity` and `action`; an `event` trigger must
define `event_type` and `action`. A trigger with any other `type`, or a missing
required field, is rejected at startup with a validation error. Unknown
top-level config keys are only warnings.

## Trigger types

### `type: state`

Fires when a Home Assistant entity is updated. Fields:

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `type` | `"state"` | yes | Selects the state trigger. |
| `entity` | `string` | yes | The `entity_id` to watch. |
| `attribute` | `string` | no | Match against this attribute instead of the state. |
| `attributes` | `object` | no | Subset match on the entity's other attributes. |
| `to` | `string \| string[]` | no | Match the entity's new value. Omitted matches any. |
| `from` | `string \| string[]` | no | Match the entity's previous value. Omitted matches any. |
| `on` | `"change" \| "any"` | no | When to fire. Default `"change"`. |
| `debounce` | `number` | no | Per-trigger debounce in ms; overrides `control.debounce`. |
| `action` | `string` | yes | The action to dispatch (or a global action). |
| `page` | `number` | no | Relative page shift applied before the action. |

`to` and `from` accept a single value or a list. A list matches when the value is
in the list.

With no `attribute`, `to`/`from` compare against `entity.state`. With
`attribute`, they compare against `entity.attributes[attribute]` instead. This is
needed for **event entities**: a modern ZHA/Z-Wave knob exposes the pressed
gesture in the `event_type` attribute while its actual state stays `unknown` (or
becomes a timestamp). A trigger without `attribute` would never see the gesture,
because the state is never the action. A missing or undefined attribute simply
never matches — it does not throw:

```yaml
- type: state
  entity: event.knob_1_pixoo_action
  attribute: event_type      # single, double, hold, rotate_left, ...
  to: [single, toggle]
  action: select
```

`attributes` is an optional **subset match** on the entity's other attributes,
so a gesture that lives in one attribute can be narrowed by another. A turn on
the author's knob reports `event_type: brightness_step` plus `direction: up` or
`direction: down`; only the listed direction fires:

```yaml
- type: state
  entity: event.knob_1_pixoo_action
  attribute: event_type
  to: [brightness_step]
  attributes: { direction: up }   # -> action right
  action: right
```

Every listed key must match, and nested objects are compared recursively. A
missing listed attribute never matches (the same rule as `attribute`), so a
trigger that names `direction` does not fire for a gesture that has no direction.
A trigger without `attributes` keeps firing for every value.

### `type: event`

Fires on a Home Assistant **event bus** event. Fields:

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `type` | `"event"` | yes | Selects the event trigger. |
| `event_type` | `string` | yes | The event type to subscribe to and match. |
| `data` | `object` | no | Optional subset match on `event.data`. |
| `debounce` | `number` | no | Per-trigger debounce in ms; overrides `control.debounce`. |
| `action` | `string` | yes | The action to dispatch (or a global action). |
| `page` | `number` | no | Relative page shift applied before the action. |

The app subscribes to exactly the event types that appear in the trigger list,
plus anything listed in `homeassistant.events`. Subscriptions are (re)established
after every reconnect; a subscription that cannot be established is logged as a
warning, never silently dropped.

`data` is a **subset match**: only the listed keys have to match, and each value
is compared for equality. Nested objects are matched recursively, so
`{ node_id: 5 }` matches an event whose `data` also contains `value`, `property`
and so on.

## Matching in detail

### `on: change` versus `on: any`

- **`on: change` (the default)** fires when the entity's state **or** its
  `last_changed` / `last_updated` timestamp has moved since the previous update.
  This is the right choice for a device that emits a new state per gesture: each
  gesture refreshes the timestamp, so repeated values still fire.
- **`on: any`** re-evaluates and fires on **every** Home Assistant update, even
  when both the state and the timestamps are unchanged. This is the legacy
  behaviour and is needed for sensors that keep the same value and do not refresh
  their timestamps — for example a device that only ever reports the same value
  and updates some unrelated attribute.

When both are considered, `to`/`from` are checked first; `on` only decides whether
an already-matching update is allowed to fire.

### `from`

`from` compares against the entity's **previous** value, as it was on the
preceding update — the previous state, or the previous attribute value when
`attribute` is set. On the very first update for an entity there is no previous
value, so a trigger that specifies `from` does not fire until the entity has been
seen at least once with a different starting value. Use `from: [idle]` to fire
only on transitions out of `idle`.

### Debouncing

The debounce window belongs to the **input source**, not to a trigger. State
triggers share one window keyed by `entity`; event triggers share one keyed by
`event_type`. The effective value is the firing trigger's own `debounce` if
present, otherwise `control.debounce` (default `1000` ms). When a trigger fires,
its input key is remembered; a later match from the same input within the window
is ignored and logged as `ignored (debounce)`. A debounce of `0` disables it.

One physical gesture can arrive as several triggers: a knob turn emits
`brightness_step` and, hundreds of milliseconds later, a follow-up gesture with a
different `event_type`. Keying by input collapses such a burst into a single
action, which is the legacy behaviour (one timestamp per input device). Two
triggers on *different* entities (or different event types) keep separate
windows.

Debouncing protects against devices that emit bursty updates, for example a
rotary knob that reports the same action several times in a few milliseconds.

## Actions

### Global actions

Two actions are handled by the control engine itself and never reach a page:

- **`next_page`** — advance the page index by one.
- **`prev_page`** — go back one page.

Both wrap around with a positive modulo, so `next_page` on the last page returns
to the first, and `prev_page` on the first page goes to the last. The new index
is persisted to `db.json`, so it survives a restart.

### The `page` shift

A trigger may carry `page`, a relative shift applied to the current page index
before its `action` is handled. Positive is forward, negative is backward, and it
wraps around. This lets a single trigger both switch pages **and** deliver an
action: the shift happens first, then the action is either handled globally or
stored as the pending page action.

```yaml
- type: state
  entity: sensor.knob_1_pixoo_action
  to: [color_temperature_step_up]
  action: switch    # delivered to the page that is now active
  page: -1          # ...which is the previous page
```

### Page actions

Every action that is not `next_page` or `prev_page` is stored as the **pending
page action** and handed to the active page's `render` context as `action` for
**exactly one frame**. The next frame sees `action === ''` unless another trigger
fired in between. Well-known action names used by the bundled pages are `select`,
`left`, `right` and `switch`, but an action can be any string a page
understands — the control engine does not interpret it.

Because the action arrives asynchronously, it is delivered to whichever page is
active at the next frame. If a trigger also carries `page`, the page is switched
first (see above), so the action lands on the newly active page.

### Missing entities and non-matching triggers

- A `state` trigger whose `entity` is not present in the incoming entity map is
  simply skipped — no error, no action.
- A trigger whose `to`, `from` or `on`/timestamp condition does not match is
  skipped.
- An `event` trigger with a different `event_type`, or whose `data` subset does
  not match, is skipped.
- A trigger that fires but has no `action` does nothing (validation requires one
  anyway).
- A global action dispatched when there are no pages loaded does nothing.

None of these cases throws or logs at error level; only debounce suppression and
subscription problems are logged.

## Worked examples

### 1. A rotary knob on an event entity

The author's knob publishes its gesture in the `event_type` attribute of
`event.knob_1_pixoo_action`; its state is `unknown`. Match the attribute:

```yaml
control:
  debounce: 1000
  triggers:
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [single, toggle]
      action: select
    # A turn carries its direction in a second attribute.
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [brightness_step]
      attributes: { direction: up }
      action: right
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [brightness_step]
      attributes: { direction: down }
      action: left
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [rotate_right]
      action: right
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [rotate_left]
      action: left
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [color_temperature_step_up]
      action: switch
      page: -1
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [color_temperature_step_down]
      action: switch
      page: 1
    - type: state
      entity: event.knob_1_pixoo_action
      attribute: event_type
      to: [double, hold]
      action: next_page
```

The legacy shape — a `sensor.knob_1_pixoo_action` whose **state** is the gesture
and which has no attributes — is mapped the same way but without `attribute`:

```yaml
- type: state
  entity: sensor.knob_1_pixoo_action
  to: [single, toggle]
  action: select
```

A knob sensor that edges forward through the same value and does not refresh its
timestamps would need `on: any` instead of the default.

### 2. A knob that publishes to the event bus

A modern Z-Wave JS device that emits `zwave_js_value_notification` never updates
a sensor, so a `state` trigger cannot see it. Map the event instead, matching
only the fields that matter:

```yaml
control:
  triggers:
    - type: event
      event_type: zwave_js_value_notification
      data:
        node_id: 5
        value: KeyPressed2x
      action: next_page
    - type: event
      event_type: zwave_js_value_notification
      data:
        node_id: 5
        value: KeyPressed1x
      action: prev_page
```

Because `data` is a subset match, the above ignores `property`, `property_key`
and every other field the event carries. A mobile-app notification button works
the same way:

```yaml
- type: event
  event_type: mobile_app_notification_action
  data:
    action: PIXOO_NEXT_PAGE
  action: next_page
```

### 3. Driving the display from a Home Assistant REST command

`POST /api/action` injects an action without the input device. It accepts a JSON
body with a string `action` and returns `{ "ok": true, "action": "<action>" }`;
a missing or empty action yields `400` with an error message. The injected action
follows exactly the same rules as a trigger: `next_page` and `prev_page` move the
page; anything else becomes the pending page action for one frame.

From Home Assistant, a `rest_command` can call it:

```yaml
rest_command:
  pixoo_next_page:
    url: http://192.168.1.20:5000/api/action
    method: POST
    headers:
      content-type: application/json
    payload: '{"action": "next_page"}'
```

Then use `service: rest_command.pixoo_next_page` from an automation, script or
dashboard button. This is also how the test suite and the browser preview's
manual controls drive the app. Add the target host and port to match your
`server.host` and `server.port`.
