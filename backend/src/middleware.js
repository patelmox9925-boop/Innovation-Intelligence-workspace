import crypto from 'node:crypto';
import { ZodError } from 'zod';
import { AppError } from './errors.js';

/** Per-IP sliding-window limiter for endpoints that spend GitHub or LLM quota. */
export function rateLimit({ windowMs = 60_000, max = 10, now = () => Date.now() } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip ?? 'local';
    const cutoff = now() - windowMs;
    const list = (hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length >= max) {
      const retryAfter = Math.ceil((list[0] + windowMs - now()) / 1000);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: { code: 'too_many_requests', message: `Too many requests. Try again in ${retryAfter}s.`, retryable: true } });
    }
    list.push(now());
    hits.set(key, list);
    next();
  };
}

export function requestContext(logger) {
  return (req, res, next) => {
    req.id = crypto.randomUUID().slice(0, 8);
    const started = Date.now();
    res.on('finish', () => {
      // Method, path and status only. Request bodies (user ideas) are never logged.
      logger.info('http', { id: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - started });
    });
    next();
  };
}

export function notFound(_req, res) {
  res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint.' } });
}

export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    if (err instanceof ZodError) {
      const issues = err.issues.slice(0, 8).map((i) => ({ path: i.path.join('.'), message: i.message }));
      return res.status(400).json({ error: { code: 'validation_error', message: issues[0] ? `${issues[0].path || 'input'}: ${issues[0].message}` : 'Invalid input.', details: issues } });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'payload_too_large', message: 'That input is too large.' } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON.' } });
    }
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, retryable: err.retryable, details: err.details } });
    }
    logger.error('unhandled', { id: req.id, name: err?.name, message: err?.message });
    return res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong on the server. Your input was not lost; please retry.', retryable: true } });
  };
}
