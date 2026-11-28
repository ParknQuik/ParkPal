const crypto = require('node:crypto');
const paymongo = require('../services/paymongo');

describe('PayMongo webhook signature', () => {
  const body = Buffer.from('{ "event": "payment.paid" }');
  const timestamp = '1712345678';
  const webhookSecret = 'local-webhook-secret';
  const digest = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.`).update(body).digest('hex');

  beforeEach(() => {
    paymongo.webhookSecret = webhookSecret;
    paymongo.secretKey = 'sk_test_unit';
  });

  it('accepts the signed raw body and rejects modification and duplicate fields', () => {
    const header = `t=${timestamp},te=${digest},li=`;
    expect(paymongo.verifyWebhookSignature(body, header)).toBe(true);
    expect(paymongo.verifyWebhookSignature(Buffer.from('{"event":"payment.paid"}'), header)).toBe(false);
    expect(paymongo.verifyWebhookSignature(body, `${header},te=${digest}`)).toBe(false);
  });

  it('uses only the signature matching the configured API mode', () => {
    paymongo.secretKey = 'sk_live_unit';
    expect(paymongo.verifyWebhookSignature(body, `t=${timestamp},te=${digest},li=`)).toBe(false);
    expect(paymongo.verifyWebhookSignature(body, `t=${timestamp},te=,li=${digest}`)).toBe(true);
  });
});
