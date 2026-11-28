const prisma = require('../config/prisma');
const { broadcast } = require('../services/websocket');
const paymongoService = require('../services/paymongo');
const crypto = require('crypto');
const logger = require('../config/logger');
const { extensionError, bookingConflict } = require('../services/bookingGuards');

function generateSecureToken() {
  return crypto.randomBytes(32).toString('hex');
}

const ACTIVE_PAYMENT_STATES = ['pending', 'processing', 'authorized'];
const OPEN_BOOKING_GRACE_MS = 30 * 60 * 1000;
function providerPaymentStatus(status) {
  if (status === 'succeeded') return 'completed';
  if (status === 'awaiting_capture') return 'authorized';
  if (status === 'processing' || status === 'awaiting_next_action' || status === 'awaiting_payment_method') return 'processing';
  if (status === 'canceled' || status === 'cancelled') return 'cancelled';
  if (status === 'requires_payment_method') return 'failed';
  return 'pending';
}

function confirmPendingBooking(tx, bookingId) {
  const now = new Date();
  return tx.booking.updateMany({
    where: {
      id: bookingId,
      status: 'pending',
      OR: [
        { rentalMode: 'open', startTime: { gt: new Date(now.getTime() - OPEN_BOOKING_GRACE_MS) } },
        { rentalMode: { not: 'open' }, endTime: { gt: now } },
      ],
    },
    data: { status: 'confirmed' },
  });
}

function matchesProviderPayment(payment, attrs) {
  const metadata = attrs.metadata || {};
  return Number(attrs.amount) === Math.round(payment.amount * 100)
    && String(attrs.currency).toUpperCase() === payment.currency
    && payment.currency === 'PHP'
    && (!metadata.bookingId || Number(metadata.bookingId) === payment.bookingId)
    && (!metadata.sessionId || Number(metadata.sessionId) === payment.sessionId)
    && (!metadata.userId || Number(metadata.userId) === payment.userId)
    && (!metadata.purpose || metadata.purpose === payment.purpose)
    && (payment.purpose !== 'extension' || Number(metadata.extensionHours) === payment.extensionHours);
}

async function recordProviderPayment(payment, status, providerPaymentId) {
  return prisma.$transaction(async (tx) => {
    const blockedStatuses = status === 'completed' ? ['completed']
      : status === 'authorized' ? ['completed', 'cancelled', 'authorized']
      : ['completed', 'cancelled', 'authorized', status];
    const changed = await tx.payment.updateMany({
      where: { id: payment.id, transactionId: payment.transactionId, status: { notIn: blockedStatuses } },
      data: { status, ...(providerPaymentId && { providerPaymentId }) },
    });
    if (changed.count && payment.purpose === 'booking' && payment.bookingId && ['completed', 'authorized'].includes(status)) {
      const confirmed = await confirmPendingBooking(tx, payment.bookingId);
      if (!confirmed.count) {
        const booking = await tx.booking.findUnique({ where: { id: payment.bookingId }, select: { status: true } });
        if (['pending', 'expired', 'cancelled'].includes(booking?.status) && status === 'completed') {
          await tx.payment.updateMany({
            where: { id: payment.id, refundStatus: null },
            data: { refundStatus: 'manual_review', refundError: 'Payment received after booking was no longer payable' },
          });
        }
      }
    }
    const saved = await tx.payment.findUnique({ where: { id: payment.id }, include: { booking: { select: { status: true } } } });
    return { payment: saved, changed: changed.count === 1 };
  });
}

/**
 * Create a payment intent for a booking
 * Step 1: Driver selects payment method (GCash/Card)
 * Step 2: Backend creates PaymentIntent
 * Step 3: Frontend displays payment UI
 */
