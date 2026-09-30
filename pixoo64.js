// Bootstrap: discover pages, run the render loop, serve the browser preview.

import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { glob } from 'glob';
import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import { db, state } from './state.js';
import { connectHomeAssistant } from './homeassistant.js';
import { isDisplayActive } from './controls.js';
import {
  streamBus,
  display,
  drawAsset,
  gifs,
  pager,
  setActive,
} from './renderer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

var currentFrame = 0;
var nextDelay = 0;

// Dynamically load every module in pages/. Files starting with "_" are ignored
// (e.g. _template.js). Each page exports:
//   framerate          frames per second (number)
//   render(frame, action)  draws the page onto the shared canvas
//   order (optional)   position in the rotation (default 0, ties by filename)
//   background (optional) set to false to skip the looping background GIF
const pages = {};
const pageFiles = (await glob('pages/*.js', { cwd: __dirname }))
  .filter((file) => !path.basename(file).startsWith('_'))
  .sort();
for (const file of pageFiles) {
  const name = path.basename(file, '.js');
  pages[name] = await import(
    pathToFileURL(path.resolve(__dirname, file)).href
  );
}

const pageKeys = Object.keys(pages).sort((a, b) => {
  const orderA = pages[a].order ?? 0;
  const orderB = pages[b].order ?? 0;
  return orderA - orderB || a.localeCompare(b);
});

// The gifs page owns the background-GIF autoplay timing.
const gifDuration = pages.gifs?.gifDuration ?? 60 * 1000;

function loop(delay) {
  setActive(isDisplayActive(state.entities));
  var page = pages[pageKeys[pager(db.data.pager, pageKeys.length)]];
  if (page) {
    var framerate = page.framerate || 1;
    var frameTime = 1000 / framerate;
    var framesPerGif = gifDuration / frameTime;
    var targetFrameTime = 1000 / framerate;
    if (db.data.autoplay && pager(currentFrame, framesPerGif) == 0) {
      db.update((data) => {
        data.currentGif++;
      });
    }
    var gifKeys = Object.keys(gifs);
    var gif = pager(db.data.currentGif, gifKeys.length);
    var startRender = Date.now();
    if (page.background !== false) {
      drawAsset(gifs[gifKeys[gif]], 0, 0, currentFrame);
    }
    if (page.render) {
      page.render(currentFrame, state.lastAction);
      state.lastAction = '';
    }
    display()
      .then(() => {
        var finishRender = Date.now();
        var frameTime = finishRender - startRender;
        nextDelay = Math.max(0, targetFrameTime - frameTime);
        return new Promise((resolve) => setTimeout(resolve, delay));
      })
      .then(() => {
        return loop(nextDelay);
      });
    currentFrame++;
  } else {
    setTimeout(function () {
      loop(0);
    }, 1000);
  }
}
loop(0);

connectHomeAssistant();

const fastify = Fastify();

fastify.register(fastifyWebsocket);

fastify.register(async function (fastify) {
  fastify.get('/stream', { websocket: true }, (socket, req) => {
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

fastify.register(fastifyStatic, {
  root: path.join(__dirname, 'public'),
  prefix: '/',
});

fastify.get('/config.js', (req, reply) => {
  reply
    .type('application/javascript')
    .send('window.PIXOO_PREVIEW_DELAY = ' + config.client.previewDelay + ';');
});

fastify.listen(
  { port: config.server.port, host: config.server.host },
  (err, address) => {
    console.log(
      'Server running at http://' +
        config.server.host +
        ':' +
        config.server.port +
        '/',
    );
  },
);
