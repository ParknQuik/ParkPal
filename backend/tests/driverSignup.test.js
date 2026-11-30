const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { prisma } = require('./setup');
const { createDriverSignupToken, generateToken, hashPassword } = require('../services/auth');
const { sendDriverSignupEmail } = require('../services/email');
jest.mock('../services/email', () => ({ sendDriverSignupEmail: jest.fn() }));
jest.mock('hibp', () => ({ pwnedPassword: async () => 0 }));

const app = express();
app.use(express.json());
const pass = (_req, _res, next) => next();
require('../routes/auth')(app, { register: pass, reset: pass, login: pass });
const invited = 'signup-fixture@example.com';
const demo = 'demo-fixture@example.com';
const password = 'ExampleSecret953!';
const requestLink = email => request(app).post('/auth/driver-invitation').send({ email });
const complete = (token, override = {}) => request(app).post('/auth/driver-setup').send({ token, name: 'Test Driver', password, ...override });
const login = email => request(app).post('/auth/login').send({ email, password });
const cleanup = () => prisma.user.deleteMany({ where: { email: { in: [invited, demo] } } });

beforeEach(async () => {
  process.env.SEED_INVITE_ONLY = 'true';
  process.env.SEED_INVITED_EMAILS = [invited, demo].join(',');
  await cleanup();
  sendDriverSignupEmail.mockReset();
});
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

test('requests normalize email and acknowledge uninvited, existing and delivery failure identically', async () => {
  await prisma.user.create({ data: { email: demo, name: 'Demo Driver', role: 'driver', password: await hashPassword(password) } });
  const allowed = await requestLink('  ' + invited.toUpperCase() + ' ');
  expect(allowed.status).toBe(202);
  expect(sendDriverSignupEmail.mock.calls[0][0]).toBe(invited);
  const token = sendDriverSignupEmail.mock.calls[0][1];
  const { iat, exp } = jwt.decode(token);
  expect(exp - iat).toBe(3600);
  for (const email of [demo, 'outsider@example.com']) {
    const response = await requestLink(email);
    expect(response.status).toBe(202);
    expect(response.body).toEqual(allowed.body);
  }
  expect(sendDriverSignupEmail).toHaveBeenCalledTimes(1);
  sendDriverSignupEmail.mockRejectedValueOnce(new Error('provider unavailable'));
  const failed = await requestLink(invited);
  expect(failed.status).toBe(202);
  expect(failed.body).toEqual(allowed.body);
  expect(await prisma.user.findUnique({ where: { email: invited } })).toBeNull();
  expect((await login(demo)).status).toBe(200);
  expect((await request(app).post('/auth/register').send({ email: invited, name: 'Driver', password })).status).toBe(403);
});

test('rejects expired, tampered, other-purpose and revoked invitations', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now - 3601000);
  let expired;
  try { expired = await createDriverSignupToken(invited); } finally { clock.mockRestore(); }
  const valid = await createDriverSignupToken(invited);
  for (const token of [expired, valid + 'x', await generateToken({ id: 1, email: invited })]) {
    expect((await complete(token)).status).toBe(400);
  }
  expect((await complete(valid, { password: 'short' })).status).toBe(400);
  process.env.SEED_INVITED_EMAILS = demo;
  expect((await complete(valid)).status).toBe(400);
  process.env.SEED_INVITE_ONLY = 'false';
  expect((await complete(valid)).status).toBe(400);
});

test('concurrent submissions create one driver and a replay cannot replace the password', async () => {
  const token = await createDriverSignupToken(invited);
  const results = await Promise.all([complete(token, { role: 'admin' }), complete(token)]);
  expect(results.map(r => r.status).sort()).toEqual([201, 400]);
  expect((await complete(token, { password: 'Replacement986!' })).status).toBe(400);
  const response = await login(invited);
  expect(response.status).toBe(200);
  expect(response.body.user.role).toBe('driver');
});
