function readCapturedPayment(intent, expectedId, maximumAmount) {
  if (!intent || intent.id !== expectedId || intent.attributes?.status !== 'succeeded') return null;
  const paid = intent.attributes.payments?.find(payment => payment.attributes?.status === 'paid');
  const details = paid?.attributes;
  if (!paid?.id || details.payment_intent_id !== expectedId || details.currency !== 'PHP' ||
      !Number.isSafeInteger(details.amount) || details.amount <= 0 || !Number.isFinite(maximumAmount) ||
      details.amount > Math.round(maximumAmount * 100)) return null;
  return {
    providerPaymentId: paid.id,
    amount: details.amount / 100,
    paidAt: Number.isSafeInteger(details.paid_at) ? new Date(details.paid_at * 1000) : null,
  };
}

function captureAmounts(amount, parkingDue) {
  const capturedParkingAmount = Math.min(amount, parkingDue);
  return { amount, capturedParkingAmount, platformFeeAmount: Number((amount - capturedParkingAmount).toFixed(2)) };
}

function checkoutQuote(payment) {
  return payment.checkoutCaptureRequestedAt && {
    requestedAt: payment.checkoutCaptureRequestedAt,
    captureAmount: payment.checkoutCaptureAmount,
    parkingDue: payment.checkoutParkingDue,
  };
}

module.exports = { readCapturedPayment, captureAmounts, checkoutQuote };
