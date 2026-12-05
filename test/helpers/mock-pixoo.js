// Mock Pixoo64 HTTP server. Answers POST /post with { error_code: 0 } and
// records every Draw/SendHttpGif payload, decoding the base64 RGB buffer so
// tests can assert that real pixels left the process.

import * as http from 'http';

export async function startMockPixoo() {
  const frames = [];
  // Every POST body, so a test can assert on non-frame commands (white balance,
  // channel selection) without decoding the frames.
  const commands = [];

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/post') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let payload = {};
      try {
        payload = JSON.parse(body);
      } catch {
        payload = {};
      }

      commands.push(payload);

      if (payload.Command === 'Draw/SendHttpGif' && payload.PicData) {
        const rgb = Buffer.from(payload.PicData, 'base64');
        frames.push({
          picWidth: payload.PicWidth,
          picId: payload.PicID,
          rgb,
        });
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error_code: 0 }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  return {
    host: `127.0.0.1:${port}`,
    port,
    get frames() {
      return frames;
    },
    get commands() {
      return commands;
    },
    lastFrame() {
      return frames[frames.length - 1];
    },
    async waitForFrame(timeout = 5000) {
      const started = Date.now();
      while (frames.length === 0) {
        if (Date.now() - started > timeout) {
          throw new Error('timed out waiting for a Pixoo frame');
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return frames[frames.length - 1];
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
