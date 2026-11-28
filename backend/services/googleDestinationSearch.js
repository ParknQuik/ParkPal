const { randomUUID } = require('node:crypto');
const axios = require('axios');
const redis = require('../config/redis');
const logger = require('../config/logger');
const { ApiError } = require('../middleware/errorHandler');

const PLACES_URL = 'https://places.googleapis.com/v1/places';
const PROVIDER_TIMEOUT_MS = 4000;
const DAILY_LIMIT = 100;
const ACCOUNT_LIMIT = 30;
const RESULT_LIMIT = 5;

// Keep provider diagnostics to recognized machine codes. Provider messages and
// metadata can include request data, and Axios errors include credentials.
const GOOGLE_ERROR_INFO = 'type.googleapis.com/google.rpc.ErrorInfo';
const GOOGLE_ERROR_REASONS = new Set([
  'ACCESS_DENIED',
  'API_KEY_ANDROID_APP_BLOCKED',
  'API_KEY_EXPIRED',
  'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_INVALID',
  'API_KEY_IOS_APP_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED',
  'API_KEY_NOT_FOUND',
  'API_KEY_SERVICE_BLOCKED',
  'BILLING_DISABLED',
  'CONSUMER_INVALID',
  'CONSUMER_SUSPENDED',
  'RATE_LIMIT_EXCEEDED',
  'RESOURCE_QUOTA_EXCEEDED',
  'SERVICE_DISABLED',
]);
const GOOGLE_ERROR_STATUSES = new Set([
  'DEADLINE_EXCEEDED', 'FAILED_PRECONDITION', 'INTERNAL', 'INVALID_ARGUMENT',
  'NOT_FOUND', 'PERMISSION_DENIED', 'RESOURCE_EXHAUSTED', 'UNAUTHENTICATED',
  'UNAVAILABLE', 'UNKNOWN',
]);
const TRANSPORT_ERROR_CODES = new Set([
  'EAI_AGAIN', 'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH',
  'ENETUNREACH', 'ENOTFOUND', 'EPIPE', 'ERR_CANCELED', 'ERR_NETWORK', 'ETIMEDOUT',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID',
  'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

// Use Redis time and reserve both quotas atomically across service instances.
const RESERVE = `
  local time = redis.call('TIME')
  local seconds = tonumber(time[1])
  local now = seconds * 1000 + math.floor(tonumber(time[2]) / 1000)
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - 60000)
  if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then return -1 end
  local count = tonumber(redis.call('GET', KEYS[2]) or '0')
  if count >= tonumber(ARGV[2]) then return -2 end
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], 60000)
  redis.call('INCR', KEYS[2])
  redis.call('EXPIREAT', KEYS[2], (math.floor(seconds / 86400) + 1) * 86400)
  return 1
`;

function unavailable() {
  return new ApiError(503, 'Google place lookup is temporarily unavailable');
}

function providerUnavailable(operation, error) {
  const upstreamStatus = error?.response?.status;
  const googleError = error?.response?.data?.error;
  const details = googleError?.details;
  const errorInfo = Array.isArray(details)
    ? details.find(detail => detail?.['@type'] === GOOGLE_ERROR_INFO && GOOGLE_ERROR_REASONS.has(detail.reason))
    : undefined;
  const googleStatus = googleError?.status;
  const transportCode = error?.code;
  logger.warn('Google Places request failed', {
    operation,
    ...(Number.isInteger(upstreamStatus) && upstreamStatus >= 100 && upstreamStatus <= 599 && { upstreamStatus }),
    ...(errorInfo && { googleReason: errorInfo.reason }),
    ...(!errorInfo && GOOGLE_ERROR_STATUSES.has(googleStatus) && { googleStatus }),
    ...(!error?.response && TRANSPORT_ERROR_CODES.has(transportCode) && { transportCode }),
  });
  return unavailable();
}

async function requestOptions(userId, fieldMask) {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!apiKey) throw unavailable();

  const deployment = process.env.GOOGLE_DESTINATION_DEPLOYMENT || process.env.K_SERVICE || process.env.NODE_ENV || 'parkpal';
  const prefix = `google-destination:{${deployment}}`;
  const configuredLimit = Number(process.env.GOOGLE_DESTINATION_DAILY_LIMIT?.trim() || DAILY_LIMIT);
  const limit = Number.isSafeInteger(configuredLimit) && configuredLimit >= 0 ? configuredLimit : DAILY_LIMIT;
  let reservation;
  try {
    reservation = await redis.eval(RESERVE, {
      keys: [`${prefix}:account:${userId}`, `${prefix}:daily`],
      arguments: [String(ACCOUNT_LIMIT), String(limit), randomUUID()],
    });
  } catch {
    throw unavailable();
  }

  if (reservation === -1) throw new ApiError(429, 'Wait a minute before searching for more places');
  if (reservation === -2) throw new ApiError(429, 'Daily Google place lookup limit reached');
  if (reservation !== 1) throw unavailable();

  return {
    headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': fieldMask },
    timeout: PROVIDER_TIMEOUT_MS,
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    maxRedirects: 0,
  };
}

async function autocomplete({ q, sessionToken }, userId) {
  const options = await requestOptions(userId, 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text');
  let data;
  try {
    ({ data } = await axios.post(`${PLACES_URL}:autocomplete`, {
      input: q,
      includedRegionCodes: ['ph'],
      sessionToken,
    }, options));
  } catch (error) {
    throw providerUnavailable('autocomplete', error);
  }

  // Google can omit an empty repeated field from the JSON response.
  if (data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 0) return [];
  if (!Array.isArray(data?.suggestions)) throw unavailable();

  const suggestions = [];
  const seen = new Set();
  for (const match of data.suggestions) {
    const id = match?.placePrediction?.placeId;
    const label = match?.placePrediction?.text?.text;
    if (typeof id !== 'string' || !id || typeof label !== 'string' || !label.trim() || seen.has(id)) continue;
    seen.add(id);
    suggestions.push({ id, label });
    if (suggestions.length === RESULT_LIMIT) break;
  }
  return suggestions;
}

async function resolve({ placeId, sessionToken }, userId) {
  const options = await requestOptions(userId, 'location,attributions');
  let data;
  try {
    ({ data } = await axios.get(`${PLACES_URL}/${encodeURIComponent(placeId)}`, {
      ...options,
      params: { sessionToken },
    }));
  } catch (error) {
    throw providerUnavailable('resolve', error);
  }

  const { latitude, longitude } = data?.location ?? {};
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    throw unavailable();
  }

  const attributions = [];
  for (const attribution of Array.isArray(data.attributions) ? data.attributions : []) {
    const { provider, providerUri } = attribution ?? {};
    if (typeof provider !== 'string' || !provider.trim()) continue;
    const hasLink = typeof providerUri === 'string' && URL.canParse(providerUri) &&
      ['https:', 'http:'].includes(new URL(providerUri).protocol);
    attributions.push({
      provider,
      ...(hasLink ? { providerUri } : {}),
    });
  }

  return { id: placeId, latitude, longitude, attributions };
}

module.exports = { autocomplete, resolve };
