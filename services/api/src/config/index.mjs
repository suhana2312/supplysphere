import crypto from 'node:crypto';

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.API_PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  dbDriver: process.env.DB_DRIVER || (process.env.DATABASE_URL?.startsWith('postgres') ? 'postgres' : 'sqlite'),
  databaseUrl: process.env.DATABASE_URL || '',
  sqlitePath: process.env.SQLITE_PATH || ':memory:',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || crypto.createHash('sha256').update('supplysphere-dev-access-key').digest('hex'),
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || crypto.createHash('sha256').update('supplysphere-dev-refresh-key').digest('hex'),
  accessTtlSeconds: Number(process.env.JWT_ACCESS_TTL_SECONDS || 900),
  refreshTtlSeconds: Number(process.env.JWT_REFRESH_TTL_SECONDS || 604800),
  planningServiceUrl: process.env.PLANNING_SERVICE_URL || 'http://localhost:8001',
  analyticsServiceUrl: process.env.ANALYTICS_SERVICE_URL || 'http://localhost:8002',
  supplierWebhookSecret: process.env.SUPPLIER_WEBHOOK_SECRET || 'dev-webhook-hmac-secret-change-in-prod',
  shippingProviderUrl: process.env.SHIPPING_PROVIDER_URL || '',
  shippingTimeoutMs: Number(process.env.SHIPPING_TIMEOUT_MS || 2500),
  serviceApiKey: process.env.SERVICE_INTERNAL_API_KEY || 'dev-internal-service-key',
  httpRetries: Number(process.env.HTTP_CLIENT_RETRIES || 2),
};

export function assertProductionSecrets() {
  if (config.env === 'production') {
    const required = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'SUPPLIER_WEBHOOK_SECRET'];
    if (config.dbDriver === 'postgres') required.push('DATABASE_URL');
    const missing = required.filter((k) => !process.env[k] || process.env[k].includes('replace_with_'));
    if (missing.length > 0) {
      throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
    }
  }
}
