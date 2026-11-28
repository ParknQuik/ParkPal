jest.mock('../config/prisma', () => ({ payment: {
  findUnique: jest.fn(), updateMany: jest.fn(), findMany: jest.fn(), count: jest.fn()
} }));
jest.mock('../services/paymongo', () => ({ createRefund: jest.fn(), getRefund: jest.fn() }));
const prisma = require('../config/prisma');
const paymongo = require('../services/paymongo');
const { paidPaymentId, reconcileExtensionRefund } = require('../services/extensionRefunds');

test('extracts the paid Payment ID from a PaymentIntent', () => {
  expect(paidPaymentId({ attributes: { payments: [
    { id: 'pay_failed', attributes: { status: 'failed' } },
    { id: 'pay_paid', attributes: { status: 'paid' } },
  ] } })).toBe('pay_paid');
});

test('retries an uncertain refund with its persisted idempotency key', async () => {
  const payment = { id: 8, amount: 100, providerPaymentId: 'pay_paid', refundStatus: 'pending',
    refundIdempotencyKey: 'stable-key', refundRequestedAt: new Date() };
  prisma.payment.findUnique.mockResolvedValue(payment);
  prisma.payment.updateMany.mockResolvedValue({ count: 1 });
  paymongo.createRefund.mockResolvedValue({ success: false, error: { message: 'timeout' } });
  expect(await reconcileExtensionRefund(8)).toBe('pending');
  expect(paymongo.createRefund).toHaveBeenCalledWith({ paymentId: 'pay_paid', amount: 100, idempotencyKey: 'stable-key' });
  expect(prisma.payment.updateMany).toHaveBeenCalledWith({
    where: expect.objectContaining({ id: 8, extensionAppliedAt: null, refundStatus: 'pending' }),
    data: expect.objectContaining({ refundStatus: 'pending', refundError: 'timeout' }),
  });
});

test('stops automatic retries before the provider idempotency window expires', async () => {
  prisma.payment.findUnique.mockResolvedValue({ id: 9, amount: 100, providerPaymentId: 'pay_paid', refundStatus: 'pending',
    refundIdempotencyKey: 'old-key', refundRequestedAt: new Date(Date.now() - 23.5 * 3600000) });
  prisma.payment.updateMany.mockResolvedValue({ count: 1 });
  paymongo.createRefund.mockClear();
  expect(await reconcileExtensionRefund(9)).toBe('manual_review');
  expect(paymongo.createRefund).not.toHaveBeenCalled();
});

test('a stale provider error cannot replace another delivery’s successful refund', async () => {
  const pending = { id: 10, amount: 100, providerPaymentId: 'pay_paid', refundProviderId: null,
    refundStatus: 'pending', refundIdempotencyKey: 'stable-key', refundLastAttemptAt: null, refundRequestedAt: new Date() };
  prisma.payment.findUnique.mockResolvedValueOnce(pending).mockResolvedValueOnce({ ...pending, refundStatus: 'succeeded' });
  prisma.payment.updateMany.mockResolvedValue({ count: 0 });
  paymongo.createRefund.mockResolvedValue({ success: false, error: { message: 'timeout' } });
  await expect(reconcileExtensionRefund(10)).resolves.toBe('succeeded');
});
