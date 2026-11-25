// Wires config + core + display + homeassistant + control + pages + server
// into a single runnable application. start() returns a handle whose stop()
// tears everything down so tests can boot and stop the app repeatedly.

import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';
import { context, resolution, clear } from '#core/canvas.js';
import { drawToast, toast } from '#core/toast.js';
import { createState } from '#core/state.js';
import { createBackgroundRegistry } from '#core/background.js';
import { pager, advancePage } from '#core/pager.js';
import { createRotation } from '#core/rotation.js';
import { createLogger } from '#core/log.js';
import { warnUnknownRotationPages } from '#config';
import { createDisplay } from '#display/index.js';
import { createHomeAssistant } from './homeassistant/index.js';
import { createControl } from './control/index.js';
import { loadPages } from '#pages/loader.js';
import { createServer } from './server/index.js';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultPagesDir = path.join(rootDir, 'pages');
const DEFAULT_GIF_DURATION = 60 * 1000;

// The panel fetches its animations over plain HTTP and cannot resolve 'localhost',
// so a URL handed to it must carry an address that is routable on the LAN. An
// explicit server.publicHost wins; otherwise the first non-internal IPv4 address is
// used, which is the host's real LAN address on this setup.
function lanHost(configured, fallbackHost) {
  if (configured) return configured;
  const interfaces = os.networkInterfaces();
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  if (fallbackHost && fallbackHost !== '0.0.0.0') return fallbackHost;
  return '127.0.0.1';
}

