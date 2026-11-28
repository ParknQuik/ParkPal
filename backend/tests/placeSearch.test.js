const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { createClient } = require('redis');

jest.mock('axios');
jest.mock('../config/prisma', () => ({ user: { findUnique: jest.fn() } }));
jest.mock('../config/secretManager', () => ({ getSecret: async () => 'place-search-test-secret' }));
jest.mock('../config/redis', () => ({ incrementWithExpiry: jest.fn(), eval: jest.fn(), mGet: jest.fn() }));
jest.mock('../controllers/marketplaceController', () => new Proxy({}, { get: () => (req, res) => res.sendStatus(204) }));
jest.mock('../services/regionalParkingService', () => ({}));

const prisma = require('../config/prisma');
const redis = require('../config/redis');
const { errorHandler } = require('../middleware/errorHandler');
const marketplaceRoutes = require('../routes/marketplace');

const app = express();
const router = express.Router();
marketplaceRoutes(router);
app.use('/api/v1', router);
app.use(errorHandler);

const endpoint = '/api/v1/marketplace/places/search';
const deployment = `place-search-test-${process.pid}-${Date.now()}`;
const prefix = `place-search:{${deployment}}`;
const originalEnv = process.env;
const match = {
  place_id: 'makati', formatted: 'Makati, Metro Manila, Philippines',
  lat: 14.55, lon: 121.02, country_code: 'ph',
};
const place = { id: 'makati', label: match.formatted, latitude: match.lat, longitude: match.lon };

function lookup(q, id = 1) {
  const token = jwt.sign({ id }, 'place-search-test-secret');
  return request(app).get(endpoint).query(q === undefined ? {} : { q }).set('Authorization', `Bearer ${token}`);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  process.env = { ...originalEnv, K_SERVICE: deployment, GEOAPIFY_API_KEY: 'geoapify-key-test' };
  delete process.env.GEOAPIFY_DAILY_LIMIT;
  prisma.user.findUnique.mockImplementation(async ({ where }) => ({ id: where.id, isActive: true }));
  redis.incrementWithExpiry.mockResolvedValue(1);
  redis.eval.mockResolvedValue(['owner']);
  axios.get.mockResolvedValue({ data: { results: [match] } });
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = originalEnv;
});

