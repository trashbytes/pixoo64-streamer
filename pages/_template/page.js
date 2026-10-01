// Copy-paste starting point for a new page.
//
// Copy this directory to pages/<your-page>/ (WITHOUT the leading underscore)
// and it is picked up automatically on the next start — there is no
// registration step. Directories starting with "_" are ignored by the loader,
// so this template itself is never rendered.
//
// A page is definePage(import.meta.url, { defaults, setup?, render }):
//   defaults  default values for the `settings` block of config.yaml
//   setup     optional, runs once at startup (load data, register backgrounds)
//   render    called once per frame; draw onto the shared canvas

import { definePage } from '#pages/page-kit.js';
import { resolution, drawBox, renderText } from '#core/canvas.js';

export default definePage(import.meta.url, {
  // Overridden by the `settings` block of config.yaml.
  defaults: {
    example_entity: 'sensor.example',
  },

  // Optional. Runs once at startup with { settings, assets, store, log,
  // registerBackground, background, resolution }.
  async setup({ log }) {
    log.debug('template page ready');
  },

  // Called once per frame with the render context. `action` is 'left' |
  // 'right' | 'select' | 'switch' or '' when there was no input, and is
  // consumed exactly once.
  async render({ frame, action, entities, settings, assets, store, pager }) {
    if (action === 'select') {
      await store.set('counter', store.get('counter', 0) + 1);
    }

    // Full-screen background.
    drawBox({
      x: 0,
      y: 0,
      width: resolution.x,
      height: resolution.y,
      fillStyle: 'rgba(0,0,0,0.8)',
    });

    // Read an entity value.
    const value = entities[settings.example_entity]?.state ?? '-';

    renderText({
      text: String(value),
      x: resolution.x / 2,
      y: 20,
      align: 'center',
      size: 10,
      shadow: 'rgba(0,0,0,0.5)',
    });

    // A value that toggles every two seconds, using the positive-modulo helper.
    if (pager(frame, 10) === 0) {
      renderText({
        text: String(store.get('counter', 0)),
        x: 2,
        y: 50,
        size: 6,
      });
    }
  },
});
