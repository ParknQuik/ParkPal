const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { createClient } = require('redis');

jest.mock('axios');
jest.mock('../config/prisma', () => ({ user: { findUnique: jest.fn() } }));
jest.mock('../config/secretManager', () => ({ getSecret: async () => 'destination-test-secret' }));
jest.mock('../config/redis', () => ({ eval: jest.fn() }));
jest.mock('../config/logger', () => ({ warn: jest.fn() }));
jest.mock('../controllers/marketplaceController', () => new Proxy({}, { get: () => (req, res) => res.sendStatus(204) }));
jest.mock('../services/regionalParkingService', () => ({}));

const logger = require('../config/logger');
const prisma = require('../config/prisma');
const redis = require('../config/redis');
const { errorHandler } = require('../middleware/errorHandler');
const marketplaceRoutes = require('../routes/marketplace');

const app = express();
const router = express.Router();
marketplaceRoutes(router);
app.use(express.json());
app.use('/api/v1', router);
app.use(errorHandler);

const endpoint = '/api/v1/marketplace/places';
const deployment = `destination-test-${process.pid}-${Date.now()}`;
const prefix = `google-destination:{${deployment}}`;
const originalEnv = process.env;
const sessionToken = 'fa73371b-31d7-4f3e-8ea7-7d2122bb792e';
const placeId = 'ChIJ23aBcf3JlzMRZxCRKiH-Ep0';
const label = 'Greenbelt, Legazpi Street, Makati, Metro Manila, Philippines';
const prediction = (id, text) => ({ placePrediction: { placeId: id, text: { text } } });
const location = { latitude: 14.5527, longitude: 121.0228 };
const attributions = [
  { provider: 'Data provider', providerUri: 'https://example.com/data' },
  { provider: 'Another provider' },
];
const inputs = { autocomplete: { q: 'Greenbelt', sessionToken }, resolve: { placeId, sessionToken } };

function post(action, body = inputs[action], id = 1) {
  const token = jwt.sign({ id }, 'destination-test-secret');
  return request(app).post(`${endpoint}/${action}`).set('Authorization', `Bearer ${token}`).send(body);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  process.env = {
    ...originalEnv,
    GOOGLE_DESTINATION_DEPLOYMENT: deployment,
    GOOGLE_PLACES_API_KEY: 'only-server-google-key',
  };
  delete process.env.GOOGLE_DESTINATION_DAILY_LIMIT;
  prisma.user.findUnique.mockImplementation(async ({ where }) => ({ id: where.id, isActive: true }));
  redis.eval.mockResolvedValue(1);
  axios.post.mockResolvedValue({ data: { suggestions: [prediction(placeId, label)] } });
  axios.get.mockResolvedValue({ data: { location, attributions } });
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = originalEnv;
});