test('requires a valid account before looking up places', async () => {
  await request(app).get(endpoint).query({ q: 'Makati' }).expect(401);
  await request(app).get(endpoint).query({ q: 'Makati' }).set('Authorization', 'Bearer invalid').expect(401);
  prisma.user.findUnique.mockResolvedValue({ id: 1, isActive: false });
  await lookup('Makati').expect(401);
  expect(redis.incrementWithExpiry).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

test.each([undefined, '   ', ' M ', 'a'.repeat(121), ['Makati', 'Pasig']])('rejects an invalid query %p', async q => {
  const response = await lookup(q).expect(400);
  expect(response.body.details[0].field).toBe('q');
  expect(redis.incrementWithExpiry).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

test.each([' ab ', `  ${'a'.repeat(120)}  `])('accepts trimmed queries at the length boundaries', async q => {
  await lookup(q).expect(200);
  expect(axios.get.mock.calls[0][1].params.text).toBe(q.trim());
});

test('maps and caps valid Philippine results and writes the five-minute cache', async () => {
  const extraMatches = Array.from({ length: 6 }, (_, i) => ({ ...match, place_id: String(i) }));
  axios.get.mockResolvedValue({ data: { results: [
    { ...match, place_id: 'outside', country_code: 'us' },
    { ...match, place_id: 'invalid-coordinates', lat: null },
    { ...match, place_id: 'empty-label', formatted: ' ' },
    match, match, ...extraMatches,
  ] } });
  const response = await lookup('  Makati  ').expect(200);
  expect(response.body.data.places).toEqual([place, ...extraMatches.slice(0, 4).map(({ place_id }) => ({ ...place, id: place_id }))]);
  expect(axios.get).toHaveBeenCalledWith('https://api.geoapify.com/v1/geocode/search', expect.objectContaining({
    params: { text: 'Makati', filter: 'countrycode:ph', format: 'json', limit: 5, apiKey: 'geoapify-key-test' },
  }));
  expect(redis.eval.mock.calls[1][1].arguments.slice(1)).toEqual([JSON.stringify(response.body.data.places), '300']);
});

test('serves an empty cache result without calling the provider', async () => {
  redis.eval.mockResolvedValue(['cached', '[]']);
  await lookup('Makati').expect(200, { data: { places: [] } });
  expect(axios.get).not.toHaveBeenCalled();
});

test('enforces the per-account limit before reading cached or provider results', async () => {
  redis.incrementWithExpiry.mockResolvedValue(11);
  await lookup('Makati', 17).expect(429);
  expect(redis.incrementWithExpiry).toHaveBeenCalledWith(`${prefix}:account:17`, 60);
  expect(redis.eval).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

test('passes the configurable daily limit to Redis and blocks a denied reservation', async () => {
  process.env.GEOAPIFY_DAILY_LIMIT = '12';
  redis.eval.mockResolvedValue(['limit']);
  await lookup('Makati').expect(429);
  expect(redis.eval.mock.calls[0][1].arguments[0]).toBe('12');
  expect(axios.get).not.toHaveBeenCalled();
});

test('returns an unavailable response when the provider is not configured', async () => {
  delete process.env.GEOAPIFY_API_KEY;
  await lookup('Makati').expect(503);
  expect(redis.eval).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

test('does not send an unmetered request when Redis is down', async () => {
  redis.incrementWithExpiry.mockRejectedValue(new Error('Redis unavailable'));
  await lookup('Makati').expect(503);
  expect(axios.get).not.toHaveBeenCalled();
});

test('sanitizes an upstream error and releases the pending lookup without caching a match', async () => {
  axios.get.mockRejectedValue(new Error('upstream error for geoapify-key-test'));
  const response = await lookup('Makati').expect(503);
  expect(response.body.error.message).toBe('Place lookup is temporarily unavailable');
  expect(response.text).not.toContain('geoapify-key-test');
  expect(redis.eval.mock.calls[1][1].arguments[1]).toBe('');
});

test('treats a malformed upstream response as unavailable', async () => {
  axios.get.mockResolvedValue({ data: { error: 'unexpected payload' } });
  await lookup('Makati').expect(503);
  expect(redis.eval.mock.calls[1][1].arguments[1]).toBe('');
});

const integration = process.env.GEOAPIFY_TEST_REDIS_URL ? describe : describe.skip;
integration('shared Redis place search controls', () => {
  const client = createClient({
    url: process.env.GEOAPIFY_TEST_REDIS_URL,
    socket: { reconnectStrategy: false, connectTimeout: 2000 },
  });
  const keys = new Set();

  beforeAll(() => client.connect());
  beforeEach(() => {
    redis.incrementWithExpiry.mockImplementation(async (key, window) => {
      keys.add(key);
      const [count] = await client.multi().incr(key).expire(key, window, 'NX').exec();
      return count;
    });
    redis.eval.mockImplementation((script, options) => {
      options.keys.forEach(key => keys.add(key));
      return client.eval(script, options);
    });
    redis.mGet.mockImplementation(queryKeys => client.mGet(queryKeys));
  });
  afterEach(async () => {
    if (keys.size) await client.del([...keys]);
    keys.clear();
  });
  afterAll(async () => {
    if (client.isOpen) await client.quit();
  });

  test('coalesces concurrent requests, reuses the cache, and spends only one daily reservation', async () => {
    let providerCalled;
    const providerStarted = new Promise(resolve => { providerCalled = resolve; });
    let completeProvider;
    axios.get.mockImplementation(() => new Promise(resolve => {
      completeProvider = resolve;
      providerCalled();
    }));
    const first = lookup('Makati').expect(200).then(response => response);
    await providerStarted;

    redis.mGet.mockImplementationOnce(queryKeys => {
      completeProvider({ data: { results: [match] } });
      return client.mGet(queryKeys);
    });
    const second = lookup('MAKATI', 2).expect(200);
    const results = await Promise.all([first, second]);
    expect(results.map(response => response.body.data.places)).toEqual([[place], [place]]);
    await lookup('  makati  ', 3).expect(200, { data: { places: [place] } });
    expect(axios.get).toHaveBeenCalledTimes(1);

    const day = [...keys].find(key => key.includes(':day:'));
    const cached = [...keys].find(key => key.includes(':results:'));
    expect(await client.get(day)).toBe('1');
    expect(await client.ttl(cached)).toBeGreaterThanOrEqual(299);
  });

  test('stops at the default daily cap even when distinct lookups race', async () => {
    const day = `${prefix}:day:${new Date().toISOString().slice(0, 10)}`;
    keys.add(day);
    await client.setEx(day, 60, '99');
    const results = await Promise.all([lookup('Makati'), lookup('Pasig', 2), lookup('Manila', 3)]);
    expect(results.map(response => response.status).sort()).toEqual([200, 429, 429]);
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(await client.get(day)).toBe('100');
  });

  test('counts cached requests against the account limit and keeps accounts separate', async () => {
    for (let i = 0; i < 10; i++) await lookup('Makati').expect(200);
    await lookup('Makati').expect(429);
    await lookup('Makati', 2).expect(200);
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test('counts failed provider calls and still serves cached places after reaching the daily cap', async () => {
    process.env.GEOAPIFY_DAILY_LIMIT = '2';
    await lookup('Makati').expect(200);
    axios.get.mockRejectedValueOnce(new Error('upstream failure'));
    await lookup('Pasig').expect(503);
    await lookup('Pasig').expect(429);
    await lookup('Makati').expect(200, { data: { places: [place] } });
    expect(axios.get).toHaveBeenCalledTimes(2);
  });
});
