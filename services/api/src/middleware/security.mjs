import crypto from 'node:crypto';
import { config } from '../config/index.mjs';
import { logger } from '../utils/logger.mjs';

// Simple in-memory metrics registry for Prometheus scraping (/metrics)
export const metrics = {
  requestsTotal: new Map(),
  errorsTotal: 0,
  reservationConflicts: 0,
  duplicateReceiptsBlocked: 0,
  webhooksProcessed: 0,
  webhooksRejected: 0,
  durationsMs: [],
  recordRequest(method, routeGroup, status, ms) {
    const key = `${method}|${routeGroup}|${status}`;
    this.requestsTotal.set(key, (this.requestsTotal.get(key) || 0) + 1);
    if (status >= 500) this.errorsTotal += 1;
    this.durationsMs.push(ms);
    if (this.durationsMs.length > 500) this.durationsMs.shift();
  },
  toPrometheus() {
    const lines = [
      '# HELP supplysphere_http_requests_total Total HTTP requests processed',
      '# TYPE supplysphere_http_requests_total counter',
    ];
    for (const [k, v] of this.requestsTotal.entries()) {
      const [method, path, status] = k.split('|');
      lines.push(`supplysphere_http_requests_total{method="${method}",route="${path}",status="${status}"} ${v}`);
    }
    const sorted = [...this.durationsMs].sort((a, b) => a - b);
    const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
    lines.push('# HELP supplysphere_http_duration_p95_ms 95th percentile HTTP duration in ms');
    lines.push('# TYPE supplysphere_http_duration_p95_ms gauge');
    lines.push(`supplysphere_http_duration_p95_ms ${p95.toFixed(2)}`);
    lines.push(`supplysphere_reservation_conflicts_total ${this.reservationConflicts}`);
    lines.push(`supplysphere_duplicate_receipts_blocked_total ${this.duplicateReceiptsBlocked}`);
    lines.push(`supplysphere_webhooks_processed_total ${this.webhooksProcessed}`);
    lines.push(`supplysphere_webhooks_rejected_total ${this.webhooksRejected}`);
    lines.push(`supplysphere_http_5xx_total ${this.errorsTotal}`);
    return lines.join('\n') + '\n';
  },
};

export function securityMiddleware(req, res, next) {
  req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('X-Request-ID', req.requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  const reqOrigin = req.headers.origin;
  const allowOrigin =
    config.corsOrigin === '*' ||
    (reqOrigin && (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(reqOrigin) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(reqOrigin)))
      ? reqOrigin || '*'
      : config.corsOrigin;
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Request-ID,Idempotency-Key,X-Webhook-Signature,X-Webhook-Event-Id');

  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    const routeGroup = req.path.split('/').slice(0, 4).join('/') || '/';
    metrics.recordRequest(req.method, routeGroup, res.statusCode, ms);
    logger.info('http_request', {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: ms,
      actorId: req.user?.id || null,
    });
  });

  next();
}

export function errorHandler(err, req, res, _next) {
  const status = err.statusCode || 500;
  const code = err.code || (status === 500 ? 'INTERNAL_ERROR' : 'ERROR');
  const isProd = config.env === 'production';

  // Never leak stack traces, credentials, or internal SQL details to clients
  let message = err.message || 'An unexpected error occurred';
  if (status >= 500 && isProd) {
    message = 'Internal server error. Please reference the requestId when contacting support.';
  }
  if (/SQLITE_CONSTRAINT|UNIQUE constraint|CHECK constraint|FOREIGN KEY constraint/i.test(message)) {
    const mappedStatus = 409;
    logger.warn('db_constraint_violation', { requestId: req.requestId, path: req.path, error: message });
    return res.status(mappedStatus).json({
      success: false,
      error: { code: 'CONSTRAINT_VIOLATION', message: 'Operation violates data integrity constraints.' },
      meta: { requestId: req.requestId || null, timestamp: new Date().toISOString() },
    });
  }

  if (status >= 500) {
    logger.error('unhandled_error', { requestId: req.requestId, path: req.path, error: err.message });
  }

  return res.status(status).json({
    success: false,
    error: {
      code,
      message,
      ...(err.details ? { details: err.details } : {}),
    },
    meta: { requestId: req.requestId || null, timestamp: new Date().toISOString() },
  });
}