test.each(['autocomplete', 'resolve'])('%s requires an active account', async action => {
  await request(app).post(`${endpoint}/${action}`).send(inputs[action]).expect(401);
  await request(app).post(`${endpoint}/${action}`).set('Authorization', 'Bearer invalid').send(inputs[action]).expect(401);
  prisma.user.findUnique.mockResolvedValue({ id: 1, isActive: false });
  await post(action).expect(401);
  expect(redis.eval).not.toHaveBeenCalled();
  expect(axios.post).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

test.each([
  ['autocomplete', {}, 'q'],
  ['autocomplete', { q: ' ab ', sessionToken }, 'q'],
  ['autocomplete', { q: 'a'.repeat(121), sessionToken }, 'q'],
  ['autocomplete', { q: 'Makati', sessionToken: 'a'.repeat(37) }, 'sessionToken'],
  ['autocomplete', { q: 'Makati', sessionToken: 'bad/token' }, 'sessionToken'],
  ['resolve', { placeId: '../example', sessionToken }, 'placeId'],
  ['resolve', { placeId }, 'sessionToken'],
])('validates %s inputs before reserving quota', async (action, body, field) => {
  const response = await post(action, body).expect(400);
  expect(response.body.details[0].field).toBe(field);
  expect(redis.eval).not.toHaveBeenCalled();
});

test('returns at most five Philippine predictions with full labels and no details requests', async () => {
  const otherMatches = Array.from({ length: 6 }, (_, i) => prediction(`id${i}`, `Place ${i}, Philippines`));
  axios.post.mockResolvedValue({ data: { suggestions: [
    null, prediction('', 'missing ID'), prediction('blank', ' '),
    prediction(placeId, label), prediction(placeId, label), ...otherMatches,
  ] } });

  const response = await post('autocomplete', { q: '  Greenbelt  ', sessionToken }).expect(200).expect('Cache-Control', 'no-store');
  expect(response.body.data.suggestions).toEqual([
    { id: placeId, label },
    ...otherMatches.slice(0, 4).map(({ placePrediction }) => ({ id: placePrediction.placeId, label: placePrediction.text.text })),
  ]);
  expect(axios.post).toHaveBeenCalledWith('https://places.googleapis.com/v1/places:autocomplete', {
    input: 'Greenbelt', includedRegionCodes: ['ph'], sessionToken,
  }, expect.objectContaining({
    headers: {
      'X-Goog-Api-Key': 'only-server-google-key',
      'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text',
    },
    maxRedirects: 0,
  }));
  expect(axios.get).not.toHaveBeenCalled();
});

test.each([{}, { suggestions: [] }])('returns an empty result for %p', async data => {
  axios.post.mockResolvedValue({ data });
  await post('autocomplete').expect(200, { data: { suggestions: [] } });
});

test('resolves only the selected ID with the same session token and applicable attributions', async () => {
  await post('resolve').expect(200, { data: { place: { id: placeId, ...location, attributions } } }).expect('Cache-Control', 'no-store');
  expect(axios.get).toHaveBeenCalledWith(`https://places.googleapis.com/v1/places/${placeId}`, expect.objectContaining({
    headers: { 'X-Goog-Api-Key': 'only-server-google-key', 'X-Goog-FieldMask': 'location,attributions' },
    params: { sessionToken },
    maxRedirects: 0,
  }));
  expect(axios.post).not.toHaveBeenCalled();
});

test.each([['autocomplete', -1, '100'], ['resolve', -2, '12']])('blocks %s when Redis denies quota', async (action, status, cap) => {
  if (cap !== '100') process.env.GOOGLE_DESTINATION_DAILY_LIMIT = cap;
  redis.eval.mockResolvedValue(status);
  await post(action, inputs[action], 17).expect(429);
  expect(redis.eval).toHaveBeenCalledWith(expect.any(String), {
    keys: [`${prefix}:account:17`, `${prefix}:daily`],
    arguments: ['30', cap, expect.any(String)],
  });
  expect(axios.post).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

test('returns 503 if Redis or the server key is unavailable', async () => {
  redis.eval.mockRejectedValue(new Error('Redis offline'));
  await post('autocomplete').expect(503);
  delete process.env.GOOGLE_PLACES_API_KEY;
  await post('resolve').expect(503);
  expect(redis.eval).toHaveBeenCalledTimes(1);
  expect(axios.post).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

test.each([
  ['autocomplete', 'post', 403, 'PERMISSION_DENIED', 'ACCESS_DENIED'],
  ['resolve', 'get', 400, 'INVALID_ARGUMENT', 'PRIVATE_REQUEST_DATA'],
])('logs sanitized Google errors for %s and returns a generic 503',
  async (operation, method, status, googleStatus, reason) => {
    const key = process.env.GOOGLE_PLACES_API_KEY;
    const sensitiveValues = [key, inputs.autocomplete.q, placeId, sessionToken, 'PRIVATE_REQUEST_DATA'];
    const rawMessage = sensitiveValues.join(' ');
    axios[method].mockRejectedValue(Object.assign(new Error(rawMessage), {
      code: 'ERR_BAD_REQUEST',
      config: { headers: { 'X-Goog-Api-Key': key }, data: inputs.autocomplete, params: { sessionToken } },
      response: {
        status,
        data: {
          error: {
            status: googleStatus,
            message: rawMessage,
            details: [
              { '@type': 'type.googleapis.com/google.rpc.BadRequest', reason: 'SERVICE_DISABLED' },
              { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, metadata: { rawMessage } },
            ],
          },
        },
      },
    }));

    const response = await post(operation).expect(503);
    expect(response.body.error.message).toBe('Google place lookup is temporarily unavailable');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('Google Places request failed', {
      operation,
      upstreamStatus: status,
      ...(operation === 'autocomplete' ? { googleReason: 'ACCESS_DENIED' } : { googleStatus }),
    });
    for (const value of sensitiveValues) {
      expect(response.text).not.toContain(value);
      expect(JSON.stringify([logger.warn.mock.calls, console.error.mock.calls])).not.toContain(value);
    }
    expect(redis.eval).toHaveBeenCalledTimes(1);
  }
);

test('logs only the transport code for a timeout', async () => {
  axios.get.mockRejectedValue(Object.assign(new Error('request timed out with private parameters'), {
    code: 'ECONNABORTED',
    config: { params: { sessionToken } },
  }));

  await post('resolve').expect(503);
  expect(logger.warn).toHaveBeenCalledWith('Google Places request failed', {
    operation: 'resolve',
    transportCode: 'ECONNABORTED',
  });
});

test('handles unexpected upstream payloads and invalid coordinates', async () => {
  axios.post.mockResolvedValue({ data: { suggestions: 'unexpected' } });
  axios.get.mockResolvedValue({ data: { location: { latitude: null, longitude: 200 } } });
  await post('autocomplete').expect(503);
  await post('resolve').expect(503);
});

const integration = process.env.GOOGLE_DESTINATION_TEST_REDIS_URL ? describe : describe.skip;
integration('real Redis destination quotas', () => {
  const client = createClient({
    url: process.env.GOOGLE_DESTINATION_TEST_REDIS_URL,
    socket: { reconnectStrategy: false, connectTimeout: 2000 },
  });
  const keys = new Set();
  const dayKey = `${prefix}:daily`;

  beforeAll(() => client.connect());
  beforeEach(() => {
    redis.eval.mockImplementation((script, options) => {
      options.keys.forEach(key => keys.add(key));
      return client.eval(script, options);
    });
  });
  afterEach(async () => {
    if (keys.size) await client.del([...keys]);
    keys.clear();
  });
  afterAll(async () => {
    if (client.isOpen) await client.quit();
  });

  test('both endpoints share a rolling 30-call account limit and preserve other accounts', async () => {
    for (let i = 0; i < 30; i++) await post(i % 2 ? 'autocomplete' : 'resolve').expect(200);
    await post('autocomplete').expect(429);
    await post('resolve').expect(429);
    await post('resolve', inputs.resolve, 2).expect(200);
    expect(await client.get(dayKey)).toBe('31');
    expect(axios.post).toHaveBeenCalledTimes(15);
    expect(axios.get).toHaveBeenCalledTimes(16);
  });

  test('only one request can spend the last daily reservation and it expires at UTC midnight', async () => {
    keys.add(dayKey);
    await client.setEx(dayKey, 60, '99');
    const results = await Promise.all([post('autocomplete'), post('resolve', inputs.resolve, 2)]);
    expect(results.map(response => response.status).sort()).toEqual([200, 429]);
    expect(await client.get(dayKey)).toBe('100');
    const now = await client.time();
    const seconds = Math.floor(now.getTime() / 1000);
    const expectedTTL = 86400 - (seconds % 86400);
    expect(await client.ttl(dayKey)).toBeGreaterThanOrEqual(expectedTTL - 1);
    expect(await client.ttl(dayKey)).toBeLessThanOrEqual(expectedTTL);
  });

  test('failed provider calls consume the configurable daily budget', async () => {
    process.env.GOOGLE_DESTINATION_DAILY_LIMIT = '1';
    axios.post.mockRejectedValueOnce(new Error('upstream failure'));
    await post('autocomplete').expect(503);
    await post('resolve', inputs.resolve, 2).expect(429);
    expect(axios.get).not.toHaveBeenCalled();
  });
});
