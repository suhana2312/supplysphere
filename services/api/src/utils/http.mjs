export class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  badRequest: (msg, details = null) => new AppError(400, 'BAD_REQUEST', msg, details),
  validation: (msg, details = null) => new AppError(422, 'VALIDATION_ERROR', msg, details),
  unauthorized: (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg),
  forbidden: (msg = 'Insufficient permissions') => new AppError(403, 'FORBIDDEN', msg),
  notFound: (msg = 'Resource not found') => new AppError(404, 'NOT_FOUND', msg),
  conflict: (msg, details = null) => new AppError(409, 'CONFLICT', msg, details),
  tooMany: (msg = 'Too many requests') => new AppError(429, 'RATE_LIMITED', msg),
  upstream: (msg = 'Upstream dependency failed', details = null) => new AppError(502, 'UPSTREAM_ERROR', msg, details),
};

export function sendSuccess(res, statusCode, data, meta = {}) {
  const payload = {
    success: true,
    data,
    meta: {
      requestId: res.req?.requestId || null,
      timestamp: new Date().toISOString(),
      ...meta,
    },
  };
  return res.status(statusCode).json(payload);
}

export function roundQty(n) {
  return Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
}

export function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function parsePagination(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit || '20', 10) || 20));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}
