// Connects to the app's /stream WebSocket and collects raw RGBA frames.

import WebSocket from 'ws';

export function collectFrames(port, host = '127.0.0.1') {
  const frames = [];
  const socket = new WebSocket(`ws://${host}:${port}/stream`);
  socket.binaryType = 'arraybuffer';

  socket.on('message', (data) => {
    frames.push(new Uint8ClampedArray(data));
  });

  return {
    frames,
    socket,
    async waitForFrames(count = 1, timeout = 5000) {
      const started = Date.now();
      while (frames.length < count) {
        if (Date.now() - started > timeout) {
          throw new Error(`timed out waiting for ${count} frame(s)`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return frames.slice(0, count);
    },
    close() {
      return new Promise((resolve) => {
        if (socket.readyState === socket.CLOSED) {
          resolve();
          return;
        }
        socket.on('close', resolve);
        socket.close();
      });
    },
  };
}