exports.createPaymentIntent = async (req, res, next) => {
  try {
    const { bookingId, sessionId, paymentMethod } = req.body;
    const userId = req.user.id;

    if (sessionId) {
      if (paymentMethod === 'cash') return res.status(400).json({ error: 'Cash is recorded during QR checkout' });
      const session = await prisma.parkingSession.findUnique({ where: { id: Number(sessionId) }, include: { slot: true } });
      if (!session || session.userId !== userId) return res.status(403).json({ error: 'Unauthorized - rental session not found or not yours' });
      if (session.status !== 'completed' || session.totalAmount == null) return res.status(409).json({ error: 'Check out before paying for this rental' });
      const settledPayment = await prisma.payment.findFirst({
        where: { sessionId: session.id, userId, purpose: 'walkin_checkout', status: 'completed' },
      });
      if (settledPayment) return res.status(409).json({ error: 'This rental has already been paid' });
      const duePayment = await prisma.payment.findFirst({
        where: { sessionId: session.id, userId, purpose: 'walkin_checkout', status: { not: 'completed' } },
        orderBy: { createdAt: 'desc' },
      });
      if (!duePayment) return res.status(404).json({ error: 'No unpaid rental amount found' });
      if (duePayment.transactionId && ACTIVE_PAYMENT_STATES.includes(duePayment.status)) {
        if (duePayment.paymentMethod !== paymentMethod) {
          return res.status(409).json({ error: 'Another payment method already has an active payment for this rental' });
        }
        const existingIntent = await paymongoService.getPaymentIntent(duePayment.transactionId);
        if (!existingIntent.success) {
          return res.status(503).json({ error: 'The existing payment is temporarily unavailable. Try again shortly.' });
        }
        const attrs = existingIntent.paymentIntent.attributes;
        const currentStatus = providerPaymentStatus(attrs.status);
        if (!matchesProviderPayment(duePayment, attrs)) return res.status(409).json({ error: 'Provider payment does not match this payment' });
        const { payment: saved } = await recordProviderPayment(duePayment, currentStatus);
        if (ACTIVE_PAYMENT_STATES.includes(saved.status) || saved.status === 'completed') {
          return res.status(200).json({ paymentId: duePayment.id, paymentIntentId: duePayment.transactionId, clientKey: attrs.client_key, publicKey: paymongoService.publicKey, amount: duePayment.amount, status: attrs.status });
        }
      }
      const created = await paymongoService.createPaymentIntent({
        amount: duePayment.amount,
        description: `Walk-in parking rental #${session.id} at ${session.slot?.address || 'host space'}`,
        captureType: 'automatic',
        metadata: { sessionId: String(session.id), userId: String(userId), slotId: String(session.slotId), purpose: 'walkin_checkout', paymentMethod },
      });
      if (!created.success) return res.status(502).json({ error: 'Failed to create payment intent', details: created.error?.message });
      const payment = duePayment.paymentMethod === 'pending' && !duePayment.transactionId
        ? await prisma.payment.update({ where: { id: duePayment.id }, data: { paymentMethod, transactionId: created.paymentIntent.id, status: 'pending' } })
        : await prisma.payment.create({ data: {
          userId, sessionId: session.id, bookingId: session.bookingId, amount: duePayment.amount,
          currency: duePayment.currency, paymentMethod, status: 'pending', purpose: 'walkin_checkout',
          capturedParkingAmount: duePayment.capturedParkingAmount, platformFeeAmount: duePayment.platformFeeAmount,
          transactionId: created.paymentIntent.id,
        } });
      return res.status(201).json({ paymentId: payment.id, paymentIntentId: payment.transactionId, clientKey: created.paymentIntent.attributes.client_key, publicKey: paymongoService.publicKey, amount: payment.amount, status: created.paymentIntent.attributes.status });
    }

    // Verify booking exists and belongs to user
    const booking = await prisma.booking.findUnique({
      where: { id: parseInt(bookingId) },
      include: { slot: true }
    });

    if (!booking || booking.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized - booking not found or not yours' });
    }

    if (['confirmed', 'active'].includes(booking.status)) {
      return res.status(400).json({ error: 'Booking already paid' });
    }
    if (['completed', 'cancelled', 'expired'].includes(booking.status)) {
      return res.status(409).json({ error: `Booking is ${booking.status} and cannot be paid` });
    }

    if (process.env.APP_ENV === 'development' && booking.rentalMode === 'open' && !['card', 'cash'].includes(paymentMethod)) {
      return res.status(400).json({ error: 'Open-time bookings require a card or cash at the location' });
    }
    const now = Date.now();
    const bookingExpired = booking.rentalMode === 'open'
      ? booking.startTime.getTime() + OPEN_BOOKING_GRACE_MS <= now
      : !booking.endTime || booking.endTime.getTime() <= now;
    if (bookingExpired) return res.status(409).json({ error: 'This booking has passed its payment window' });

    const existing = await prisma.payment.findFirst({
      where: { bookingId: booking.id, userId, purpose: 'booking', status: { in: ACTIVE_PAYMENT_STATES } },
      orderBy: { createdAt: 'desc' }
    });
    if (existing) {
      if (existing.paymentMethod !== paymentMethod) return res.status(409).json({ error: 'Another payment method already has an active payment for this booking' });
      if (paymentMethod === 'cash') return res.status(200).json({ paymentIntentId: existing.transactionId, message: 'Cash payment selected. Pay at location.', requiresPayment: false, amount: existing.amount, bookingId: booking.id, paymentId: existing.id });
      const currentIntent = await paymongoService.getPaymentIntent(existing.transactionId);
      if (!currentIntent.success) {
        return res.status(503).json({ error: 'The existing payment is temporarily unavailable. Try again shortly.' });
      }
      const attrs = currentIntent.paymentIntent.attributes;
      const currentStatus = providerPaymentStatus(attrs.status);
      if (currentStatus === 'completed' || currentStatus === 'authorized') {
        if (!matchesProviderPayment(existing, attrs)) return res.status(409).json({ error: 'Provider payment does not match this payment' });
        const { payment: recorded } = await recordProviderPayment(existing, currentStatus);
        if (recorded.refundStatus === 'manual_review') {
          return res.status(409).json({ error: 'Payment received after booking expiry or cancellation. Contact support for reconciliation.' });
        }
      }
      if (currentStatus === 'completed' || ACTIVE_PAYMENT_STATES.includes(currentStatus)) {
        return res.status(200).json({
          paymentId: existing.id, paymentIntentId: existing.transactionId,
          clientKey: attrs.client_key, publicKey: paymongoService.publicKey,
          amount: existing.amount, status: attrs.status, captureType: booking.rentalMode === 'open' ? 'manual' : 'automatic'
        });
      }
      const { payment: saved } = await recordProviderPayment(existing, currentStatus);
      if (['completed', 'authorized'].includes(saved.status)) {
        return res.status(409).json({ error: 'The existing payment has already been processed' });
      }
    }

    // Booking amounts are stored in PHP. Never accept a payable amount from the browser.
    const payableAmount = Number((booking.rentalMode === 'open' ? (booking.authAmount || booking.price + (booking.platformFee || 0)) : (booking.price + (booking.platformFee || 0))).toFixed(2));
    if (!Number.isFinite(payableAmount) || payableAmount < 1) {
      return res.status(400).json({ error: 'Booking amount is not payable' });
    }

    if (paymentMethod === 'cash') {
      const cashToken = generateSecureToken();
      
      const payment = await prisma.payment.create({
        data: {
          userId,
          bookingId: parseInt(bookingId),
          paymentMethod: 'cash',
          amount: payableAmount,
          status: 'pending',
          transactionId: `cash_${cashToken}`,
          purpose: 'booking'
        }
      });

      return res.json({
        paymentIntentId: `cash_${cashToken}`,
        message: 'Cash payment selected. Pay at location.',
        requiresPayment: false,
        amount: payableAmount,
        bookingId: parseInt(bookingId),
        paymentId: payment.id
      });
    }

    // Determine capture type based on rental mode
    const isOpenMode = booking.rentalMode === 'open';
    const captureType = isOpenMode ? 'manual' : 'automatic';

    // Create PaymentIntent with PayMongo
    const result = await paymongoService.createPaymentIntent({
      amount: payableAmount,
      description: `Parking at ${booking.slot.address} - Booking #${bookingId}`,
      captureType: captureType,
      metadata: {
        bookingId: bookingId.toString(),
        userId: userId.toString(),
        slotId: booking.slotId.toString(),
        paymentMethod: paymentMethod || 'unknown',
        rentalMode: booking.rentalMode,
        purpose: 'booking',
        ...(isOpenMode && { 
          authorizationOnly: true,
          maxAmount: booking.authAmount 
        })
      }
    });

    if (!result.success) {
      return res.status(500).json({
        error: 'Failed to create payment intent',
        details: result.error.message
      });
    }

    // Save payment record as pending
    const payment = await prisma.payment.create({
      data: {
        userId,
        bookingId: parseInt(bookingId),
        paymentMethod: paymentMethod || 'pending',
        amount: payableAmount,
        status: 'pending',
        transactionId: result.paymentIntent.id,
        purpose: 'booking'
      }
    });

    // For open mode, store authId in booking for later capture
    if (isOpenMode) {
      await prisma.booking.update({
        where: { id: booking.id },
        data: { authId: result.paymentIntent.id }
      });
    }

    // Return client secret for frontend
    res.status(201).json({
      paymentId: payment.id,
      paymentIntentId: result.paymentIntent.id,
      clientKey: result.paymentIntent.attributes.client_key,
      publicKey: paymongoService.publicKey,
      amount: payableAmount,
      status: result.paymentIntent.attributes.status,
      captureType: captureType,
      message: isOpenMode 
        ? 'Authorization hold created - amount will be captured on checkout'
        : 'Payment intent created - proceed with payment'
    });
   } catch (error) {
     if (error.code === 'P2002') return res.status(409).json({ error: 'A payment is already being processed for this booking. Retry to reuse it.' });
     next(error);
   }
};

