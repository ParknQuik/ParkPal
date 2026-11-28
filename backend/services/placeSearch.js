const { createHash, randomUUID } = require('crypto');
const { setTimeout: delay } = require('node:timers/promises');
const axios = require('axios');
const redis = require('../config/redis');
const { ApiError } = require('../middleware/errorHandler');

const REQUESTS_PER_MINUTE = 10;
const DEFAULT_DAILY_LIMIT = 100;
const RESULT_LIMIT = 5;
const CACHE_TTL_SECONDS = 300;
const PROVIDER_TIMEOUT_MS = 4000;
const PENDING_TTL_SECONDS = 10;
const POLL_INTERVAL_MS = 100;

// A lookup uses a provider reservation only when it has neither a cached result nor an active owner.
const BEGIN_LOOKUP = `
  local cached = redis.call('GET', KEYS[1])
  if cached then return {'cached', cached} end
  if redis.call('EXISTS', KEYS[2]) == 1 then return {'pending'} end
  local count = tonumber(redis.call('GET', KEYS[3]) or '0')
  if count >= tonumber(ARGV[1]) then return {'limit'} end
  redis.call('INCR', KEYS[3])
  redis.call('EXPIRE', KEYS[3], ARGV[2])
  redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
  return {'owner'}
`;

// A timed-out worker must not release a lease taken by a subsequent request.
const FINISH_LOOKUP = `
  if redis.call('GET', KEYS[2]) ~= ARGV[1] then return end
  if ARGV[2] ~= '' then redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) end
  redis.call('DEL', KEYS[2])
`;

function unavailable() {
  return new ApiError(503, 'Place lookup is temporarily unavailable');
}

async function fetchPlaces(query, apiKey) {
  const { data } = await axios.get('https://api.geoapify.com/v1/geocode/search', {
    params: { text: query, filter: 'countrycode:ph', format: 'json', limit: RESULT_LIMIT, apiKey },
    timeout: PROVIDER_TIMEOUT_MS,
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    maxRedirects: 0,
  });
  if (!Array.isArray(data?.results)) throw unavailable();

  const places = [];
  const seen = new Set();
  for (const match of data.results) {
    const { country_code: country, place_id: id, formatted, lat: latitude, lon: longitude } = match ?? {};
    if (country !== 'ph' || typeof id !== 'string' || !id || seen.has(id) ||
        typeof formatted !== 'string' || !formatted.trim() ||
        !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      continue;
    }
    seen.add(id);
    places.push({ id, label: formatted.trim(), latitude, longitude });
    if (places.length === RESULT_LIMIT) break;
  }
  return places;
}

async function waitForLookup(keys) {
  const deadline = Date.now() + PROVIDER_TIMEOUT_MS + 1000;
  while (Date.now() < deadline) {
    await delay(POLL_INTERVAL_MS);
    const [cached, owner] = await redis.mGet(keys);
    if (cached) return JSON.parse(cached);
    if (!owner) break;
  }
  throw unavailable();
}

async function searchPlaces(query, userId) {
  const apiKey = process.env.GEOAPIFY_API_KEY?.trim();
  if (!apiKey) throw unavailable();

  const deployment = process.env.K_SERVICE || process.env.NODE_ENV || 'parkpal';
  const prefix = `place-search:{${deployment}}`;
  const hash = createHash('sha256').update(query.toLowerCase().replace(/\s+/g, ' ')).digest('hex');
  const lookupKeys = [`${prefix}:results:${hash}`, `${prefix}:pending:${hash}`];
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const nextDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const dayTTL = Math.ceil((nextDay - now.getTime()) / 1000);
  const configuredLimit = Number(process.env.GEOAPIFY_DAILY_LIMIT?.trim() || DEFAULT_DAILY_LIMIT);
  const dailyLimit = Number.isSafeInteger(configuredLimit) && configuredLimit >= 0
    ? configuredLimit
    : DEFAULT_DAILY_LIMIT;
  const lease = randomUUID();

  try {
    const accountCount = await redis.incrementWithExpiry(`${prefix}:account:${userId}`, 60);
    if (accountCount > REQUESTS_PER_MINUTE) throw new ApiError(429, 'Wait a minute before searching for more places');
    if (!Number.isSafeInteger(accountCount) || accountCount < 1) throw unavailable();

    const [status, cached] = await redis.eval(BEGIN_LOOKUP, {
      keys: [...lookupKeys, `${prefix}:day:${day}`],
      arguments: [String(dailyLimit), String(dayTTL), lease, String(PENDING_TTL_SECONDS)],
    });
    if (status === 'cached') return JSON.parse(cached);
    if (status === 'pending') return await waitForLookup(lookupKeys);
    if (status === 'limit') throw new ApiError(429, 'Daily place lookup limit reached');
    if (status !== 'owner') throw unavailable();

    let places;
    try {
      places = await fetchPlaces(query, apiKey);
    } finally {
      await redis.eval(FINISH_LOOKUP, {
        keys: lookupKeys,
        arguments: [lease, places ? JSON.stringify(places) : '', String(CACHE_TTL_SECONDS)],
      });
    }
    return places;
  } catch (error) {
    // Provider errors may contain the request URL and server-side API key.
    if (error instanceof ApiError) throw error;
    throw unavailable();
  }
}

module.exports = { searchPlaces };
