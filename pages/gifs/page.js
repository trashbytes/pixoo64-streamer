import { definePage } from '#pages/page-kit.js';
import { drawAsset } from '#core/canvas.js';
import { toast } from '#core/toast.js';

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

  async render({ action, frame, background }) {
    if (action === 'left') {
      await background.select(-1);
    } else if (action === 'right') {
      await background.select(1);
    } else if (action === 'select') {
      await background.toggleAutoplay();
    }

    // The active page never receives its own backdrop(), so the page paints the
    // gif itself: standing on it must show the gif, whether the backdrop
    // selection is gifs, another page or nothing.
    const current = background.current();
    if (current) drawAsset(current.frames, 0, 0, frame);

    // A step names the background that is now behind the pages; the select
    // press reports the autoplay state it just toggled.
    if (action === 'left' || action === 'right' || action === 'switch') {
      // Registered names keep their file extension, which is noise on a toast.
      const name = background.name()?.replace(/\.gif$/i, '');
      if (name) toast(name.charAt(0).toUpperCase() + name.slice(1));
    } else if (action === 'select') {
      toast(background.autoplay() ? 'Play' : 'Pause');
    }
  },
});