exports.createExtensionIntent = async (req, res, next) => {
  try {
    const { bookingId, hours, paymentMethod } = req.body;
    const userId = req.user.id;
    const booking = await prisma.booking.findUnique({ where: { id: bookingId }, include: { slot: true } });
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    if (booking.userId !== userId) return res.status(403).json({ error: 'Unauthorized' });
    const eligibilityError = extensionError(booking);
    if (eligibilityError) return res.status(400).json({ error: eligibilityError });
    const newEnd = new Date(new Date(booking.endTime).getTime() + hours * 3600000);
    if (await bookingConflict(prisma, 'slotId', booking.slotId, new Date(booking.endTime), newEnd, booking.id)
      || (booking.vehicleId && await bookingConflict(prisma, 'vehicleId', booking.vehicleId, new Date(booking.endTime), newEnd, booking.id))) {
      return res.status(409).json({ error: 'Extension time is no longer available', code: 'SLOT_CONFLICT' });
    }
    const base = Number((booking.slot.price * hours).toFixed(2));
    const amount = Number((base + 10 + base * 0.05).toFixed(2));
    const active = await prisma.payment.findFirst({ where: {
      bookingId, userId, purpose: 'extension', extensionHours: hours,
      extensionAppliedAt: null, refundStatus: null,
      status: { in: [...ACTIVE_PAYMENT_STATES, 'completed'] }
    }, orderBy: { createdAt: 'desc' } });
    if (active) {
      const existing = await paymongoService.getPaymentIntent(active.transactionId);
      if (existing.success) {
        const currentStatus = providerPaymentStatus(existing.paymentIntent.attributes.status);
        if (ACTIVE_PAYMENT_STATES.includes(currentStatus) || currentStatus === 'completed' || currentStatus === 'authorized') {
          if (currentStatus === 'completed' || currentStatus === 'authorized') await prisma.payment.update({ where: { id: active.id }, data: { status: currentStatus } });
          return res.status(200).json({ paymentId: active.id, paymentIntentId: active.transactionId, clientKey: existing.paymentIntent.attributes.client_key, publicKey: paymongoService.publicKey, amount, hours, status: existing.paymentIntent.attributes.status });
        }
        await prisma.payment.update({ where: { id: active.id }, data: { status: currentStatus } });
      }
    }
    const created = await paymongoService.createPaymentIntent({
      amount, description: `Booking #${bookingId} extension (${hours} hours)`, captureType: 'automatic',
      metadata: { bookingId: String(bookingId), userId: String(userId), purpose: 'extension', extensionHours: String(hours), paymentMethod }
    });
    if (!created.success) return res.status(502).json({ error: 'Failed to create payment intent', details: created.error?.message });
    const payment = await prisma.payment.create({ data: {
      userId, bookingId, amount, currency: 'PHP', paymentMethod, status: 'pending',
      transactionId: created.paymentIntent.id, purpose: 'extension', extensionHours: hours
    } });
    return res.status(201).json({ paymentId: payment.id, paymentIntentId: payment.transactionId, clientKey: created.paymentIntent.attributes.client_key, publicKey: paymongoService.publicKey, amount, hours, status: created.paymentIntent.attributes.status });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'An extension payment is already being processed. Retry to reuse it.' });
    next(error);
  }
};

