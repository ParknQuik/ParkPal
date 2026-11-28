/**
 * PayMongo Payment Service
 *
 * Handles all PayMongo API interactions for payment processing
 * Supports: GCash, Credit/Debit Cards, GrabPay, PayMaya
 *
 * Documentation: https://developers.paymongo.com/docs
 */

const axios = require('axios');
const secretManager = require('../config/secretManager');

class PayMongoService {
  constructor() {
    // PayMongo API configuration
    this.baseUrl = 'https://api.paymongo.com/v1';
    this.secretKey = null;
    this.publicKey = null;
    this.webhookSecret = null;
    this.initialized = false;
  }

  /**
   * Initialize PayMongo service with secrets from GCP Secret Manager
   * Falls back to environment variables if Secret Manager is disabled
   */
  async initialize() {
    if (this.initialized) {
      return;
    }

    try {
      if (process.env.APP_ENV === 'development') {
        // Cloud Run mounts pinned secret versions that startup validation already checked.
        this.secretKey = process.env.PAYMONGO_SECRET_KEY;
        this.publicKey = process.env.PAYMONGO_PUBLIC_KEY;
        this.webhookSecret = process.env.PAYMONGO_WEBHOOK_SECRET;
      } else {
        this.secretKey = await secretManager.getSecret('paymongo-secret-key');
        this.publicKey = await secretManager.getSecret('paymongo-public-key');
        this.webhookSecret = await secretManager.getSecret('paymongo-webhook-secret');
      }

      if (!this.secretKey) {
        console.warn('⚠️  PAYMONGO_SECRET_KEY not set - payment processing will fail');
      }

      // Create axios instance with auth
      this.client = axios.create({
        baseURL: this.baseUrl,
        timeout: 10000,
        auth: {
          username: this.secretKey,
          password: '' // PayMongo uses secret key as username, password empty
        },
        headers: {
          'Content-Type': 'application/json'
        }
      });

      this.initialized = true;
      console.log('✅ PayMongo service initialized with Secret Manager');
    } catch (error) {
      console.error('Failed to initialize PayMongo service:', error.message);
      throw error;
    }
  }

  /**
   * Ensure service is initialized before making API calls
   * @private
   */
  async ensureInitialized() {
    if (!this.initialized) {
      await this.initialize();
    }
  }

