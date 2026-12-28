/**
 * Vercel Serverless Function entrypoint for SupplySphere Core Business API.
 * Uses the exact same buildApiApp(db) router as local/Docker server.mjs.
 * Note: In serverless deployments without DATABASE_URL, uses an ephemeral in-memory
 * SQLite database seeded with synthetic demo data (set DB_DRIVER=postgres + DATABASE_URL
 * for persistent production storage).
 */
import { initDatabase } from '../src/db/index.mjs';
import { buildApiApp } from '../src/app.mjs';

let appPromise = null;

function getApp() {
  if (!appPromise) {
    appPromise = initDatabase({
      driver: process.env.DATABASE_URL?.startsWith('postgres') ? 'postgres' : 'sqlite',
      sqlitePath: ':memory:',
      seed: true,
    }).then((db) => buildApiApp(db));
  }
  return appPromise;
}

export default async function handler(req, res) {
  const app = await getApp();
  return app.handle(req, res);
}