/**
 * Confirm payment after user completes payment on frontend
 * Called by mobile app after PayMongo payment flow completes
 */
exports.confirmPayment = async (req, res, next) => {
  try {
    const { paymentIntentId } = req.body;
    const userId = req.user.id;

    if (paymentIntentId.startsWith('cash_')) {
      const payment = await prisma.payment.findFirst({
        where: {
          transactionId: paymentIntentId,
          purpose: 'booking'
        },
        include: { 
          booking: {
            include: {
              slot: true
            }
          }
        }
      });
      
      if (!payment) return res.status(404).json({ error: 'Payment not found' });
      
      const booking = payment.booking;
      
      if (!booking) {
        return res.status(404).json({ error: 'Booking not found' });
      }
      
      if (booking.userId !== userId) {
        return res.status(403).json({ error: 'Unauthorized' });
      }
      
      const { updatedPayment, updatedBooking } = await prisma.$transaction(async (tx) => {
        const changed = await confirmPendingBooking(tx, booking.id);
        const updatedBooking = await tx.booking.findUnique({ where: { id: booking.id } });
        if (changed.count && booking.slot?.ownerId) await tx.notification.create({ data: {
          userId: booking.slot.ownerId, title: 'Booking Confirmed - Cash Payment',
          body: `Booking #${booking.id} confirmed. Guest will pay in cash.`, type: 'booking_confirmed',
          data: JSON.stringify({ bookingId: booking.id, paymentMethod: 'cash' })
        } });
        return { updatedPayment: payment, updatedBooking };
      });
      if (!['confirmed', 'active', 'completed'].includes(updatedBooking.status)) {
        return res.status(409).json({ error: 'This booking can no longer be confirmed' });
      }

      return res.json({
        message: 'Booking confirmed. Please collect cash payment from customer.',
        payment: updatedPayment,
        booking: updatedBooking
      });
    }

    // Retrieve PaymentIntent from PayMongo
    const result = await paymongoService.getPaymentIntent(paymentIntentId);

    if (!result.success) {
      return res.status(500).json({
        error: 'Failed to verify payment',
        details: result.error.message
      });
    }

    const paymentIntent = result.paymentIntent;
    const status = paymentIntent.attributes.status;

    // Find our payment record
    const payment = await prisma.payment.findFirst({
      where: {
        transactionId: paymentIntentId
      },
      include: { booking: true }
    });

    if (!payment || payment.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    if (!matchesProviderPayment(payment, paymentIntent.attributes)) {
      return res.status(409).json({ error: 'Provider payment amount or currency or metadata does not match this payment' });
    }

    const { payment: updatedPayment, changed } = await recordProviderPayment(payment, providerPaymentStatus(status));
    const paymentStatus = updatedPayment.status;
    const bookingStatus = updatedPayment.booking?.status || null;
    if (updatedPayment.refundStatus === 'manual_review' && payment.purpose === 'booking') {
      return res.status(409).json({ error: 'Payment received after booking expiry or cancellation. Contact support for reconciliation.' });
    }
    if (changed && ['completed', 'authorized'].includes(paymentStatus)) {
       broadcast({
         type: paymentStatus === 'authorized' ? 'payment_authorized' : 'payment_completed',
         payment: updatedPayment,
         bookingId: payment.bookingId, sessionId: payment.sessionId
       }, { userId: payment.userId });
     }

     res.json({
       paymentId: updatedPayment.id,
       status: paymentStatus,
       bookingStatus: bookingStatus,
       message: paymentStatus === 'completed'
         ? 'Payment successful.'
         : paymentStatus === 'authorized'
         ? 'Payment authorized! Amount will be captured on checkout.'
         : `Payment ${paymentStatus}`
     });
   } catch (error) {
     next(error);
   }
};

/**
 * Create GCash payment source (for direct GCash payments)
 */
exports.createGCashPayment = async (req, res, next) => {
  res.status(410).json({ error: 'This payment flow has been retired. Use POST /payments/intent and POST /payments/confirm.' });
};

/**
 * Process legacy payment (backward compatibility)
 * TODO: Deprecated - use createPaymentIntent instead
 */
exports.processPayment = async (req, res, next) => {
  res.status(410).json({ error: 'This payment flow has been retired. Use POST /payments/intent and POST /payments/confirm.' });
};

/**
 * Get all payments for the authenticated user
 */
exports.getUserPayments = async (req, res, next) => {
  try {
    const userId = req.user.id;

    const payments = await prisma.payment.findMany({
      where: { userId },
      select: {
        id: true,
        userId: true,
        amount: true,
        paymentMethod: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        booking: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            slot: {
              select: {
                id: true,
                address: true,
                price: true
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(payments);
   } catch (error) {
     next(error);
   }
};

/**
 * Get a specific payment by ID
 */
exports.getPaymentById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const payment = await prisma.payment.findUnique({
      where: { id: parseInt(id) },
      include: {
        booking: {
          include: {
            slot: true
          }
        }
      }
    });

    if (!payment || payment.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    res.json(payment);
   } catch (error) {
     next(error);
   }
};

/**
 * Handle PayMongo webhooks
 * Webhook events: payment.paid and payment.failed
 * Note: This endpoint uses express.raw() so req.body is a Buffer
 */
exports.handleWebhook = async (req, res, next) => {
  try {
    const signature = req.headers['paymongo-signature'];
    if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Expected a JSON webhook body' });
    const rawBody = req.body;

    // Verify webhook signature using RAW body (not re-serialized JSON)
    if (typeof signature !== 'string') return res.status(401).json({ error: 'Invalid signature' });
    await paymongoService.ensureInitialized();
    const isValid = paymongoService.verifyWebhookSignature(rawBody, signature);

    if (!isValid) {
      return res.status(401).json({ error: 'Invalid signature' });
    }

    // Parse JSON payload after signature verification
    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8')).data?.attributes;
    } catch {
      return res.status(400).json({ error: 'Invalid webhook body' });
    }
    if (!event?.type || !event.data) return res.status(400).json({ error: 'Invalid webhook event' });
    switch (event.type) {
      case 'payment.paid':
        await handlePaymentPaid(event.data);
        break;

      case 'payment.failed':
        await handlePaymentFailed(event.data);
        break;

      case 'source.chargeable':
        logger.warn('Received a retired PayMongo source event; reconcile any legacy payment in the dashboard', { sourceId: event.data.id });
        break;

      default:

    }

    res.status(200).json({ received: true });
  } catch (error) {

    next(error);
  }
};

/**
 * Webhook handler: Payment succeeded
 * @private
 */
async function handlePaymentPaid(paymentData) {
  const paymentIntentId = paymentData.attributes?.payment_intent_id;
  if (!paymentIntentId) return;
  const payment = await prisma.payment.findFirst({ where: { transactionId: paymentIntentId } });
  if (!payment || payment.status === 'completed') return;

  const verified = await paymongoService.getPaymentIntent(paymentIntentId);
  if (!verified.success || verified.paymentIntent.attributes.status !== 'succeeded') {
    throw Object.assign(new Error('PayMongo payment verification unavailable'), { statusCode: 503 });
  }
  const attrs = verified.paymentIntent.attributes;
  if (!matchesProviderPayment(payment, attrs)) {
    logger.error('PayMongo payment mismatch requires reconciliation', { paymentId: payment.id, paymentIntentId });
    return;
  }

  const providerPaymentId = attrs.payments?.find(item => item.id === paymentData.id)?.id;
  const { changed, payment: saved } = await recordProviderPayment(payment, 'completed', providerPaymentId);
  if (!changed) return;
  if (saved.refundStatus === 'manual_review') {
    logger.error('Late PayMongo payment requires reconciliation', { paymentId: payment.id, bookingId: payment.bookingId });
    return;
  }

  broadcast({
    type: 'payment_completed',
    paymentId: payment.id,
    bookingId: payment.bookingId
  }, { userId: payment.userId });


}

/**
 * Webhook handler: Payment failed
 * @private
 */
async function handlePaymentFailed(paymentData) {
  const paymentIntentId = paymentData.attributes?.payment_intent_id;
  if (!paymentIntentId) return;
  const payment = await prisma.payment.findFirst({ where: { transactionId: paymentIntentId } });
  if (!payment || !['pending', 'processing'].includes(payment.status)) return;
  const verified = await paymongoService.getPaymentIntent(paymentIntentId);
  if (!verified.success) {
    throw Object.assign(new Error('PayMongo payment verification unavailable'), { statusCode: 503 });
  }
  const attrs = verified.paymentIntent.attributes;
  const status = providerPaymentStatus(attrs.status);
  if (['failed', 'cancelled'].includes(status) && matchesProviderPayment(payment, attrs)) {
    await recordProviderPayment(payment, status);
  }
}
