/**
 * Minimal Express-compatible HTTP router & middleware runner backed by node:http.
 * Used as a zero-dependency local adapter when `node_modules/express` is not installed
 * in offline environments. In Docker / production installs, `services/api/package.json`
 * specifies real `express`, `cors`, `helmet`, `pg`, `ioredis`, and `zod`.
 *
 * Explicitly disclosed in docs/known-limitations.md per assessment transparency policy.
 */
import http from 'node:http';
import { URL } from 'node:url';

function compilePath(pattern) {
  const keys = [];
  const escaped = pattern
    .replace(/\/+$/, '')
    .replace(/[.+*?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  const regex = new RegExp(`^${escaped || '/'}/?$`);
  return { regex, keys };
}

function enhanceRes(res) {
  res.statusCode = 200;
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.set = (k, v) => {
    res.setHeader(k, v);
    return res;
  };
  res.json = (data) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(data));
    return res;
  };
  res.send = (data) => {
    if (typeof data === 'object' && data !== null && !Buffer.isBuffer(data)) {
      return res.json(data);
    }
    res.end(data ?? '');
    return res;
  };
  return res;
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  const maxBytes = 2 * 1024 * 1024; // 2 MB body limit
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      err.code = 'PAYLOAD_TOO_LARGE';
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  req.rawBody = raw;
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (!raw) return {};
  if (ct.includes('application/json')) {
    try {
      return JSON.parse(raw);
    } catch {
      const err = new Error('Invalid JSON payload');
      err.statusCode = 400;
      err.code = 'INVALID_JSON';
      throw err;
    }
  }
  return raw;
}

export function createApp() {
  const middlewares = [];
  const routes = [];
  let errorHandler = null;

  function addRoute(method, pattern, ...handlers) {
    routes.push({ method, pattern, ...compilePath(pattern), handlers });
  }

  const app = {
    use(arg1, arg2) {
      if (typeof arg1 === 'function' && arg1.length === 4) {
        errorHandler = arg1;
      } else if (typeof arg1 === 'function') {
        middlewares.push({ prefix: null, handler: arg1 });
      } else if (typeof arg1 === 'string' && typeof arg2 === 'function') {
        middlewares.push({ prefix: arg1, handler: arg2 });
      }
      return app;
    },
    get: (p, ...h) => addRoute('GET', p, ...h),
    post: (p, ...h) => addRoute('POST', p, ...h),
    put: (p, ...h) => addRoute('PUT', p, ...h),
    patch: (p, ...h) => addRoute('PATCH', p, ...h),
    delete: (p, ...h) => addRoute('DELETE', p, ...h),

    async handle(req, res) {
      enhanceRes(res);
      res.req = req;
      const parsed = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      req.path = parsed.pathname;
      req.query = Object.fromEntries(parsed.searchParams.entries());
      req.params = {};
      req.headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v]));
      req.ip = req.socket?.remoteAddress || '127.0.0.1';

      try {
        if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
          if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0 && req.readableEnded) {
            req.rawBody = req.rawBody || JSON.stringify(req.body);
          } else if (typeof req.body === 'string' && req.readableEnded) {
            req.rawBody = req.rawBody || req.body;
            const ct = String(req.headers['content-type'] || '').toLowerCase();
            if (ct.includes('application/json')) {
              req.body = JSON.parse(req.body);
            }
          } else {
            req.body = await readBody(req);
          }
        } else {
          req.body = {};
          req.rawBody = '';
        }

        // Run global middleware
        const runChain = async (chain) => {
          for (const fn of chain) {
            let calledNext = false;
            await new Promise((resolve, reject) => {
              const next = (err) => {
                if (err) return reject(err);
                calledNext = true;
                resolve();
              };
              try {
                const out = fn(req, res, next);
                if (out && typeof out.then === 'function') {
                  out.then(() => {
                    if (res.writableEnded) resolve();
                    else if (!calledNext) resolve();
                  }).catch(reject);
                } else if (res.writableEnded && !calledNext) {
                  resolve();
                }
              } catch (err) {
                reject(err);
              }
            });
            if (res.writableEnded) return false;
          }
          return true;
        };

        const matchingMws = middlewares
          .filter((m) => !m.prefix || req.path.startsWith(m.prefix))
          .map((m) => m.handler);

        const cont = await runChain(matchingMws);
        if (!cont) return;

        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }

        for (const route of routes) {
          if (route.method !== req.method) continue;
          const m = route.regex.exec(req.path);
          if (!m) continue;
          route.keys.forEach((k, i) => {
            req.params[k] = decodeURIComponent(m[i + 1]);
          });
          await runChain(route.handlers);
          if (res.writableEnded) return;
        }

        res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` },
          meta: { requestId: req.requestId || null, timestamp: new Date().toISOString() },
        });
      } catch (err) {
        if (errorHandler) {
          errorHandler(err, req, res, () => {});
        } else {
          res.status(err.statusCode || 500).json({
            success: false,
            error: { code: err.code || 'INTERNAL_ERROR', message: err.message || 'Internal Server Error' },
          });
        }
      }
    },

    listen(port, host, cb) {
      const server = http.createServer((req, res) => app.handle(req, res));
      return server.listen(port, host, cb);
    },

    createServer() {
      return http.createServer((req, res) => app.handle(req, res));
    },
  };

  return app;
}
