const LIVE_STATUSES = ['pending', 'confirmed', 'active'];

// All writers acquire slot, then vehicle locks. PostgreSQL transaction advisory
// locks serialize checks even when no booking row exists yet.
async function lockBookingResources(tx, slotId, vehicleId) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(4101, ${slotId}::integer)`;
  if (vehicleId) await tx.$executeRaw`SELECT pg_advisory_xact_lock(4102, ${vehicleId}::integer)`;
}

function overlapWhere(start, end) {
  return {
    startTime: end ? { lt: end } : undefined,
    OR: [{ endTime: null }, { endTime: { gt: start } }],
  };
}

async function bookingConflict(tx, field, id, start, end, excludedId) {
  return tx.booking.findFirst({
    where: {
      [field]: id,
      ...(excludedId ? { id: { not: excludedId } } : {}),
      status: { in: LIVE_STATUSES },
      ...overlapWhere(start, end),
    },
  });
}

async function pauseBlocker(tx, slotId, now = new Date()) {
  return tx.booking.findFirst({
    where: {
      slotId,
      OR: [
        { status: 'confirmed', OR: [{ endTime: null }, { endTime: { gt: now } }] },
        { status: 'active' },
      ],
    },
    select: { id: true, status: true },
  });
}

function extensionError(booking, now = new Date()) {
  if (booking.rentalMode !== 'fixed') return 'Only fixed duration bookings can be extended';
  if (!['confirmed', 'active'].includes(booking.status)) return 'Only confirmed or active bookings can be extended';
  if (!booking.endTime || new Date(booking.endTime) <= now) return 'Booking has already ended';
  return null;
}

module.exports = { lockBookingResources, bookingConflict, pauseBlocker, extensionError };