  /**
   * Create a PaymentIntent for a booking
   * @param {Object} params - Payment parameters
   * @param {number} params.amount - Amount in cents (₱100 = 10000)
   * @param {string} params.currency - Currency code (default: PHP)
   * @param {string} params.description - Payment description
   * @param {Object} params.metadata - Additional data (bookingId, userId, etc.)
   * @param {string} params.captureType - 'automatic' or 'manual' (default: automatic)
   * @returns {Promise<Object>} PaymentIntent object
   */
  async createPaymentIntent({ amount, currency = 'PHP', description, metadata = {}, captureType = 'automatic' }) {
    await this.ensureInitialized();

    try {
      // Convert amount to cents (PayMongo requires smallest currency unit)
      const amountInCents = Math.round(amount * 100);

      const response = await this.client.post('/payment_intents', {
        data: {
          attributes: {
            amount: amountInCents,
            currency: currency.toUpperCase(),
            description: description || 'ParkPal Parking Booking',
            statement_descriptor: 'PARKPAL',
            metadata: {
              ...metadata,
              source: 'parkpal-mobile-app'
            },
            // Supported payment methods
            payment_method_allowed: captureType === 'manual' ? ['card'] : [
              'card',
              'gcash',
              'grab_pay',
              'paymaya'
            ],
            // Capture type: automatic (charge immediately) or manual (authorization hold)
            capture_type: captureType
          }
        }
      });

      return {
        success: true,
        paymentIntent: response.data.data
      };
    } catch (error) {
      console.error('PayMongo createPaymentIntent error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  /**
   * Create a PaymentMethod (for saved cards, GCash accounts, etc.)
   * @param {Object} params - Payment method parameters
   * @param {string} params.type - Payment type: 'card', 'gcash', 'grab_pay', 'paymaya'
   * @param {Object} params.details - Payment method details
   * @param {Object} params.billing - Billing information
   * @returns {Promise<Object>} PaymentMethod object
   */
  async createPaymentMethod({ type, details, billing }) {
    await this.ensureInitialized();

    try {
      const payload = {
        data: {
          attributes: {
            type,
            billing
          }
        }
      };

      // Add type-specific details
      if (type === 'card') {
        payload.data.attributes.details = details; // { card_number, exp_month, exp_year, cvc }
      } else if (type === 'gcash') {
        // GCash doesn't need additional details
        payload.data.attributes.details = {};
      }

      const response = await this.client.post('/payment_methods', payload);

      return {
        success: true,
        paymentMethod: response.data.data
      };
    } catch (error) {
      console.error('PayMongo createPaymentMethod error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  /**
   * Attach a PaymentMethod to a PaymentIntent
   * @param {string} paymentIntentId - PaymentIntent ID
   * @param {string} paymentMethodId - PaymentMethod ID
   * @param {string} returnUrl - URL to redirect after payment (for e-wallets)
   * @returns {Promise<Object>} Updated PaymentIntent
   */
  async attachPaymentMethod(paymentIntentId, paymentMethodId, returnUrl) {
    await this.ensureInitialized();

    try {
      const response = await this.client.post(`/payment_intents/${paymentIntentId}/attach`, {
        data: {
          attributes: {
            payment_method: paymentMethodId,
            return_url: returnUrl || `${process.env.FRONTEND_URL || 'http://localhost:19006'}/payment/success`,
            // For GCash, GrabPay - user will be redirected to payment page
          }
        }
      });

      return {
        success: true,
        paymentIntent: response.data.data
      };
    } catch (error) {
      console.error('PayMongo attachPaymentMethod error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  /**
   * Retrieve a PaymentIntent by ID
   * @param {string} paymentIntentId - PaymentIntent ID
   * @returns {Promise<Object>} PaymentIntent object
   */
  async getPaymentIntent(paymentIntentId) {
    await this.ensureInitialized();

    try {
      const response = await this.client.get(`/payment_intents/${paymentIntentId}`);

      return {
        success: true,
        paymentIntent: response.data.data
      };
    } catch (error) {
      console.error('PayMongo getPaymentIntent error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  async createRefund({ paymentId, amount, idempotencyKey }) {
    await this.ensureInitialized();
    try {
      const response = await this.client.post('/refunds', { data: { attributes: {
        payment_id: paymentId, amount: Math.round(amount * 100), reason: 'others',
        notes: 'ParkPal extension conflict'
      } } }, { headers: { 'Idempotency-Key': idempotencyKey } });
      return { success: true, refund: response.data.data };
    } catch (error) {
      return { success: false, error: this._formatError(error) };
    }
  }

  async getRefund(refundId) {
    await this.ensureInitialized();
    try {
      const response = await this.client.get(`/refunds/${refundId}`);
      return { success: true, refund: response.data.data };
    } catch (error) {
      return { success: false, error: this._formatError(error) };
    }
  }

  /**
   * Capture a PaymentIntent (for manual capture_type)
   * Finalizes an authorized payment and charges the customer
   * @param {string} paymentIntentId - PaymentIntent ID
   * @param {number} amountToCapture - Amount to capture in pesos (optional, defaults to full authorized amount)
   * @returns {Promise<Object>} Captured PaymentIntent object
   */
  async capturePaymentIntent(paymentIntentId, amountToCapture = null) {
    await this.ensureInitialized();

    try {
      const payload = {
        data: {
          attributes: {}
        }
      };

      // If specific amount provided, capture only that amount
      if (amountToCapture !== null) {
        const amountInCents = Math.round(amountToCapture * 100);
        payload.data.attributes.amount = amountInCents;
      }

      const response = await this.client.post(`/payment_intents/${paymentIntentId}/capture`, payload, {
        headers: { 'Idempotency-Key': `parkpal-capture-${paymentIntentId}` },
      });

      return {
        success: true,
        paymentIntent: response.data.data
      };
    } catch (error) {
      console.error('PayMongo capturePaymentIntent error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  /**
   * Create a Source (for GCash one-time payments)
   * @param {Object} params - Source parameters
   * @param {number} params.amount - Amount in cents
   * @param {string} params.type - Source type: 'gcash', 'grab_pay'
   * @param {string} params.redirect - Redirect URLs
   * @returns {Promise<Object>} Source object
   */
  async createSource({ amount, type, redirect }) {
    await this.ensureInitialized();

    try {
      const amountInCents = Math.round(amount * 100);

      const response = await this.client.post('/sources', {
        data: {
          attributes: {
            amount: amountInCents,
            type,
            currency: 'PHP',
            redirect: redirect || {
              success: `${process.env.FRONTEND_URL || 'http://localhost:19006'}/payment/success`,
              failed: `${process.env.FRONTEND_URL || 'http://localhost:19006'}/payment/failed`
            }
          }
        }
      });

      return {
        success: true,
        source: response.data.data
      };
    } catch (error) {
      console.error('PayMongo createSource error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  /**
   * Create a Payment using a Source (for GCash)
   * @param {Object} params - Payment parameters
   * @param {number} params.amount - Amount in cents
   * @param {string} params.sourceId - Source ID from createSource
   * @param {string} params.description - Payment description
   * @returns {Promise<Object>} Payment object
   */
  async createPayment({ amount, sourceId, description }) {
    await this.ensureInitialized();

    try {
      const amountInCents = Math.round(amount * 100);

      const response = await this.client.post('/payments', {
        data: {
          attributes: {
            amount: amountInCents,
            currency: 'PHP',
            description: description || 'ParkPal Parking Booking',
            source: {
              id: sourceId,
              type: 'source'
            }
          }
        }
      });

      return {
        success: true,
        payment: response.data.data
      };
    } catch (error) {
      console.error('PayMongo createPayment error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  /**
   * Retrieve a Payment by ID
   * @param {string} paymentId - Payment ID
   * @returns {Promise<Object>} Payment object
   */
  async getPayment(paymentId) {
    await this.ensureInitialized();

    try {
      const response = await this.client.get(`/payments/${paymentId}`);

      return {
        success: true,
        payment: response.data.data
      };
    } catch (error) {
      console.error('PayMongo getPayment error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

  /**
   * List all Payments (with pagination)
   * @param {Object} params - Query parameters
   * @param {number} params.limit - Results per page (max 100)
   * @returns {Promise<Object>} List of payments
   */
  async listPayments({ limit = 20 } = {}) {
    await this.ensureInitialized();

    try {
      const response = await this.client.get('/payments', {
        params: { limit }
      });

      return {
        success: true,
        payments: response.data.data,
        hasMore: response.data.has_more
      };
    } catch (error) {
      console.error('PayMongo listPayments error:', error.response?.data || error.message);
      return {
        success: false,
        error: this._formatError(error)
      };
    }
  }

   /**
    * Verify webhook signature
    * @param {string} rawBody - Raw request body as string
    * @param {string} signature - Signature from header
    * @returns {boolean} Is signature valid
    */
   verifyWebhookSignature(rawBody, signature) {
     const crypto = require('crypto');

     // PayMongo webhook verification
     const webhookSecret = this.webhookSecret;

     if (!webhookSecret) {
       console.error('❌ PAYMONGO_WEBHOOK_SECRET not configured - rejecting webhook');
       throw new Error('PAYMONGO_WEBHOOK_SECRET not configured');
     }

     if (typeof signature !== 'string') return false;
     const fields = new Map();
     for (const field of signature.split(',')) {
       const match = /^(t|te|li)=([^=]*)$/.exec(field.trim());
       if (!match || fields.has(match[1])) return false;
       fields.set(match[1], match[2]);
     }
     const timestamp = fields.get('t');
     const mode = this.secretKey?.startsWith('sk_live_') ? 'li'
       : this.secretKey?.startsWith('sk_test_') ? 'te' : null;
     const digest = fields.get(mode);
     if (!/^\d+$/.test(timestamp || '') || !/^[a-f0-9]{64}$/i.test(digest || '')) return false;

     const computedSignature = crypto.createHmac('sha256', webhookSecret)
       .update(`${timestamp}.`)
       .update(rawBody)
       .digest();
     return crypto.timingSafeEqual(computedSignature, Buffer.from(digest, 'hex'));
   }

  /**
   * Format PayMongo error for consistent error handling
   * @private
   */
  _formatError(error) {
    if (error.response?.data?.errors) {
      const errors = error.response.data.errors;
      return {
        code: errors[0]?.code || 'PAYMONGO_ERROR',
        message: errors[0]?.detail || 'Payment processing failed',
        details: errors
      };
    }

    return {
      code: 'NETWORK_ERROR',
      message: error.message || 'Failed to connect to payment service',
      details: null
    };
  }

  /**
   * Helper: Convert pesos to cents
   */
  static toCents(amount) {
    return Math.round(amount * 100);
  }

  /**
   * Helper: Convert cents to pesos
   */
  static toPesos(amountInCents) {
    return amountInCents / 100;
  }
}

module.exports = new PayMongoService();
