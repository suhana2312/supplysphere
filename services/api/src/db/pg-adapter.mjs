/**
 * PostgreSQL production adapter contract (used when DB_DRIVER=postgres in Docker/Staging/Prod).
 * Mirrors the exact query/transaction interface of sqlite-engine.mjs so services stay DB-agnostic.
 *
 * Uses deterministic row-level lock ordering (`ORDER BY id FOR UPDATE`) inside transactions
 * to prevent deadlocks and over-allocation under concurrent work-order reservations.
 */
export async function createPgDatabase(databaseUrl, poolMax = 20) {
  let pg;
  try {
    pg = await import('pg');
  } catch {
    throw new Error(
      'pg package is not installed. Run `npm install` in services/api or set DB_DRIVER=sqlite for local sandbox execution.'
    );
  }
  const pool = new pg.default.Pool({
    connectionString: databaseUrl,
    max: poolMax,
    statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS || 5000),
    idleTimeoutMillis: 30000,
  });

  // Verify connectivity
  const client = await pool.connect();
  client.release();

  return {
    driver: 'postgres',
    async query(sql, params = []) {
      const result = await pool.query(sql, params);
      return result.rows;
    },
    async transaction(fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const tx = {
          query: async (sql, params = []) => (await c.query(sql, params)).rows,
          get: async (sql, params = []) => (await c.query(sql, params)).rows[0] || null,
          run: async (sql, params = []) => c.query(sql, params),
        };
        const out = await fn(tx);
        await c.query('COMMIT');
        return out;
      } catch (err) {
        await c.query('ROLLBACK');
        throw err;
      } finally {
        c.release();
      }
    },
    async ping() {
      await pool.query('SELECT 1');
      return true;
    },
    async close() {
      await pool.end();
    },
  };
}
