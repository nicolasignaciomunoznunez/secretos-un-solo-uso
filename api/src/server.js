import { pino } from 'pino';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { createStore } from './store.js';

const PURGE_INTERVAL_MS = 60_000;

const config = loadConfig();
const logger = pino({ level: config.logLevel });
const db = createDb(config.db);
const store = createStore({ db, maxStoredBytes: config.maxStoredBytes });

const server = createApp({ db, config, logger, store }).listen(config.port, (error) => {
  if (error) throw error;
  logger.info({ port: config.port }, 'servidor iniciado');
});

let purgeTimer;
async function purge() {
  let more = false;
  try {
    const result = await store.purge();
    more = result.more;
    if (result.expired || result.deleted) logger.info(result, 'limpieza');
  } catch (error) {
    logger.error({ err: error }, 'falló la limpieza');
  }
  purgeTimer = setTimeout(purge, more ? 0 : PURGE_INTERVAL_MS).unref();
}
purge();

// Termina las solicitudes en curso antes de cerrar: cortar una lectura perdería el secreto.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    logger.info({ signal }, 'cerrando');
    clearTimeout(purgeTimer);
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
