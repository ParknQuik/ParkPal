const request = require('supertest');
const express = require('express');
const cors = require('cors');
const {
  setupTestDatabase,
  teardownTestDatabase,
  prisma,
} = require('./setup');

jest.mock('../services/paymongo', () => {
  const mockIntentDetails = new Map();
  return {
  publicKey: 'pk_test_public',
  __mockIntentDetails: mockIntentDetails,
  createPaymentIntent: jest.fn(async ({ amount = 0, captureType = 'automatic', metadata = {} } = {}) => {
    const id = `pi_test_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const attributes = { client_key: 'pi_test_client_key', public_key: 'pk_test_public', status: captureType === 'manual' ? 'awaiting_capture' : 'succeeded', amount: Math.round(amount * 100), currency: 'PHP', metadata };
    mockIntentDetails.set(id, attributes);
    return { success: true, paymentIntent: { id, attributes } };
  }),
  getPaymentIntent: jest.fn(async (paymentIntentId) => ({
    success: true,
    paymentIntent: {
      id: paymentIntentId,
      attributes: mockIntentDetails.get(paymentIntentId) || { status: 'awaiting_capture', amount: 0, currency: 'PHP' },
    },
  })),
  capturePaymentIntent: jest.fn(async (paymentIntentId) => ({
    success: true,
    paymentIntent: {
      id: paymentIntentId,
      attributes: {
        status: 'succeeded',
      },
    },
  })),
  createSource: jest.fn(async () => ({
    success: true,
    source: {
      id: 'src_test',
      attributes: {
        redirect: {
          checkout_url: 'https://checkout.test/paymongo',
        },
      },
    },
  })),
  createPayment: jest.fn(async () => ({
    success: true,
    payment: {
      id: 'pay_test',
    },
  })),
  verifyWebhookSignature: jest.fn(() => true),
  ensureInitialized: jest.fn(async () => {}),
  };
});

// Create test app
const app = express();
app.use(cors());
app.use(express.json());

// Create a mock rate limiter for tests
const rateLimit = require('express-rate-limit');
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many requests, please try again later.',
});

// Import v1 router
const v1Router = require('../routes/v1');
const paymongoService = require('../services/paymongo');
const paymentsController = require('../controllers/paymentsController');
app.use('/api/v1', v1Router(authLimiter));

let testData = {};
let authTokens = {};
let testBooking;

beforeAll(async () => {
  testData = await setupTestDatabase();

  // Login test users to get tokens
  const driverLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({
      email: 'test-driver@example.com',
      password: 'testpass123',
    });
  authTokens.driver = driverLogin.body.token;

  const hostLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({
      email: 'test-host@example.com',
      password: 'testpass123',
    });
  authTokens.host = hostLogin.body.token;

  // Create a test booking for payment tests
  const startTime = new Date(Date.now() + 3600000);
  const endTime = new Date(Date.now() + 7200000);

  testBooking = await prisma.booking.create({
    data: {
      slotId: testData.slot.id,
      userId: testData.users.driver.id,
      startTime,
      endTime,
      price: 50,
      platformFee: 2.5,
      hostEarnings: 47.5,
      status: 'pending',
    },
  });
});

afterAll(async () => {
  await teardownTestDatabase();
});

describe('Payment API Tests', () => {
  const makePendingBooking = () => prisma.booking.create({ data: {
    slotId: testData.slot.id, userId: testData.users.driver.id,
    startTime: new Date(Date.now() + 60 * 60 * 1000), endTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
    price: 50, platformFee: 2.5, hostEarnings: 47.5, status: 'pending',
  } });
  it('rejects client-supplied intent amounts', async () => {
    const response = await request(app)
      .post('/api/v1/payments/intent')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ bookingId: testBooking.id, paymentMethod: 'card', amount: 0.01 });
    expect(response.status).toBe(400);
  });

  it('reuses the active provider intent for a repeated booking request', async () => {
    const booking = await makePendingBooking();
    const payload = { bookingId: booking.id, paymentMethod: 'card' };
    const first = await request(app).post('/api/v1/payments/intent').set('Authorization', `Bearer ${authTokens.driver}`).send(payload);
    const second = await request(app).post('/api/v1/payments/intent').set('Authorization', `Bearer ${authTokens.driver}`).send(payload);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.paymentIntentId).toBe(first.body.paymentIntentId);
    expect(await prisma.payment.count({ where: { bookingId: booking.id, purpose: 'booking' } })).toBe(1);
  });

  it('rejects a provider intent whose amount differs from the stored payment', async () => {
    const booking = await makePendingBooking();
    const intent = await request(app).post('/api/v1/payments/intent')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ bookingId: booking.id, paymentMethod: 'card' });
    const attrs = paymongoService.__mockIntentDetails.get(intent.body.paymentIntentId);
    attrs.amount += 1;
    const response = await request(app).post('/api/v1/payments/confirm')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ paymentIntentId: intent.body.paymentIntentId });
    expect(response.status).toBe(409);
    expect(response.body.error).toContain('amount or currency');
  });

  it('prices extension intents on the server and binds them to the owned booking and requested hours', async () => {
    const booking = await makePendingBooking();
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'confirmed' } });
    const response = await request(app).post('/api/v1/payments/extension-intent')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ bookingId: booking.id, hours: 2, paymentMethod: 'card' });
    const base = testData.slot.price * 2;
    const expected = Number((base + 10 + base * 0.05).toFixed(2));
    expect(response.status).toBe(201);
    expect(response.body.amount).toBe(expected);
    expect(await prisma.payment.findFirst({ where: { transactionId: response.body.paymentIntentId } })).toMatchObject({ purpose: 'extension', extensionHours: 2, amount: expected, userId: testData.users.driver.id, bookingId: booking.id });
  });

  it('reuses a paid extension intent until the extension is applied', async () => {
    const booking = await makePendingBooking();
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'confirmed' } });
    const payload = { bookingId: booking.id, hours: 1, paymentMethod: 'card' };
    const first = await request(app).post('/api/v1/payments/extension-intent')
      .set('Authorization', `Bearer ${authTokens.driver}`).send(payload);
    expect(first.status).toBe(201);
    await prisma.payment.update({ where: { id: first.body.paymentId }, data: { status: 'completed' } });
    const second = await request(app).post('/api/v1/payments/extension-intent')
      .set('Authorization', `Bearer ${authTokens.driver}`).send(payload);
    expect(second.status).toBe(200);
    expect(second.body.paymentIntentId).toBe(first.body.paymentIntentId);
    expect(await prisma.payment.count({ where: { bookingId: booking.id, purpose: 'extension' } })).toBe(1);
  });

  it('does not create an extension intent for an unpaid booking', async () => {
    const booking = await makePendingBooking();
    const response = await request(app).post('/api/v1/payments/extension-intent')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ bookingId: booking.id, hours: 1, paymentMethod: 'card' });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/confirmed or active/);
  });

  it('does not create an extension intent for another users booking', async () => {
    const booking = await makePendingBooking();
    const response = await request(app).post('/api/v1/payments/extension-intent')
      .set('Authorization', `Bearer ${authTokens.host}`)
      .send({ bookingId: booking.id, hours: 1, paymentMethod: 'card' });
    expect(response.status).toBe(403);
  });

  it('keeps webhook retries and out-of-order failures idempotent', async () => {
    const booking = await makePendingBooking();
    const intent = await request(app).post('/api/v1/payments/intent')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ bookingId: booking.id, paymentMethod: 'card' });
    const callWebhook = async (type) => {
      const req = {
        headers: { 'paymongo-signature': 'test_signature' },
        body: Buffer.from(JSON.stringify({ data: { attributes: { type, data: { attributes: { payment_intent_id: intent.body.paymentIntentId } } } } })),
      };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const next = jest.fn();
      await paymentsController.handleWebhook(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
    };
    await Promise.all([callWebhook('payment.paid'), callWebhook('payment.paid')]);
    await callWebhook('payment.failed');
    expect((await prisma.payment.findFirst({ where: { transactionId: intent.body.paymentIntentId } })).status).toBe('completed');
    expect((await prisma.booking.findUnique({ where: { id: booking.id } })).status).toBe('confirmed');
  });

  it('records a captured payment for reconciliation without reopening an expired booking', async () => {
    const booking = await makePendingBooking();
    const intent = await request(app).post('/api/v1/payments/intent')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ bookingId: booking.id, paymentMethod: 'card' });
    expect(intent.status).toBe(201);
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'expired' } });

    const response = await request(app).post('/api/v1/payments/confirm')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ paymentIntentId: intent.body.paymentIntentId });

    expect(response.status).toBe(409);
    expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({ status: 'expired' });
    expect(await prisma.payment.findUnique({ where: { id: intent.body.paymentId } })).toMatchObject({
      status: 'completed', refundStatus: 'manual_review',
    });
  });

  it('derives the PHP payment amount from the stored booking and accepts no client amount', async () => {
    const booking = await makePendingBooking();
    const response = await request(app)
      .post('/api/v1/payments/intent')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ bookingId: booking.id, paymentMethod: 'card' });

    expect(response.status).toBe(201);
    expect(paymongoService.createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ amount: 52.5 }));
    expect(response.body.amount).toBe(52.5);
    const payment = await prisma.payment.findFirst({ where: { bookingId: booking.id, transactionId: response.body.paymentIntentId } });
    expect(payment.amount).toBe(52.5);
  });

  describe('retired legacy payment endpoints', () => {
    it('returns 410 with migration guidance for POST /payments', async () => {
      const response = await request(app)
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({ amount: 1, bookingId: testBooking.id, paymentMethod: 'card' });
      expect(response.status).toBe(410);
      expect(response.body.error).toContain('/payments/intent');
    });

    it('returns 410 with migration guidance for POST /payments/gcash', async () => {
      const response = await request(app)
        .post('/api/v1/payments/gcash')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({ amount: 1, bookingId: testBooking.id, paymentMethod: 'gcash' });
      expect(response.status).toBe(410);
      expect(response.body.error).toContain('/payments/intent');
    });

    it('requires authentication for retired endpoints', async () => {
      const response = await request(app).post('/api/v1/payments').send({});
      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/v1/payments', () => {
    beforeAll(async () => {
      // Create some payments for testing
      await prisma.payment.deleteMany({
        where: { userId: testData.users.driver.id },
      });

      for (let i = 0; i < 3; i++) {
        const startTime = new Date(Date.now() + 3600000 * (i + 1));
        const endTime = new Date(Date.now() + 7200000 * (i + 1));

        const booking = await prisma.booking.create({
          data: {
            slotId: testData.slot.id,
            userId: testData.users.driver.id,
            startTime,
            endTime,
            price: 50,
            platformFee: 2.5,
            hostEarnings: 47.5,
            status: 'pending',
          },
        });

        await prisma.payment.create({
          data: {
            userId: testData.users.driver.id,
            bookingId: booking.id,
            paymentMethod: 'card',
            amount: 50,
            status: 'completed',
          },
        });

        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });

    it('should return user payments', async () => {
      const response = await request(app)
        .get('/api/v1/payments')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBeGreaterThanOrEqual(3);
    });

    it('should include booking and slot information', async () => {
      const response = await request(app)
        .get('/api/v1/payments')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      if (response.body.length > 0) {
        expect(response.body[0]).toHaveProperty('booking');
        expect(response.body[0].booking).toHaveProperty('slot');
      }
    });

    it('should order payments by creation date (newest first)', async () => {
      const response = await request(app)
        .get('/api/v1/payments')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);

      for (let i = 1; i < response.body.length; i++) {
        const prev = new Date(response.body[i - 1].createdAt);
        const curr = new Date(response.body[i].createdAt);
        expect(prev.getTime()).toBeGreaterThanOrEqual(curr.getTime());
      }
    });

    it('should only return payments for authenticated user', async () => {
      const response = await request(app)
        .get('/api/v1/payments')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      response.body.forEach((payment) => {
        expect(payment.userId).toBe(testData.users.driver.id);
      });
    });

    it('should fail without authentication', async () => {
      const response = await request(app).get('/api/v1/payments');

      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/v1/payments/:id', () => {
    let testPayment;

    beforeAll(async () => {
      const startTime = new Date(Date.now() + 3600000);
      const endTime = new Date(Date.now() + 7200000);

      const booking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime,
          endTime,
          price: 50,
          platformFee: 2.5,
          hostEarnings: 47.5,
          status: 'pending',
        },
      });

      testPayment = await prisma.payment.create({
        data: {
          userId: testData.users.driver.id,
          bookingId: booking.id,
          paymentMethod: 'card',
          amount: 50,
          status: 'completed',
        },
      });
    });

    it('should return a specific payment', async () => {
      const response = await request(app)
        .get(`/api/v1/payments/${testPayment.id}`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(testPayment.id);
      expect(response.body.userId).toBe(testData.users.driver.id);
      expect(response.body).toHaveProperty('booking');
    });

    it('should include booking and slot information', async () => {
      const response = await request(app)
        .get(`/api/v1/payments/${testPayment.id}`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('booking');
      expect(response.body.booking).toHaveProperty('slot');
    });

    it('should fail without authentication', async () => {
      const response = await request(app).get(`/api/v1/payments/${testPayment.id}`);

      expect(response.status).toBe(401);
    });

    it('should fail when accessing another users payment', async () => {
      const response = await request(app)
        .get(`/api/v1/payments/${testPayment.id}`)
        .set('Authorization', `Bearer ${authTokens.host}`);

      expect(response.status).toBe(403);
      expect(response.body).toHaveProperty('error');
      expect(response.body.error).toContain('Unauthorized');
    });

    it('should fail for non-existent payment', async () => {
      const response = await request(app)
        .get('/api/v1/payments/99999')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(403);
    });
  });

  describe('Payment Authorization and Capture Tests', () => {
    let openModeBooking;
    let fixedModeBooking;

    beforeEach(async () => {
      // Create open mode booking for authorization tests
      openModeBooking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000),
          endTime: null, // Open mode has no end time
          rentalMode: 'open',
          maxDuration: 12,
          status: 'pending',
          price: 600, // 12 hours * 50
          authAmount: 600,
          platformFee: 30,
          hostEarnings: 570
        }
      });

      // Create fixed mode booking for comparison
      fixedModeBooking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000),
          endTime: new Date(Date.now() + 3 * 60 * 60 * 1000),
          rentalMode: 'fixed',
          status: 'pending',
          price: 150,
          platformFee: 7.5,
          hostEarnings: 142.5
        }
      });
    });

    describe('POST /api/v1/payments/intent - Authorization for Open Mode', () => {
      it('should create payment intent with manual capture for open mode', async () => {
        const response = await request(app)
          .post('/api/v1/payments/intent')
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
              paymentMethod: 'card',
            bookingId: openModeBooking.id
          });

        expect(response.status).toBe(201);
        expect(response.body).toHaveProperty('paymentIntentId');
        expect(response.body.message).toContain('Authorization hold');

        // Verify authId was stored in booking
        const updatedBooking = await prisma.booking.findUnique({
          where: { id: openModeBooking.id }
        });
        expect(updatedBooking.authId).toBeTruthy();
      });

      it('should create payment intent with automatic capture for fixed mode', async () => {
        const response = await request(app)
          .post('/api/v1/payments/intent')
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
              paymentMethod: 'card',
            bookingId: fixedModeBooking.id
          });

        expect(response.status).toBe(201);
        expect(response.body).toHaveProperty('paymentIntentId');
        expect(response.body.message).not.toContain('authorized');

        // Fixed mode should not store authId
        const updatedBooking = await prisma.booking.findUnique({
          where: { id: fixedModeBooking.id }
        });
        expect(updatedBooking.authId).toBeNull();
      });
    });

    describe('POST /api/v1/payments/confirm - Confirm Authorization', () => {
      let paymentIntentId;

      beforeEach(async () => {
        // Create payment intent first
        const intentResponse = await request(app)
          .post('/api/v1/payments/intent')
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
              paymentMethod: 'card',
            bookingId: openModeBooking.id
          });

        paymentIntentId = intentResponse.body.paymentIntentId;
      });

      it('should confirm authorization and update payment status to authorized', async () => {
        const response = await request(app)
          .post('/api/v1/payments/confirm')
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            paymentIntentId
          });

        expect(response.status).toBe(200);

        // Verify payment status is 'authorized' not 'completed'
        const payment = await prisma.payment.findFirst({
          where: {
            transactionId: paymentIntentId
          }
        });
        expect(payment.status).toBe('authorized');
      });
    });

    describe('QR Checkout with Payment Capture', () => {
      let session;
      let authPayment;

      beforeEach(async () => {
        // Clean up any existing payments with same transactionId
        await prisma.payment.deleteMany({
          where: { transactionId: 'test_auth_payment_intent_123' }
        });

        // Set booking to confirmed with authId
        await prisma.booking.update({
          where: { id: openModeBooking.id },
          data: {
            status: 'confirmed',
            authId: 'test_auth_payment_intent_123'
          }
        });

        // Create payment with authorized status
        authPayment = await prisma.payment.create({
          data: {
            userId: testData.users.driver.id,
            bookingId: openModeBooking.id,
            amount: openModeBooking.authAmount,
            paymentMethod: 'card',
            status: 'authorized',
            transactionId: 'test_auth_payment_intent_123'
          }
        });

        // Create parking session (check-in)
        session = await prisma.parkingSession.create({
          data: {
            userId: testData.users.driver.id,
            slotId: testData.slot.id,
            bookingId: openModeBooking.id,
            sessionType: 'roadside_qr',
            checkInTime: new Date(Date.now() - 2 * 60 * 60 * 1000), // 2 hours ago
            status: 'active'
          }
        });
      });

      it('should capture payment at checkout for open mode booking', async () => {
        const response = await request(app)
          .post('/api/v1/marketplace/qr/checkout')
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            sessionId: session.id,
            qrData: await require('../services/qrcode').generateQRCodeData(testData.slot.id.toString())
          });

        expect(response.status).toBe(200);

        // Verify session completed
        const completedSession = await prisma.parkingSession.findUnique({
          where: { id: session.id }
        });
        expect(completedSession.status).toBe('completed');
        expect(completedSession.totalAmount).toBeTruthy();
        expect(completedSession.durationMinutes).toBeTruthy();

        // Verify payment was updated to completed
        const completedPayment = await prisma.payment.findUnique({
          where: { id: authPayment.id }
        });
        expect(completedPayment.status).toBe('completed');
        expect(completedPayment.amount).toBeLessThanOrEqual(openModeBooking.authAmount);

        // Verify booking was completed
        const completedBooking = await prisma.booking.findUnique({
          where: { id: openModeBooking.id }
        });
        expect(completedBooking.status).toBe('completed');
        expect(completedBooking.endTime).toBeTruthy(); // endTime should now be set
      });

      it('should handle overstay scenario (actual > authorized)', async () => {
        // Update session to have been active for 15 hours (beyond 12 hour max)
        await prisma.parkingSession.update({
          where: { id: session.id },
          data: {
            checkInTime: new Date(Date.now() - 15 * 60 * 60 * 1000)
          }
        });

        const response = await request(app)
          .post('/api/v1/marketplace/qr/checkout')
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            sessionId: session.id,
            qrData: await require('../services/qrcode').generateQRCodeData(testData.slot.id.toString())
          });

        expect(response.status).toBe(200);

        // Verify overstay notification created
        const overstayNotification = await prisma.notification.findFirst({
          where: {
            userId: testData.users.driver.id,
            body: {
              contains: 'Additional charge'
            }
          }
        });
        expect(overstayNotification).toBeTruthy();
      });

      it('should handle checkout when actual time < authorized amount', async () => {
        // Update session to only 1 hour (less than 12 hour auth)
        await prisma.parkingSession.update({
          where: { id: session.id },
          data: {
            checkInTime: new Date(Date.now() - 60 * 60 * 1000) // 1 hour ago
          }
        });

        const response = await request(app)
          .post('/api/v1/marketplace/qr/checkout')
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            sessionId: session.id,
            qrData: await require('../services/qrcode').generateQRCodeData(testData.slot.id.toString())
          });

        expect(response.status).toBe(200);

        // Verify only actual amount was captured
        const completedPayment = await prisma.payment.findUnique({
          where: { id: authPayment.id }
        });
        
        // 1 hour parking should be much less than 12 hour authorization
        expect(completedPayment.amount).toBeLessThan(openModeBooking.authAmount);
        expect(completedPayment.platformFeeAmount).toBeCloseTo(completedPayment.capturedParkingAmount * 0.05, 2);
        expect(completedPayment.amount).toBeCloseTo(completedPayment.capturedParkingAmount + completedPayment.platformFeeAmount, 2);
      });
    });
  });
});

describe('Cash Payment Tests', () => {
  let cashBooking;

  beforeEach(async () => {
    // Create pending booking for cash payment
    cashBooking = await prisma.booking.create({
      data: {
        slotId: testData.slot.id,
        userId: testData.users.driver.id,
        startTime: new Date(Date.now() + 60 * 60 * 1000),
        endTime: new Date(Date.now() + 3 * 60 * 60 * 1000),
        rentalMode: 'fixed',
        status: 'pending',
        price: 150,
        platformFee: 7.5,
        hostEarnings: 142.5
      }
    });
  });

  describe('POST /api/v1/payments/intent - Cash Payment', () => {
    it('should return cash payment intent without creating Stripe payment', async () => {
      const response = await request(app)
        .post('/api/v1/payments/intent')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          paymentMethod: 'cash',
          bookingId: cashBooking.id
        });

      expect(response.status).toBe(200);
      expect(response.body.paymentIntentId).toMatch(/^cash_/);
      expect(response.body.message).toContain('Cash');
      expect(response.body.requiresPayment).toBe(false);
    });

    it('should require booking for cash payment intent', async () => {
      const response = await request(app)
        .post('/api/v1/payments/intent')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          amount: 100,
          paymentMethod: 'cash'
          // Missing bookingId
        });

      expect(response.status).toBe(400);
    });
  });

describe('POST /api/v1/payments/confirm - Cash Payment', () => {
    it('should confirm booking with cash payment', async () => {
       // First create the cash payment intent
       const intentResponse = await request(app)
         .post('/api/v1/payments/intent')
         .set('Authorization', `Bearer ${authTokens.driver}`)
         .send({
            paymentMethod: 'cash',
           bookingId: cashBooking.id
         });

       const paymentIntentId = intentResponse.body.paymentIntentId;

       const response = await request(app)
         .post('/api/v1/payments/confirm')
         .set('Authorization', `Bearer ${authTokens.driver}`)
         .send({
           paymentIntentId
         });

       expect(response.status).toBe(200);
       expect(response.body.message).toContain('cash');

       const retry = await request(app)
         .post('/api/v1/payments/confirm')
         .set('Authorization', `Bearer ${authTokens.driver}`)
         .send({ paymentIntentId });
       expect(retry.status).toBe(200);
       expect(retry.body.booking.status).toBe('confirmed');

       // Verify payment created with pending status
       const payment = await prisma.payment.findFirst({
         where: { bookingId: cashBooking.id }
       });
       expect(payment).toBeTruthy();
       expect(payment.paymentMethod).toBe('cash');
       expect(payment.status).toBe('pending');

       // Verify booking confirmed
       const updatedBooking = await prisma.booking.findUnique({
         where: { id: cashBooking.id }
       });
       expect(updatedBooking.status).toBe('confirmed');
     });

    it('should fail to confirm with forged payment intent ID', async () => {
       // Attempt to forge a payment intent ID with predictable format
       const forgedPaymentIntentId = `cash_${cashBooking.id}_12345`;

       const response = await request(app)
         .post('/api/v1/payments/confirm')
         .set('Authorization', `Bearer ${authTokens.driver}`)
         .send({
           paymentIntentId: forgedPaymentIntentId
         });

       // Should fail because the forged token doesn't exist in database
       expect(response.status).toBe(404);
     });

    it('should create notification for host', async () => {
       // First create the cash payment intent
       const intentResponse = await request(app)
         .post('/api/v1/payments/intent')
         .set('Authorization', `Bearer ${authTokens.driver}`)
         .send({
            paymentMethod: 'cash',
           bookingId: cashBooking.id
         });

       const paymentIntentId = intentResponse.body.paymentIntentId;

       await request(app)
         .post('/api/v1/payments/confirm')
         .set('Authorization', `Bearer ${authTokens.driver}`)
         .send({
           paymentIntentId
         });

       // Get the slot owner (host) to check for notification
       const bookingWithSlot = await prisma.booking.findUnique({
         where: { id: cashBooking.id },
         include: { slot: true }
       });

       if (bookingWithSlot.slot?.ownerId) {
         const notification = await prisma.notification.findFirst({
           where: {
             userId: bookingWithSlot.slot.ownerId,
             type: 'booking_confirmed'
           }
         });
         expect(notification).toBeTruthy();
         expect(notification.title).toContain('Cash');
       }
     });
  });

  describe('POST /api/v1/marketplace/bookings/:id/confirm', () => {
    it('should confirm booking directly without payment', async () => {
      // Create another pending booking
      const pendingBooking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000),
          endTime: new Date(Date.now() + 3 * 60 * 60 * 1000),
          rentalMode: 'fixed',
          status: 'pending',
          price: 100,
          platformFee: 5,
          hostEarnings: 95
        }
      });

      const response = await request(app)
        .post(`/api/v1/marketplace/bookings/${pendingBooking.id}/confirm`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toContain('confirmed');
      expect(response.body.booking.status).toBe('confirmed');

      // Verify slot status updated
      const slot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id }
      });
      expect(slot.status).toBe('reserved');
    });

    it('should not confirm already confirmed booking', async () => {
      await prisma.booking.update({
        where: { id: cashBooking.id },
        data: { status: 'confirmed' }
      });

      const response = await request(app)
        .post(`/api/v1/marketplace/bookings/${cashBooking.id}/confirm`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('pending');
    });

    it('should require authentication', async () => {
      const response = await request(app)
        .post(`/api/v1/marketplace/bookings/${cashBooking.id}/confirm`);

      expect(response.status).toBe(401);
    });

    it('should verify ownership', async () => {
      const response = await request(app)
        .post(`/api/v1/marketplace/bookings/${cashBooking.id}/confirm`)
        .set('Authorization', `Bearer ${authTokens.host}`);

      expect(response.status).toBe(403);
    });
  });
});
