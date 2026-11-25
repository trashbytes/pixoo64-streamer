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

  async render(context) {
    const { action, frame, background, store, settings } = context;

    if (action === 'left') {
      await background.select(-1);
    } else if (action === 'right') {
      await background.select(1);
    } else if (action === 'select') {
      await background.toggleAutoplay();
    }

    // `panel: gif` hands the selected file to the device instead of pushing frames.
    // The panel then decodes the GIF itself, which is the only way to get more than
    // ~7 fps out of it — and it plays the art at its authored frame rate.
    //
    // The canvas is still painted: it feeds the browser preview and the toasts, and
    // the display driver suppresses only the hardware push in this mode.
    //
    // Both guards matter: `panelCapable()` keeps this a no-op when the driver is in
    // frames mode (otherwise the store would be rewritten every frame, which is a
    // whole-file write), and the store is only updated after a successful handover so
    // a failed publish is retried instead of being remembered as done.
    if (settings.panel === 'gif' && context.panelGif && context.panelCapable()) {
      const name = background.name();
      // Re-publish on a change, and whenever the panel is not already in gif mode:
      // the stored name survives a restart, but the device does not — it must be
      // handed the animation again after every boot and every frame-mode page.
      if (name && (store.get('panelGif') !== name || context.panelMode() !== 'gif')) {
        const result = await context.panelGif(`backgrounds/${name}`);
        if (result?.ok || result?.reason === 'unchanged') {
          store.set('panelGif', name);
        }
      }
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
