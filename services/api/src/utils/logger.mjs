import { config } from '../config/index.mjs';

const SENSITIVE_KEYS = new Set(['password', 'password_hash', 'token', 'accessToken', 'refreshToken', 'authorization', 'secret', 'apiKey', 'api_key']);

export function redact(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redact);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      out[k] = redact(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel = LEVELS[process.env.LOG_LEVEL || (config.env === 'test' ? 'error' : 'info')] || 20;

function emit(level, message, meta = {}) {
  if (LEVELS[level] < minLevel) return;
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'supplysphere-api',
    message,
    ...redact(meta),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else console.log(line);
}

export const logger = {
  debug: (msg, meta) => emit('debug', msg, meta),
  info: (msg, meta) => emit('info', msg, meta),
  warn: (msg, meta) => emit('warn', msg, meta),
  error: (msg, meta) => emit('error', msg, meta),
};
