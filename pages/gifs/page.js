import { definePage } from '#pages/page-kit.js';
import { drawAsset } from '#core/canvas.js';

const INDICATOR_MS = 2000;

export default definePage(import.meta.url, {
  defaults: {
    gifDuration: 60 * 1000,
  },

  // The gifs page is the only page that registers backgrounds. Every GIF under
  // assets/backgrounds/ becomes a selectable background, in sorted order.
  async setup({ assets, registerBackground }) {
    const names = Object.keys(assets)
      .filter((key) => key.startsWith('backgrounds/') && key.endsWith('.gif'))
      .sort();
    for (const key of names) {
      registerBackground(key.replace('backgrounds/', ''), assets[key]);
    }
  },

  // `backdrop: true`: while gifs is the selected backdrop (the default), every
  // page with `background: true` is composited over the current gif. Before
  // backdrops existed the core drew it; now the page that owns the registry
  // does, so both directions use the same path.
  backdrop({ frame, background }) {
    const current = background.current();
    if (current) {
      drawAsset(current.frames, 0, 0, frame);
    }
  },

  async render({ action, assets, store, background }) {
    if (
      action === 'switch' ||
      action === 'left' ||
      action === 'right' ||
      action === 'select'
    ) {
      await store.set('indicator', Date.now());
    }
    if (action === 'left') {
      await background.select(-1);
    }
    if (action === 'right') {
      await background.select(1);
    }
    if (action === 'select') {
      await background.toggleAutoplay();
    }

    if (Date.now() - store.get('indicator', 0) < INDICATOR_MS) {
      if (background.autoplay()) {
        drawAsset(assets['play.png'], 54, 53);
      } else {
        drawAsset(assets['pause.png'], 53, 53);
      }
    }
  },
});
