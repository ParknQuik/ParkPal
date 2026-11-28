const { PrismaClient } = require('@prisma/client');
const { autoCheckoutExpiredSessions, performAutoCheckout } = require('../services/autoCheckout');
const paymongo = require('../services/paymongo');

jest.mock('../services/paymongo', () => ({ getPaymentIntent: jest.fn() }));

const prisma = new PrismaClient();

describe('Auto-Checkout Service', () => {
  let testUser;
  let testSlot;
  let testSession;

  beforeAll(async () => {
    // Create test user
    testUser = await prisma.user.create({
      data: {
        email: `autocheckout-${Date.now()}@test.com`,
        password: 'hashedPassword123',
        name: 'Test User',
        phone: '+1234567890',
        role: 'user',
      },
    });

    // Create test parking slot
    testSlot = await prisma.parkingSlot.create({
      data: {
        lat: 14.5995,
        lon: 120.9842,
        address: '123 Test Street, Manila',
        slotType: 'commercial_manual',
        status: 'occupied',
        price: 50, // ₱50 per hour
        qrCode: `QR-AUTO-${Date.now()}`,
      },
    });
  });

  afterAll(async () => {
    // Clean up test data
    if (testSession) {
      await prisma.payment.deleteMany({ where: { sessionId: testSession.id } });
      await prisma.notification.deleteMany({ where: { userId: testUser.id } });
      await prisma.parkingSession.deleteMany({ where: { id: testSession.id } });
    }
    if (testSlot) {
      await prisma.parkingSlot.deleteMany({ where: { id: testSlot.id } });
    }
    if (testUser) {
      await prisma.user.deleteMany({ where: { id: testUser.id } });
    }
    await prisma.$disconnect();
  });

  describe('performAutoCheckout', () => {
    it('verifies a webhook-completed authorization and settles from the original quote', async () => {
      const now = new Date();
      const checkInTime = new Date(now.getTime() - 14 * 3600000);
      const requestedAt = new Date(checkInTime.getTime() + 3600000);
      const authId = 'pi_test_worker_capture';
      const booking = await prisma.booking.create({ data: {
        slotId: testSlot.id, userId: testUser.id, startTime: checkInTime,
        rentalMode: 'open', status: 'active', price: 200, hostEarnings: 190, authAmount: 200, authId,
      } });
      const session = await prisma.parkingSession.create({ data: {
        userId: testUser.id, slotId: testSlot.id, bookingId: booking.id,
        sessionType: 'roadside_qr', status: 'active', checkInTime,
      }, include: { booking: true, slot: true } });
      const payment = await prisma.payment.create({ data: {
        userId: testUser.id, bookingId: booking.id, transactionId: authId, paymentMethod: 'card',
        amount: 200, status: 'completed', checkoutCaptureRequestedAt: requestedAt,
        checkoutCaptureAmount: 52.5, checkoutParkingDue: 50,
      } });
      try {
        paymongo.getPaymentIntent.mockResolvedValueOnce({ success: true, paymentIntent: { id: authId, attributes: { status: 'awaiting_capture' } } });
        await expect(performAutoCheckout(session, now)).rejects.toThrow('requires reconciliation');
        expect((await prisma.parkingSession.findUnique({ where: { id: session.id } })).status).toBe('active');

        paymongo.getPaymentIntent.mockResolvedValueOnce({ success: true, paymentIntent: { id: authId, attributes: {
          status: 'succeeded', payments: [{ id: 'pay_worker_capture', attributes: {
            status: 'paid', currency: 'PHP', amount: 5250, payment_intent_id: authId,
          } }],
        } } });
        await expect(performAutoCheckout(session, now)).resolves.toBe(50);
        expect(await prisma.payment.findUnique({ where: { id: payment.id } })).toMatchObject({
          sessionId: session.id, amount: 52.5, status: 'completed', capturedParkingAmount: 50, platformFeeAmount: 2.5,
        });
        expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
        expect(await prisma.parkingSession.findUnique({ where: { id: session.id } })).toMatchObject({ checkOutTime: requestedAt, durationMinutes: 60 });
        expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({ price: 50, platformFee: 2.5, hostEarnings: 47.5 });
      } finally {
        await prisma.payment.delete({ where: { id: payment.id } });
        await prisma.parkingSession.delete({ where: { id: session.id } });
        await prisma.booking.delete({ where: { id: booking.id } });
      }
    });

    it('should checkout a session and calculate correct amount without overstay', async () => {
      // Create a session from 10 hours ago
      const checkOutTime = new Date();
      const checkInTime = new Date(checkOutTime.getTime() - 10 * 60 * 60 * 1000);
      testSession = await prisma.parkingSession.create({
        data: {
          userId: testUser.id,
          slotId: testSlot.id,
          sessionType: 'commercial_manual',
          checkInTime,
          status: 'active',
        },
        include: {
          slot: true,
          user: true,
        },
      });

      const results = await Promise.all([
        performAutoCheckout(testSession, checkOutTime),
        performAutoCheckout(testSession, checkOutTime),
      ]);

      // Should be 10 hours * ₱50 = ₱500
      expect(results).toEqual(expect.arrayContaining([500, null]));

      // Verify session was updated
      const updatedSession = await prisma.parkingSession.findUnique({
        where: { id: testSession.id },
      });
      expect(updatedSession.status).toBe('completed');
      expect(updatedSession.checkOutTime).toBeDefined();
      expect(updatedSession.totalAmount).toBe(500);

      // Verify slot status was updated
      const updatedSlot = await prisma.parkingSlot.findUnique({
        where: { id: testSlot.id },
      });
      expect(updatedSlot.status).toBe('available');

      // Verify payment was created
      const payment = await prisma.payment.findFirst({
        where: { sessionId: testSession.id },
      });
      expect(payment).toBeDefined();
      expect(payment.amount).toBe(500);
      expect(payment.paymentMethod).toBe('auto_charge');
      expect(payment.status).toBe('pending');
      expect(await prisma.payment.count({ where: { sessionId: testSession.id } })).toBe(1);

      // Verify notification was created
      const notification = await prisma.notification.findFirst({
        where: {
          userId: testUser.id,
          type: 'auto_checkout',
        },
      });
      expect(notification).toBeDefined();
      expect(notification.title).toContain('Auto Checkout');
    });

    it('should calculate correct amount with overstay penalty', async () => {
      // Clean up previous test session
      await prisma.payment.deleteMany({ where: { sessionId: testSession.id } });
      await prisma.notification.deleteMany({ where: { userId: testUser.id } });
      await prisma.parkingSession.delete({ where: { id: testSession.id } });

      // Create a session from 15 hours ago (3 hours overstay)
      const checkOutTime = new Date();
      const checkInTime = new Date(checkOutTime.getTime() - 15 * 60 * 60 * 1000);
      testSession = await prisma.parkingSession.create({
        data: {
          userId: testUser.id,
          slotId: testSlot.id,
          sessionType: 'commercial_manual',
          checkInTime,
          status: 'active',
        },
        include: {
          slot: true,
          user: true,
        },
      });

      const amount = await performAutoCheckout(testSession, checkOutTime);

      // 12 hours * ₱50 + 3 hours * ₱75 (1.5x) = ₱600 + ₱225 = ₱825
      expect(amount).toBe(825);

      const updatedSession = await prisma.parkingSession.findUnique({
        where: { id: testSession.id },
      });
      expect(updatedSession.totalAmount).toBe(825);

      const notification = await prisma.notification.findFirst({
        where: {
          userId: testUser.id,
          type: 'auto_checkout',
        },
      });
      expect(notification.body).toContain('overstay penalty');
    });
  });

  describe('autoCheckoutExpiredSessions', () => {
    it('should find and checkout expired sessions', async () => {
      // Clean up previous test session
      await prisma.payment.deleteMany({ where: { sessionId: testSession.id } });
      await prisma.notification.deleteMany({ where: { userId: testUser.id } });
      await prisma.parkingSession.delete({ where: { id: testSession.id } });

      // Create a session from 13 hours ago (expired)
      const checkInTime = new Date(Date.now() - 13 * 60 * 60 * 1000);
      testSession = await prisma.parkingSession.create({
        data: {
          userId: testUser.id,
          slotId: testSlot.id,
          sessionType: 'commercial_manual',
          checkInTime,
          status: 'active',
        },
      });

      const result = await autoCheckoutExpiredSessions();

      expect(result.processed).toBeGreaterThanOrEqual(1);
      expect(result.totalRevenue).toBeGreaterThan(0);

      const updatedSession = await prisma.parkingSession.findUnique({
        where: { id: testSession.id },
      });
      expect(updatedSession.status).toBe('completed');
    });

    it('should not checkout sessions under 12 hours', async () => {
      // Clean up previous test session
      await prisma.payment.deleteMany({ where: { sessionId: testSession.id } });
      await prisma.notification.deleteMany({ where: { userId: testUser.id } });
      await prisma.parkingSession.delete({ where: { id: testSession.id } });

      // Create a session from 5 hours ago (not expired)
      const checkInTime = new Date(Date.now() - 5 * 60 * 60 * 1000);
      testSession = await prisma.parkingSession.create({
        data: {
          userId: testUser.id,
          slotId: testSlot.id,
          sessionType: 'commercial_manual',
          checkInTime,
          status: 'active',
        },
      });

      await autoCheckoutExpiredSessions();

      const updatedSession = await prisma.parkingSession.findUnique({
        where: { id: testSession.id },
      });
      // Should still be active
      expect(updatedSession.status).toBe('active');
    });
  });
});
