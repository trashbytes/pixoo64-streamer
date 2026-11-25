// Fastify server: the browser preview, the /stream WebSocket and the JSON API.

import * as path from 'path';
import { fileURLToPath } from 'url';
import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { streamBus } from '#display/preview.js';
import { registerPanelGifRoutes } from './panel-gifs.js';

const publicDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'public',
);

export async function createServer({ config, app, log }) {
  const fastify = Fastify({ logger: false });

  await fastify.register(fastifyWebsocket);

  await fastify.register(async (instance) => {
    instance.get('/stream', { websocket: true }, (socket) => {
      const sendFrame = (imageData) => {
        if (socket.readyState === 1 && socket.bufferedAmount === 0) {
          socket.send(imageData.data.buffer);
        }
      };
      streamBus.on('display', sendFrame);
      socket.on('close', () => {
        streamBus.removeListener('display', sendFrame);
      });
    });
  });

  await fastify.register(fastifyStatic, {
    root: publicDir,
    prefix: '/',
    index: ['index.html'],
  });

  // The panel fetches its animations from this route, so it has to exist before
  // the app hands out any URL.
  const panelGifs = registerPanelGifRoutes(fastify, {
    cacheDir: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.panel-cache'),
    log,
  });

  fastify.get('/config.js', (request, reply) => {
    reply
      .type('application/javascript')
      .send(`window.PIXOO_PREVIEW_DELAY = ${config.server.previewDelay};`);
  });

  fastify.get('/health', () => ({ status: 'ok' }));

  fastify.get('/api/status', () => app.status());

  fastify.get('/api/pages', () =>
    app.pages.map((page) => ({
      name: page.name,
      order: page.order,
      framerate: page.framerate,
      enabled: page.enabled,
      backdrop: page.backdrop,
    })),
  );

  fastify.post('/api/action', async (request, reply) => {
    const action = request.body?.action;
    if (typeof action !== 'string' || action.length === 0) {
      reply.code(400);
      return { error: 'body must be { "action": "<string>" }' };
    }
    await app.injectAction(action);
    return { ok: true, action };
  });

  return {
    fastify,
    panelGifs,
    async listen() {
      await fastify.listen({ port: config.server.port, host: config.server.host });
      log.info(`server listening on http://${config.server.host}:${config.server.port}/`);
      return fastify.server.address();
    },
    async close() {
      await fastify.close();
    },
  };
}
