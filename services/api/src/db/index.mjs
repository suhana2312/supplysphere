import { config } from '../config/index.mjs';
import { createSqliteDatabase } from './sqlite-engine.mjs';
import { createPgDatabase } from './pg-adapter.mjs';
import { seedDatabase } from './seed.mjs';

export async function initDatabase(options = {}) {
  const driver = options.driver || config.dbDriver;
  if (driver === 'postgres' && config.databaseUrl) {
    return createPgDatabase(config.databaseUrl, Number(process.env.DB_POOL_MAX || 20));
  }
  const db = createSqliteDatabase(options.sqlitePath || config.sqlitePath);
  if (options.seed !== false) {
    seedDatabase(db);
  }
  return db;
}
