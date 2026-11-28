const prisma = require('../config/prisma');
const logger = require('../config/logger');
const { applyStrike } = require('./penaltyService');
const { lockBookingResources } = require('./bookingGuards');

const expirableStatus = { in: ['confirmed', 'pending'] };

async function expireBookings(where, describeExpiry) {
  const bookings = await prisma.booking.findMany({ where, include: { slot: true } });
  let processed = 0;
  let failed = 0;
  for (const booking of bookings) {
    try {
      const expired = await prisma.$transaction(async (tx) => {
        await lockBookingResources(tx, booking.slotId, booking.vehicleId);
        const expiry = describeExpiry(booking);
        const updated = await tx.booking.updateMany({
          where: { id: booking.id, ...where },
          data: { status: 'expired', cancellationReason: expiry.reason },
        });
        if (!updated.count) return false;

        // Keep newer bookings and occupied spaces intact.
        await tx.parkingSlot.updateMany({
          where: {
            id: booking.slotId,
            status: 'reserved',
            bookings: { none: { status: { in: ['pending', 'confirmed', 'active'] } } },
            parkingSessions: { none: { status: 'active' } },
          },
          data: { status: 'available' },
        });
        await tx.notification.create({
          data: {
            userId: booking.userId,
            title: expiry.driverTitle,
            body: expiry.driverMessage,
            type: 'booking_expired',
            data: JSON.stringify({ bookingId: booking.id, slotId: booking.slotId, ...expiry.driverData }),
          },
        });
        await applyStrike(booking.userId, 'no_show', booking.id, booking.slot.address, tx);
        if (booking.slot.ownerId) {
          await tx.notification.create({
            data: {
              userId: booking.slot.ownerId,
              title: expiry.hostTitle,
              body: `Guest did not arrive for booking at ${booking.slot.address}.`,
              type: 'booking_no_show',
              data: JSON.stringify({ bookingId: booking.id, slotId: booking.slotId, ...expiry.hostData }),
            },
          });
        }
        return true;
      });
      if (expired) processed += 1;
    } catch (error) {
      failed += 1;
      logger.error('Booking expiry failed', { bookingId: booking.id, error: error.message });
    }
  }
  if (failed) throw new Error(`Booking expiry failed for ${failed} bookings`);
  return { processed };
}

function checkExpiredBookings() {
  return expireBookings({
    status: expirableStatus,
    endTime: { lt: new Date() },
  }, (booking) => ({
    reason: 'Booking expired - user did not check in before end time',
    driverTitle: 'Booking Expired',
    driverMessage: `Your booking at ${booking.slot.address} has expired. You did not check in before the end time. No refund will be provided.`,
    driverData: { endTime: booking.endTime },
    hostTitle: 'No-Show Report',
  }));
}

function checkMissedOpenTimeBookings(thresholdMinutes = 30) {
  const threshold = new Date(Date.now() - thresholdMinutes * 60000);
  return expireBookings({
    status: expirableStatus,
    rentalMode: 'open',
    startTime: { lt: threshold },
    sessions: { none: {} },
  }, (booking) => ({
    reason: `User did not check in within ${thresholdMinutes} minutes of start time`,
    driverTitle: 'Booking Expired - No Check-In',
    driverMessage: `Your open-time booking at ${booking.slot.address} expired. You did not check in within ${thresholdMinutes} minutes of the start time.`,
    driverData: { startTime: booking.startTime, thresholdMinutes },
    hostTitle: 'No-Show: Open-Time Booking',
    hostData: { rentalMode: 'open' },
  }));
}

function matchesBookingReminder(notification, bookingId, endTime) {
  try {
    const data = typeof notification.data === 'string' ? JSON.parse(notification.data) : notification.data;
    return data?.bookingId === bookingId && (!data.endTime || data.endTime === endTime.toISOString());
  } catch {
    return false;
  }
}

async function sendExpiryReminders(now = new Date()) {
  const where = {
    status: expirableStatus,
    endTime: { gt: now, lte: new Date(now.getTime() + 30 * 60000) },
  };
  const bookings = await prisma.booking.findMany({ where, select: { id: true } });
  let remindersSent = 0;
  for (const { id } of bookings) {
    const sent = await prisma.$transaction(async (tx) => {
      // Lock the booking so multiple deliveries cannot create the same reminder.
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
      const booking = await tx.booking.findFirst({ where: { id, ...where }, include: { slot: true } });
      if (!booking) return false;
      const recentReminders = await tx.notification.findMany({
        where: {
          userId: booking.userId,
          type: 'booking_expiry_reminder',
          createdAt: { gte: new Date(now.getTime() - 60 * 60000) },
        },
        select: { data: true },
      });
      if (recentReminders.some(item => matchesBookingReminder(item, id, booking.endTime))) return false;

      const minutesLeft = Math.round((booking.endTime - now) / 60000);
      await tx.notification.create({
        data: {
          userId: booking.userId,
          title: 'Booking Expiring Soon',
          body: `Your booking at ${booking.slot.address} will expire in ${minutesLeft} minutes. Please check in now or your slot will be released.`,
          type: 'booking_expiry_reminder',
          data: JSON.stringify({ bookingId: id, endTime: booking.endTime, minutesLeft }),
        },
      });
      return true;
    });
    if (sent) remindersSent += 1;
  }
  return { remindersSent };
}

module.exports = { checkExpiredBookings, checkMissedOpenTimeBookings, sendExpiryReminders };
