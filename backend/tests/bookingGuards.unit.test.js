const { bookingConflict, pauseBlocker, extensionError, lockBookingResources } = require('../services/bookingGuards');

describe('booking safeguards', () => {
  test('uses half-open intervals for slot and vehicle conflicts', async () => {
    const tx = { booking: { findFirst: jest.fn().mockResolvedValue(null) } };
    const start = new Date('2030-01-01T11:00:00Z');
    const end = new Date('2030-01-01T12:00:00Z');
    await bookingConflict(tx, 'vehicleId', 8, start, end, 4);
    expect(tx.booking.findFirst).toHaveBeenCalledWith({ where: {
      vehicleId: 8, id: { not: 4 }, status: { in: ['pending', 'confirmed', 'active'] },
      startTime: { lt: end }, OR: [{ endTime: null }, { endTime: { gt: start } }]
    } });
  });

  test('locks slot before vehicle and checks only confirmed future or active rentals for Pause', async () => {
    const calls = [];
    const tx = { $executeRaw: jest.fn(async (_strings, value) => calls.push(value)), booking: { findFirst: jest.fn().mockResolvedValue(null) } };
    await lockBookingResources(tx, 2, 7);
    expect(calls).toEqual([2, 7]);
    const now = new Date('2030-01-01T10:00:00Z');
    await pauseBlocker(tx, 2, now);
    expect(tx.booking.findFirst.mock.calls[0][0].where).toMatchObject({ slotId: 2, OR: [
      { status: 'confirmed', OR: [{ endTime: null }, { endTime: { gt: now } }] },
      { status: 'active' }
    ] });
  });

  test('extends confirmed and active fixed rentals only before the end', () => {
    const now = new Date('2030-01-01T10:00:00Z');
    const booking = { rentalMode: 'fixed', status: 'confirmed', endTime: new Date('2030-01-01T11:00:00Z') };
    expect(extensionError(booking, now)).toBeNull();
    expect(extensionError({ ...booking, status: 'active' }, now)).toBeNull();
    expect(extensionError({ ...booking, status: 'pending' }, now)).toMatch(/confirmed or active/);
    expect(extensionError({ ...booking, endTime: now }, now)).toMatch(/ended/);
    expect(extensionError({ ...booking, rentalMode: 'open' }, now)).toMatch(/fixed/);
  });
});
