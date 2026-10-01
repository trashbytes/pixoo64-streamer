// Wires config + core + display + homeassistant + control + pages + server
// into a single runnable application. start() returns a handle whose stop()
// tears everything down so tests can boot and stop the app repeatedly.

import * as path from 'path';
import { fileURLToPath } from 'url';
import { context, resolution, clear, drawAsset } from '#core/canvas.js';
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

  const display = createDisplay({
    pixooConfig: config.display.pixoo,
    resolution,
    active: config.display.active,
    schedule: config.display.schedule,
    state,
    log: createLogger('display'),
    homeassistantConfigured,
  });

  // Assigned after the pages are loaded; the callbacks below only run later.
  let rotation = null;

  const control = createControl({
    config,
    db: state.db,
    state,
    pageCount: () => pages.length,
    onPageChange: () => rotation?.reset(),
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
    if (action === 'next_page' || action === 'prev_page') {
      const delta = action === 'next_page' ? 1 : -1;
      await advancePage({ db: state.db, pageCount: pages.length, delta });
      // An input-driven change must restart the rotation countdown.
      rotation.reset();
      return;
    }
    state.action = action;
  }

  function drawBackground(page) {
    if (!page.background || backgrounds.count() === 0) return;
    const current = backgrounds.current();
    if (current) {
      drawAsset(current.frames, 0, 0, frame);
    }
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

    clear();
    drawBackground(page);

    if (page.definition.render) {
      // The frame is pushed only after render() settles, so a page may be
      // async and still never tear a frame (clear + background without the
      // overlay would otherwise reach the panel while the page awaits).
      try {
        await page.definition.render({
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
          log: createLogger(`page:${page.name}`),
        });
      } catch (error) {
        log.error(
          `page "${page.name}" render failed: ${error?.message ?? error}`,
        );
      }
    }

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
      return {
        activePage: currentPage()?.name ?? null,
        pages: pages.length,
        homeassistant: homeassistant.status(),
        display: { ...display.status(), rotation: rotation.status() },
      };
    },
  };

  const server = await createServer({ config, app, log });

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