// `options.pagesDir` exists so a test can supply a synthetic pages directory.
export async function createApp(config, { pagesDir = defaultPagesDir } = {}) {
  const log = createLogger();
  const state = await createState(config.stateFile);
  const backgrounds = createBackgroundRegistry({
    db: state.db,
    state,
    log: createLogger('background'),
  });
  const homeassistantConfigured = Boolean(config.homeassistant.host);

  // Filled in once the server exists (see registerPanelUrl). The driver only calls
  // this when it is actually publishing, which is always after startup.
  let publishGifImpl = null;

  const display = createDisplay({
    pixooConfig: config.display.pixoo,
    resolution,
    active: config.display.active,
    schedule: config.display.schedule,
    state,
    log: createLogger('display'),
    homeassistantConfigured,
    // A stable function, not a captured value: it is called per publication and the
    // server registers its implementation later in startup.
    publishGif: (input) => {
      if (!publishGifImpl) throw new Error('panel gif route not ready');
      return publishGifImpl(input);
    },
  });

  // Assigned after the pages are loaded; the callbacks below only run later.
  let rotation = null;

  const control = createControl({
    config,
    db: state.db,
    state,
    pageCount: () => pages.length,
    onPageChange: () => rotation?.reset(),
    onBackdrop: () => toggleBackdrop(),
    log: createLogger('control'),
  });

  const homeassistant = createHomeAssistant({
    config,
    state,
    onEntities: (entities) => control.handleEntities(entities),
    onEvent: (event) => control.handleEvent(event),
    log: createLogger('ha'),
  });

  const pages = await loadPages(pagesDir, {
    homeassistant: { configured: homeassistantConfigured },
  });
  for (const page of pages) {
    if (!page.definition.setup) continue;
    await page.definition.setup({
      settings: page.settings,
      assets: page.assets,
      store: state.store(page.name),
      log: createLogger(`page:${page.name}`),
      registerBackground: backgrounds.registerBackground,
      background: backgrounds,
      resolution,
    });
  }

  // The autoplay interval is a setting of the gifs page, which owns the
  // background rotation.
  const gifsPage = pages.find((page) => page.name === 'gifs');
  const gifDuration = gifsPage?.settings?.gifDuration ?? DEFAULT_GIF_DURATION;

  warnUnknownRotationPages(
    config,
    pages.map((page) => page.name),
    createLogger('config'),
  );

  let frame = 0;
  let timer = null;
  let stopped = false;

  function currentIndex() {
    if (pages.length === 0) return 0;
    return pager(state.db.data.page ?? 0, pages.length);
  }

  function currentPage() {
    if (pages.length === 0) return null;
    return pages[currentIndex()];
  }

  rotation = createRotation({
    config: config.display.rotation,
    pageCount: () => pages.length,
    currentIndex,
    pageNameAt: (index) => pages[index]?.name ?? null,
    advance: (step) =>
      advancePage({ db: state.db, pageCount: pages.length, delta: step }),
    log: createLogger('rotation'),
  });

  async function injectAction(action) {
    if (action === 'backdrop') {
      await toggleBackdrop();
      return;
    }
    if (action === 'next_page' || action === 'prev_page') {
      const delta = action === 'next_page' ? 1 : -1;
      await advancePage({ db: state.db, pageCount: pages.length, delta });
      // An input-driven change must restart the rotation countdown.
      rotation.reset();
      return;
    }
    state.action = action;
  }

  // The render context a page gets. Rebuilt per call because `store` and `log`
  // are per-call objects (a page must never cache them).
  function pageContext(page, action) {
    return {
      frame,
      action,
      entities: state.entities,
      settings: page.settings,
      assets: page.assets,
      store: state.store(page.name),
      pager,
      resolution,
      framerate: page.framerate,
      background: backgrounds,
      homeassistant: {
        configured: homeassistantConfigured,
        connected: homeassistant.status().connected,
      },
      // Hands a page's own GIF file to the panel so the device decodes it itself
      // instead of receiving one frame per POST. Returns the URL it was given.
      panelGif: async (key) => {
        const file = page.gifs?.[key];
        if (!file) throw new Error(`page "${page.name}" has no gif "${key}"`);
        return display.showGif({ name: key, file, key: `${page.name}:${key}` });
      },
      // The panel's current playback mode, so a page can tell whether it still has
      // to hand over its animation (it does after a restart or a frame-mode page).
      panelMode: () => display.mode(),
      // Whether the driver can do native gif playback at all. Without this a page
      // would try to publish on every frame while the driver is pushing frames.
      panelCapable: () => display.gifCapable,
      log: createLogger(`page:${page.name}`),
    };
  }

  // The page that is drawn behind the others, or null when no backdrop is
  // selected (nothing is drawn then — never an implicit gif). The page on
  // screen never draws itself as its own backdrop.
  function backdropSource() {
    const name = state.db.data.backdrop;
    if (!name) return null;
    const candidate = pages.find((page) => page.name === name);
    if (!candidate || !candidate.definition.backdrop) return null;
    return candidate === currentPage() ? null : candidate;
  }

  let backdropErrorAt = 0;

  // Only pages that declare `background: true` get a backdrop: a page that
  // covers the whole panel would draw it and hide it in the same frame.
  async function drawBackdrop(page) {
    if (!page.background) return;

    const source = backdropSource();
    if (!source) return;

    try {
      await source.definition.backdrop(pageContext(source, ''));
    } catch (error) {
      // Runs every frame, so the message is throttled: a broken backdrop must
      // never stop the render loop or flood the log.
      if (Date.now() - backdropErrorAt > 60000) {
        backdropErrorAt = Date.now();
        log.error(
          `page "${source.name}" backdrop failed: ${error?.message ?? error}`,
        );
      }
    }
  }

  // Select long press: the active page becomes (or stops being) the backdrop.
  async function toggleBackdrop() {
    const page = currentPage();
    if (!page) return;
    if (state.db.data.backdrop === page.name) {
      // No fallback to the gif registry: off means the pages draw on nothing.
      state.db.data.backdrop = null;
      toast('BG off');
      log.info('backdrop cleared, no page is drawn behind the others');
    } else if (page.definition.backdrop) {
      state.db.data.backdrop = page.name;
      toast('BG on');
      log.info(`page "${page.name}" is drawn as the backdrop`);
    } else {
      toast('No BG');
      log.warn(
        `page "${page.name}" cannot be a backdrop (no backdrop() implementation)`,
      );
      return;
    }
    await state.db.write();
  }

  async function runFrame() {
    if (stopped) return;
    const page = currentPage();

    if (!page) {
      timer = setTimeout(runFrame, 1000);
      if (timer.unref) timer.unref();
      return;
    }

    const frameTime = 1000 / page.framerate;
    if (backgrounds.autoplay() && backgrounds.count() > 0) {
      const framesPerGif = gifDuration / frameTime;
      if (pager(frame, Math.max(1, Math.round(framesPerGif))) === 0) {
        backgrounds.advance();
      }
    }

    const action = state.action;
    state.action = '';

    // A page that does not hand the device a whole animation must return it to
    // per-frame pushes: otherwise the panel would keep playing the last GIF under
    // a page that is drawing new frames. The check runs before rendering so the
    // mode is already correct when this frame is pushed.
    if (display.mode() === 'gif' && !page.settings?.panel) {
      display.frames();
    }

    clear();
    // The backdrop is part of the frame, so it settles before the page render
    // does: one push per frame, never a half-composited one.
    await drawBackdrop(page);

    if (page.definition.render) {
      // The frame is pushed only after render() settles, so a page may be
      // async and still never tear a frame (clear + background without the
      // overlay would otherwise reach the panel while the page awaits).
      try {
        await page.definition.render(pageContext(page, action));
      } catch (error) {
        log.error(
          `page "${page.name}" render failed: ${error?.message ?? error}`,
        );
      }
    }

    drawToast();

    // stop() may run while a render is in flight: nothing may be pushed or
    // scheduled afterwards.
    if (stopped) return;

    const started = Date.now();
    try {
      await display.push(
        context.getImageData(0, 0, resolution.x, resolution.y),
      );
    } catch (error) {
      log.error(`display push failed: ${error?.message ?? error}`);
    }
    if (stopped) return;

    const elapsed = Date.now() - started;
    const delay = Math.max(0, frameTime - elapsed);
    timer = setTimeout(runFrame, delay);
    if (timer.unref) timer.unref();
    frame++;
  }

  const app = {
    config,
    state,
    pages,
    display,
    homeassistant,
    control,
    backgrounds,
    injectAction,
    currentPage,
    rotation,
    status() {
      const backdropName = state.db.data.backdrop;
      return {
        activePage: currentPage()?.name ?? null,
        backdrop:
          backdropName &&
          pages.some(
            (page) => page.name === backdropName && page.definition.backdrop,
          )
            ? backdropName
            : null,
        pages: pages.length,
        homeassistant: homeassistant.status(),
        display: { ...display.status(), rotation: rotation.status() },
      };
    },
  };

  const server = await createServer({ config, app, log });

  // The panel URL needs the server's real port, which only exists after listen().
  // A page's own GIFs are handed over unchanged (the device honours per-frame
  // delays), so they are registered once here; encoded animations are added by the
  // publisher below.
  const gifHost = lanHost(config.server.publicHost, config.server.host);
  const gifPort = () => server.fastify.server.address()?.port ?? config.server.port;
  // The request route takes a flat file name, so a page-relative key
  // ("backgrounds/x.gif") is flattened once and used for both registration and URL.
  const flattenName = (key) => String(key).replace(/[\\/]/g, '-');

  function registerPageGifs() {
    for (const page of pages) {
      for (const [key, file] of Object.entries(page.gifs ?? {})) {
        server.panelGifs.registerOriginal(flattenName(key), file);
      }
    }
  }
  registerPageGifs();

  publishGifImpl = ({ name, file }) => {
    // The original file is served as-is: re-encoding would re-time it, and the
    // device already honours per-frame delays.
    const flat = flattenName(name);
    const registered = server.panelGifs.registerOriginal(flat, file);
    if (!registered) return null;
    return `http://${gifHost}:${gifPort()}/panel/${encodeURIComponent(flat)}`;
  };

  return {
    ...app,
    async start() {
      runFrame();
      rotation.start();
      const address = await server.listen();
      return { app, address, server: server.fastify };
    },
    async stop() {
      stopped = true;
      rotation.stop();
      clearTimeout(timer);
      await server.close();
      homeassistant.stop();
      display.stop();
      await state.close();
    },
  };
}
