const prisma = require('../config/prisma');
const logger = require('../config/logger');
const { MAX_RENTAL_HOURS, MAX_RENTAL_MINUTES, walkInAmount } = require('./walkInBilling');
const { lockBookingResources } = require('./bookingGuards');
const { readCapturedPayment, captureAmounts, checkoutQuote } = require('./capturedPayment');

/**
 * Auto-checkout service
 * Automatically checks out parking sessions that exceed maximum duration
 */

const MAX_DURATION_MS = MAX_RENTAL_HOURS * 60 * 60 * 1000;

/**
 * Main function to find and checkout expired sessions
 * @returns {Promise<Object>} Result with processed count
 */
async function autoCheckoutExpiredSessions() {
  try {
    logger.info('[Auto-Checkout] Running expired sessions check...');
    
    const now = new Date();
    const cutoffTime = new Date(now.getTime() - MAX_DURATION_MS);
    
    // Find active sessions that started more than 12 hours ago
    const expiredSessions = await prisma.parkingSession.findMany({
      where: {
        status: 'active',
        overdueAt: null,
        checkInTime: {
          lte: cutoffTime,
        },
      },
      include: {
        slot: true,
        booking: true,
        user: true,
      },
    });
    
    logger.info(`[Auto-Checkout] Found ${expiredSessions.length} expired sessions`);
    
    const results = {
      processed: 0,
      failed: 0,
      totalRevenue: 0,
    };
    
    for (const session of expiredSessions) {
      try {
        const amount = await performAutoCheckout(session, now);
        if (amount === null) continue;
        results.processed++;
        results.totalRevenue += amount;
      } catch (error) {
        logger.error(`[Auto-Checkout] Failed to checkout session ${session.id}:`, error);
        results.failed++;
      }
    }
    
    logger.info(`[Auto-Checkout] Completed: ${results.processed} processed, ${results.failed} failed, ₱${results.totalRevenue.toFixed(2)} revenue`);
    return results;
  } catch (error) {
    logger.error('[Auto-Checkout] Error:', error);
    throw error;
  }
}

async function flagOverdueWalkInSessions(now = new Date()) {
  const cutoffTime = new Date(now.getTime() - MAX_DURATION_MS);
  const sessions = await prisma.parkingSession.findMany({
    where: {
      sessionType: 'walkin_qr', status: 'active', overdueAt: null,
      checkInTime: { lte: cutoffTime },
    },
    include: { slot: true, booking: true, user: true },
  });
  const results = { processed: 0, failed: 0, totalRevenue: 0 };
  for (const session of sessions) {
    try {
      const amount = await performAutoCheckout(session, now);
      if (amount === null) continue;
      results.processed += 1;
      results.totalRevenue += amount;
    } catch (error) {
      logger.error(`[Walk-In Overdue] Failed to flag session ${session.id}:`, error);
      results.failed += 1;
    }
  }
  return results;
}

/**
 * Perform auto-checkout for a single session
 * @param {Object} session - The parking session to checkout
 * @param {Date} checkOutTime - The checkout timestamp
 * @returns {Promise<number|null>} Total amount due, or null if another request handled it
 */
