describe('Redis TLS configuration', () => {
  let createClient;
  let getSecret;
  let client;

  beforeEach(() => {
    jest.resetModules();
    client = {
      isOpen: true,
      on: jest.fn(),
      connect: jest.fn().mockResolvedValue(undefined),
      ping: jest.fn().mockResolvedValue('PONG'),
    };
    createClient = jest.fn(() => client);
    getSecret = jest.fn(async (name) => name === 'redis-url'
      ? 'rediss://default:test@example.upstash.io:6379'
      : '');
    jest.doMock('redis', () => ({ createClient }));
    jest.doMock('../config/secretManager', () => ({ getSecret }));
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function connect() {
    const redis = require('../config/redis');
    await expect(redis.ping()).resolves.toBe('PONG');
    expect(client.connect).toHaveBeenCalledTimes(1);
  }

  it('uses the system trust store when no custom CA is configured', async () => {
    await connect();
    expect(createClient).toHaveBeenCalledWith(expect.objectContaining({
      socket: expect.objectContaining({ tls: true, rejectUnauthorized: true }),
    }));
    expect(createClient.mock.calls[0][0].socket).not.toHaveProperty('ca');
  });

  it('uses a supplied custom CA while retaining certificate verification', async () => {
    getSecret.mockImplementation(async (name) => name === 'redis-ca'
      ? '-----BEGIN CERTIFICATE-----\nprovider-ca\n-----END CERTIFICATE-----\n'
      : 'rediss://default:test@example.upstash.io:6379');
    await connect();
    expect(createClient.mock.calls[0][0].socket).toEqual(expect.objectContaining({
      tls: true,
      rejectUnauthorized: true,
      ca: Buffer.from('-----BEGIN CERTIFICATE-----\nprovider-ca\n-----END CERTIFICATE-----'),
    }));
  });

  it('uses the system trust store when the optional CA secret is absent', async () => {
    getSecret.mockImplementation(async (name) => {
      if (name === 'redis-ca') throw new Error('secret not found');
      return 'rediss://default:test@example.upstash.io:6379';
    });
    await connect();
    expect(createClient.mock.calls[0][0].socket).not.toHaveProperty('ca');
    expect(createClient.mock.calls[0][0].socket.rejectUnauthorized).toBe(true);
  });

  it('does not enable TLS socket options for a plain Redis URL', async () => {
    getSecret.mockResolvedValue('redis://localhost:6379');
    await connect();
    expect(getSecret).not.toHaveBeenCalledWith('redis-ca');
    expect(createClient.mock.calls[0][0].socket).not.toHaveProperty('tls');
  });

  it('reports Redis unavailable when a verified TLS connection fails', async () => {
    client.isOpen = false;
    client.connect.mockRejectedValue(new Error('certificate verify failed'));
    const redis = require('../config/redis');
    await expect(redis.ping()).rejects.toThrow('Redis is unavailable');
    expect(createClient.mock.calls[0][0].socket.rejectUnauthorized).toBe(true);
  });
});
