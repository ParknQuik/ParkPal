const mockPrisma = {};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const { flagOverdueWalkInSessions } = require('../services/autoCheckout');

describe('walk-in overdue scheduler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const now = new Date('2026-11-20T12:00:00.000Z');
    const session = {
      id: 17, userId: 4, slotId: 3, bookingId: 12, sessionType: 'walkin_qr',
      status: 'active', checkInTime: new Date(now.getTime() - 13 * 60 * 60 * 1000),
      agreedHourlyRate: 40,
      slot: { id: 3, ownerId: 2, address: 'Test street', price: 50 },
    };
    const tx = {
      parkingSession: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      notification: { create: jest.fn().mockResolvedValue({}) },
      parkingSlot: { update: jest.fn() },
      booking: { update: jest.fn() },
      payment: { create: jest.fn() },
    };
    mockPrisma.parkingSession = { findMany: jest.fn().mockResolvedValue([session]) };
    mockPrisma.$transaction = jest.fn(callback => callback(tx));
    mockPrisma.__tx = tx;
  });

  test('marks sessions overdue at the 12-hour cutoff and keeps the space occupied', async () => {
    const now = new Date('2026-11-20T12:00:00.000Z');
    const result = await flagOverdueWalkInSessions(now);
    expect(result).toEqual({ processed: 1, failed: 0, totalRevenue: 480 });
    expect(mockPrisma.parkingSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        sessionType: 'walkin_qr', status: 'active', overdueAt: null,
        checkInTime: { lte: new Date('2026-11-20T00:00:00.000Z') },
      }),
    }));
    expect(mockPrisma.__tx.parkingSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 17, status: 'active', overdueAt: null },
      data: expect.objectContaining({ overdueAt: now, durationMinutes: 720, totalAmount: 480 }),
    }));
    expect(mockPrisma.__tx.parkingSlot.update).not.toHaveBeenCalled();
    expect(mockPrisma.__tx.booking.update).not.toHaveBeenCalled();
    expect(mockPrisma.__tx.payment.create).not.toHaveBeenCalled();
  });
});
