process.env.API_RATE_LIMIT_TEST_ENABLED = '1';

const mockCounters = new Map();
jest.mock('../config/redis', () => ({
  incrementWithExpiry: jest.fn(async (key) => {
    const count = (mockCounters.get(key) || 0) + 1;
    mockCounters.set(key, count);
    return count;
  }),
}));

const request = require('supertest');
const redis = require('../config/redis');
const app = require('../index');

describe('shared API rate limiting', () => {
  beforeEach(() => {
    mockCounters.clear();
    redis.incrementWithExpiry.mockClear();
  });

  it.each([
    ['GET', '/api/v1/not-found-for-rate-limit-test', '300', 'read'],
    ['GET', '/api/v1/marketplace/search?lat=14.5312&lon=120.9844&radius=3', '120', 'map'],
    ['GET', '/api/v1/marketplace/discovery/candidates?lat=14.5312&lon=120.9844&radius=3', '120', 'map'],
    ['POST', '/api/v1/not-found-for-rate-limit-test', '30', 'write'],
    ['POST', '/api/v1/auth/login', '30', 'write'],
    ['POST', '/api/v1/marketplace/places/autocomplete', '120', 'map'],
  ])('applies the %s %s policy', async (method, path, max, bucket) => {
    const response = await request(app)[method.toLowerCase()](path);
    expect(response.headers['ratelimit-limit']).toBe(max);
    expect(redis.incrementWithExpiry).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^api-rate:${bucket}:`)), 900,
    );
  });

  it('returns 429 and Retry-After after the shared bucket is exhausted', async () => {
    await request(app).post('/api/v1/not-found-for-rate-limit-test');
    const key = redis.incrementWithExpiry.mock.calls[0][0];
    mockCounters.set(key, 30);
    const response = await request(app).post('/api/v1/not-found-for-rate-limit-test');
    expect(response.status).toBe(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(response.body.retryAfter).toBe(Number(response.headers['retry-after']));
  });

  it('closes discovery when Redis is unavailable', async () => {
    redis.incrementWithExpiry.mockRejectedValueOnce(new Error('Redis offline'));
    const response = await request(app).get('/api/v1/marketplace/search');
    expect(response.status).toBe(503);
    expect(response.headers['retry-after']).toBe('5');
  });
});
