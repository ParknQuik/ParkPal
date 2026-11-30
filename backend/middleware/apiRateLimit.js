const redis = require('../config/redis');
const logger = require('../config/logger');

const WINDOW_MS = 15 * 60 * 1000;
const policies = {
  read: { max: 300, message: 'Too many read requests from this IP, please try again later.' },
  map: { max: 120, message: 'Map refreshes are busy. Please wait a moment and try again.' },
  write: { max: 30, message: 'Too many requests from this IP, please try again later.' },
};
const mapReadPaths = new Set([
  '/v1/marketplace/search', '/v1/marketplace/discovery/candidates',
  '/marketplace/search', '/marketplace/discovery/candidates',
]);
const destinationPaths = new Set([
  '/v1/marketplace/places/autocomplete', '/v1/marketplace/places/resolve',
]);

function policyFor(req) {
  if ((['GET', 'HEAD', 'OPTIONS'].includes(req.method) && mapReadPaths.has(req.path)) ||
      (req.method === 'POST' && destinationPaths.has(req.path))) return 'map';
  return ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? 'read' : 'write';
}

async function apiRateLimit(req, res, next) {
  // Most route tests do not start Redis; the dedicated limiter suite opts in.
  if (process.env.NODE_ENV === 'test' && process.env.API_RATE_LIMIT_TEST_ENABLED !== '1') return next();
  const kind = policyFor(req);
  const { max, message } = policies[kind];
  const window = Math.floor(Date.now() / WINDOW_MS);
  const resetSeconds = Math.max(1, Math.ceil(((window + 1) * WINDOW_MS - Date.now()) / 1000));
  const key = `api-rate:${kind}:${req.ip || req.socket?.remoteAddress || 'unknown'}:${window}`;
  let count;
  try {
    count = await redis.incrementWithExpiry(key, WINDOW_MS / 1000);
  } catch (error) {
    logger.warn('API rate limit unavailable', { error: error.message });
    res.set('Retry-After', '5');
    return res.status(503).json({ error: 'Request limits are temporarily unavailable. Please try again shortly.' });
  }
  res.set('RateLimit-Policy', `${max};w=${WINDOW_MS / 1000}`);
  res.set('RateLimit-Limit', String(max));
  res.set('RateLimit-Remaining', String(Math.max(0, max - count)));
  res.set('RateLimit-Reset', String(resetSeconds));
  if (count > max) {
    res.set('Retry-After', String(resetSeconds));
    return res.status(429).json({ error: message, retryAfter: resetSeconds });
  }
  return next();
}

module.exports = { apiRateLimit };
