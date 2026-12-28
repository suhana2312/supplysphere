import { assertProductionSecrets, config } from './config/index.mjs';
import { initDatabase } from './db/index.mjs';
import { buildApiApp } from './app.mjs';
import { logger } from './utils/logger.mjs';

let appPromise = null;
function getApp() {
  if (!appPromise) {
    assertProductionSecrets();
    appPromise = initDatabase().then((db) => ({ db, app: buildApiApp(db) }));
  }
  return appPromise;
}

export default async function handler(req, res) {
  const { app } = await getApp();
  return app.handle(req, res);
}

// Start HTTP listener when run directly (local/Docker), not when imported as a Vercel serverless handler
if (!process.env.VERCEL) {
  const { db, app } = await getApp();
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
}
