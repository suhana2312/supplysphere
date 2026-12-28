import { assertProductionSecrets, config } from './config/index.mjs';
import { initDatabase } from './db/index.mjs';
import { buildApiApp } from './app.mjs';
import { logger } from './utils/logger.mjs';

assertProductionSecrets();

const db = await initDatabase();
const app = buildApiApp(db);

const server = app.listen(config.port, '0.0.0.0', () => {
  logger.info('api_started', {
    port: config.port,
    env: config.env,
    dbDriver: db.driver,
  });
});

async function shutdown(signal) {
  logger.info('api_shutting_down', { signal });
  server.close(async () => {
    try {
      await db.close();
    } catch {
      // ignore close errors
    }
    logger.info('api_stopped', { signal });
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
