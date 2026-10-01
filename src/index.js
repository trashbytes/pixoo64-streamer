// Entry point. Exports start() (used by tests and by scripts/capture.js) and
// runs directly when executed as a script.

import { pathToFileURL } from 'url';
import { loadConfig } from '#config';
import { createApp } from './app.js';
import { log } from '#core/log.js';

export async function start(options = {}) {
  const config = loadConfig(options);
  const app = await createApp(config);
  const handle = await app.start();
  return {
    app,
    address: handle.address,
    server: handle.server,
    config,
    stop: () => app.stop(),
  };
}

async function main() {
  try {
    const handle = await start();
    const shutdown = async (signal) => {
      log.info(`received ${signal}, shutting down`);
      await handle.stop();
      process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (error) {
    log.error(error?.message ?? error);
    process.exit(1);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  main();
}
