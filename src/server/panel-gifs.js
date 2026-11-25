// Serves GIF files to the panel.
//
// The panel fetches over plain HTTP as `ESP32 HTTP Client/1.0` and cannot send
// credentials, so this route is unauthenticated and must be reachable from the
// device — that is why the URL is built from a LAN address, never localhost.
//
// Only files that were registered at startup (a page's own assets) or published by
// the encoder are served; the route never resolves an arbitrary path, so a crafted
// name cannot read outside the two directories.

import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

// How many encoded animations to keep. A playing animation must not be deleted
// from under the device, so this is comfortably more than the one in flight.
const KEEP_ENCODED = 6;

export function registerPanelGifRoutes(fastify, { cacheDir, log }) {
  fs.mkdirSync(cacheDir, { recursive: true });

  // name -> absolute file path. Original page assets are registered once at boot;
  // encoded animations are added when they are published.
  const known = new Map();

  fastify.get('/panel/:name', (request, reply) => {
    const name = path.basename(String(request.params.name ?? ''));
    const file = known.get(name);
    // The panel is the only client that fetches these, and "did the device actually
    // pick the animation up" is otherwise unobservable — there is no read-back.
    log?.debug(`panel fetched "${name}" from ${request.ip}${file ? '' : ' (unknown)'}`);
    if (!file || !fs.existsSync(file)) {
      reply.code(404);
      return { error: 'no such gif' };
    }
    const stat = fs.statSync(file);
    reply
      .header('Content-Type', 'image/gif')
      .header('Content-Length', stat.size)
      .header('Cache-Control', 'no-store');
    return reply.send(fs.createReadStream(file));
  });

  return {
    // Make a page's own GIF fetchable under a stable name, so the panel can be
    // handed the original file and play it at its authored frame rate.
    registerOriginal(name, file) {
      if (!fs.existsSync(file)) {
        log?.warn(`panel gif "${name}" not found at ${file}`);
        return null;
      }
      known.set(name, file);
      return name;
    },

    // Store an encoded animation and return the name the panel should fetch.
    publish(buffer) {
      const name = `enc-${Date.now()}-${randomUUID().slice(0, 8)}.gif`;
      const file = path.join(cacheDir, name);
      fs.writeFileSync(file, buffer);
      known.set(name, file);
      prune(cacheDir, known, log);
      return name;
    },

    has(name) {
      return known.has(name);
    },
  };
}

function prune(cacheDir, known, log) {
  try {
    const encoded = fs.readdirSync(cacheDir)
      .filter((f) => f.endsWith('.gif'))
      .map((f) => ({ f, t: fs.statSync(path.join(cacheDir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const old of encoded.slice(KEEP_ENCODED)) {
      fs.rmSync(path.join(cacheDir, old.f), { force: true });
      known.delete(old.f);
    }
  } catch (error) {
    log?.warn(`panel gif prune failed: ${error?.message ?? error}`);
  }
}