async function performAutoCheckout(session, checkOutTime) {
  logger.info(`[Auto-Checkout] Processing session ${session.id} for user ${session.userId}`);

  // Walk-in drivers remain responsible for physically leaving the host space.
  // Stop billing at 12 hours, flag the rental overdue, and keep the space occupied.
  if (session.sessionType === 'walkin_qr') {
    const checkInTime = new Date(session.checkInTime);
    const capTime = new Date(checkInTime.getTime() + MAX_DURATION_MS);
    const durationMinutes = MAX_RENTAL_MINUTES;
    const totalAmount = walkInAmount(session.agreedHourlyRate || session.slot?.price || 0, checkInTime, capTime);
    const handled = await prisma.$transaction(async (tx) => {
      const flagged = await tx.parkingSession.updateMany({ where: { id: session.id, status: 'active', overdueAt: null }, data: {
        overdueAt: checkOutTime, durationMinutes, totalAmount,
      } });
      if (flagged.count !== 1) return false;
      await tx.notification.create({ data: {
        userId: session.userId, title: 'Walk-in rental overdue',
        body: 'Your rental reached its 12-hour limit. Billing has stopped; please check out or contact the host to confirm the space is clear.',
        type: 'walkin_overdue', data: JSON.stringify({ sessionId: session.id, capTime, totalAmount }),
      } });
      if (session.slot?.ownerId) await tx.notification.create({ data: {
        userId: session.slot.ownerId, title: 'Walk-in rental is overdue',
        body: `The rental at ${session.slot.address} reached its 12-hour limit and remains marked occupied until cleared.`,
        type: 'walkin_overdue', data: JSON.stringify({ sessionId: session.id, slotId: session.slotId }),
      } });
      return true;
    });
    if (!handled) return null;
    logger.info(`[Auto-Checkout] Marked walk-in session ${session.id} overdue; space remains occupied`);
    return totalAmount;
  }
  
  const checkInTime = new Date(session.checkInTime);
  const durationMinutes = Math.ceil((checkOutTime - checkInTime) / (1000 * 60));
  const hours = Math.ceil(durationMinutes / 60);
  
  // Calculate total with overstay penalty (1.5x after max duration)
  const regularHours = Math.min(hours, 12);
  const overstayHours = Math.max(0, hours - 12);
  const regularRate = session.slot?.price || 0;
  const overstayRate = regularRate * 1.5;
  const totalAmount = (regularHours * regularRate) + (overstayHours * overstayRate);
  
  // Perform all updates in a transaction
  const completedAmount = await prisma.$transaction(async (tx) => {
    if (session.slotId) await lockBookingResources(tx, session.slotId);
    const active = await tx.parkingSession.findFirst({ where: { id: session.id, status: 'active' }, select: { id: true } });
    if (!active) return null;

    // Attach a reservation payment that already exists instead of creating a second charge record.
    const authId = session.booking?.rentalMode === 'open' && session.booking.authId;
    const existingPayment = session.bookingId ? await tx.payment.findFirst({
      where: { bookingId: session.bookingId, purpose: 'booking', ...(authId ? { transactionId: authId } : {}) },
      orderBy: { createdAt: 'desc' },
    }) : null;
    if (authId && !existingPayment) throw new Error('Checkout authorization is missing its payment record');
    const quote = existingPayment && checkoutQuote(existingPayment);
    const paymentUpdate = { sessionId: session.id };
    let completedAt = quote?.requestedAt ?? checkOutTime;
    let finalAmount = quote?.parkingDue ?? totalAmount;
    if (authId) {
      const verification = await require('./paymongo').getPaymentIntent(authId);
      if (!verification.success || verification.paymentIntent?.id !== authId) {
        throw new Error('Unable to verify outstanding checkout authorization');
      }
      const captured = readCapturedPayment(verification.paymentIntent, authId, session.booking.authAmount);
      if (captured) {
        if (quote && captured.amount !== quote.captureAmount) throw new Error('Captured checkout amount differs from the persisted quote');
        if (!quote) {
          // A checkout from before quote tracking can be reconstructed from the provider's settlement time.
          if (!captured.paidAt || !(captured.paidAt >= checkInTime && captured.paidAt <= checkOutTime)) {
            throw new Error('A captured legacy checkout has no valid settlement time');
          }
          completedAt = captured.paidAt;
          const billedHours = Math.max(1, Math.ceil((completedAt - checkInTime) / 3600000));
          finalAmount = Number((regularRate * billedHours).toFixed(2));
        }
        Object.assign(paymentUpdate, captureAmounts(captured.amount, finalAmount), {
          providerPaymentId: captured.providerPaymentId, status: 'completed',
        });
      } else if (quote || existingPayment.status === 'completed' || verification.paymentIntent.attributes?.status === 'succeeded') {
        throw new Error('Captured checkout payment requires reconciliation');
      } else {
        logger.warn('Auto-checkout has an unsettled payment authorization', { sessionId: session.id, paymentId: existingPayment.id });
      }
    }

    const recovered = paymentUpdate.status === 'completed';
    const finalDuration = recovered ? Math.max(1, Math.ceil((completedAt - checkInTime) / 60000)) : durationMinutes;
    const claimed = await tx.parkingSession.updateMany({
      where: { id: session.id, status: 'active' },
      data: { checkOutTime: completedAt, durationMinutes: finalDuration, totalAmount: finalAmount, status: 'completed' },
    });
    if (!claimed.count) return null;

    if (session.slotId) {
      await tx.parkingSlot.updateMany({
        where: { id: session.slotId, status: 'occupied', parkingSessions: { none: { status: 'active' } } },
        data: { status: 'available' },
      });
    }
    if (session.bookingId) {
      const platformFee = Number((finalAmount * 0.05).toFixed(2));
      await tx.booking.update({
        where: { id: session.bookingId },
        data: {
          status: 'completed', endTime: completedAt,
          ...(recovered ? {
            price: finalAmount, platformFee, hostEarnings: Number((finalAmount - platformFee).toFixed(2)),
          } : {}),
        },
      });
    }
    if (existingPayment) {
      await tx.payment.update({ where: { id: existingPayment.id }, data: paymentUpdate });
    } else {
      await tx.payment.create({
        data: {
          userId: session.userId,
          bookingId: session.bookingId,
          sessionId: session.id,
          amount: finalAmount,
          paymentMethod: 'auto_charge',
          status: 'pending',
          transactionId: `auto_checkout_${session.id}`,
        },
      });
    }

    const feeData = recovered ? {} : { overstayHours, regularHours, regularRate, overstayRate };
    const durationHours = Math.ceil(finalDuration / 60);
    const penalty = !recovered && overstayHours > 0 ? ` (includes ${overstayHours}hr overstay penalty)` : '';
    await tx.notification.create({
      data: {
        userId: session.userId,
        title: 'Auto Checkout - Session Expired',
        body: `Your parking session was automatically checked out after ${durationHours} hours. Total: ₱${finalAmount.toFixed(2)}${penalty}`,
        type: 'auto_checkout',
        data: JSON.stringify({ sessionId: session.id, duration: finalDuration, totalAmount: finalAmount, ...feeData }),
      },
    });
    return finalAmount;
  }, { timeout: 15000 });
  if (completedAmount !== null) logger.info(`[Auto-Checkout] Completed session ${session.id}: ₱${completedAmount.toFixed(2)}`);
  return completedAmount;
}

module.exports = {
  autoCheckoutExpiredSessions,
  performAutoCheckout,
  flagOverdueWalkInSessions,
};
