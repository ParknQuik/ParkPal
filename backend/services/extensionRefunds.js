const crypto = require('crypto');
const prisma = require('../config/prisma');
const paymongo = require('./paymongo');
const logger = require('../config/logger');

function paidPaymentId(intent) {
  return intent?.attributes?.payments?.find((payment) => payment.attributes?.status === 'paid' || payment.status === 'paid')?.id || null;
}

async function requestExtensionRefund(payment, intent) {
  const paymentId = paidPaymentId(intent) || payment.providerPaymentId;
  if (!payment.refundStatus) {
    await prisma.payment.updateMany({
      where: { id: payment.id, refundStatus: null, extensionAppliedAt: null },
      data: {
        providerPaymentId: paymentId,
        refundStatus: paymentId ? 'pending' : 'manual_review',
        refundIdempotencyKey: crypto.randomUUID(),
        refundRequestedAt: new Date(),
        refundError: paymentId ? null : 'Paid provider payment ID unavailable',
      },
    });
  }
  if (process.env.APP_ENV === 'development') {
    // The hosted worker is the sole sender. The API durably records the intent.
    const saved = await prisma.payment.findUnique({ where: { id: payment.id } });
    return saved.extensionAppliedAt ? 'extension_applied' : saved.refundStatus;
  }
  return reconcileExtensionRefund(payment.id);
}

async function saveRefundAttempt(payment, data) {
  const changed = await prisma.payment.updateMany({
    where: {
      id: payment.id,
      extensionAppliedAt: null,
      refundStatus: payment.refundStatus,
      refundProviderId: payment.refundProviderId,
      refundLastAttemptAt: payment.refundLastAttemptAt,
    },
    data: { ...data, refundLastAttemptAt: new Date() },
  });
  if (changed.count) return data.refundStatus;
  return (await prisma.payment.findUnique({ where: { id: payment.id } }))?.refundStatus || null;
}

async function reconcileExtensionRefund(paymentId, retryOnProviderError = false) {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (payment?.extensionAppliedAt) return 'extension_applied';
  if (!payment || !['pending', 'processing'].includes(payment.refundStatus)) return payment?.refundStatus || null;
  if (payment.refundProviderId) {
    const fetched = await paymongo.getRefund(payment.refundProviderId);
    if (!fetched.success) {
      const refundStatus = await saveRefundAttempt(payment, { refundStatus: payment.refundStatus, refundError: 'Refund status lookup failed' });
      if (retryOnProviderError) throw new Error('Refund status lookup failed');
      return refundStatus;
    }
    const status = fetched.refund.attributes?.status;
    const refundStatus = status === 'succeeded' ? 'succeeded' : status === 'failed' ? 'manual_review' : 'processing';
    return saveRefundAttempt(payment, { refundStatus, refundError: refundStatus === 'manual_review' ? 'Provider refund failed' : null });
  }
  // PayMongo idempotency keys expire at 24 hours. Never resend after that
  // window without checking the provider's records manually.
  if (!payment.refundRequestedAt || Date.now() - new Date(payment.refundRequestedAt).getTime() > 23 * 60 * 60 * 1000) {
    return saveRefundAttempt(payment, { refundStatus: 'manual_review', refundError: 'Refund outcome uncertain after idempotency window' });
  }
  if (!payment.providerPaymentId || !payment.refundIdempotencyKey) {
    return saveRefundAttempt(payment, { refundStatus: 'manual_review', refundError: 'Missing provider payment ID or refund idempotency key' });
  }
  const result = await paymongo.createRefund({ paymentId: payment.providerPaymentId, amount: payment.amount, idempotencyKey: payment.refundIdempotencyKey });
  const data = result.success
    ? { refundProviderId: result.refund.id, refundStatus: result.refund.attributes?.status === 'succeeded' ? 'succeeded' : result.refund.attributes?.status === 'failed' ? 'manual_review' : 'processing', refundError: result.refund.attributes?.status === 'failed' ? 'Provider refund failed' : null }
    : { refundStatus: 'pending', refundError: result.error?.message || 'Refund request outcome uncertain' };
  const refundStatus = await saveRefundAttempt(payment, data);
  if (!result.success && retryOnProviderError) throw new Error('Refund request outcome uncertain');
  return refundStatus;
}

async function reconcileExtensionRefunds(deadline = Infinity) {
  const payments = await prisma.payment.findMany({
    where: { refundStatus: { in: ['pending', 'processing'] } },
    orderBy: [{ refundLastAttemptAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
    take: 20,
  });
  let failed = 0;
  for (const payment of payments) {
    if (Date.now() + 12000 >= deadline) throw new Error('Extension refund reconciliation deadline reached');
    try { await reconcileExtensionRefund(payment.id, true); }
    catch (error) {
      failed += 1;
      logger.error('Extension refund reconciliation failed', { paymentId: payment.id, error: error.message });
    }
  }
  const manualReview = await prisma.payment.count({ where: { refundStatus: 'manual_review' } });
  if (manualReview) logger.error('Extension refunds require operator follow-up', { count: manualReview });
  return { processed: payments.length - failed, failed, manualReview };
}

module.exports = { paidPaymentId, requestExtensionRefund, reconcileExtensionRefund, reconcileExtensionRefunds };
