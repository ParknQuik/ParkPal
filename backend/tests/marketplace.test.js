const request = require('supertest');
const express = require('express');
const cors = require('cors');
const marketplaceRoutes = require('../routes/marketplace');
const {
  setupTestDatabase,
  teardownTestDatabase,
  createTestSlot,
  prisma,
} = require('./setup');

jest.mock('../services/paymongo', () => {
  const mockPaymentDetails = new Map();
  return {
  __mockPaymentDetails: mockPaymentDetails,
  getPaymentIntent: jest.fn(async (paymentIntentId) => ({
    success: true,
    paymentIntent: {
      id: paymentIntentId,
      attributes: {
        ...(mockPaymentDetails.get(paymentIntentId) || { status: 'succeeded' }),
      },
    },
  })),
  createRefund: jest.fn(async ({ paymentId }) => ({ success: true, refund: { id: `re_${paymentId}`, attributes: { status: 'succeeded' } } })),
  getRefund: jest.fn(async (refundId) => ({ success: true, refund: { id: refundId, attributes: { status: 'succeeded' } } })),
  capturePaymentIntent: jest.fn(async () => ({ success: true })),
  };
});

jest.mock('../services/mediaService', () => ({
  generateListingPhotoUploadUrl: jest.fn(),
  processListingPhoto: jest.fn(),
}));

// Create test app
const app = express();
app.use(cors());
app.use(express.json());

// Create a mock rate limiter for tests
const rateLimit = require('express-rate-limit');
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many requests, please try again later.',
});

// Import v1 router
const v1Router = require('../routes/v1');
app.use('/api/v1', v1Router(authLimiter));
const mediaService = require('../services/mediaService');
const paymongoService = require('../services/paymongo');

let testData = {};
let authTokens = {};
let developmentApp;

beforeAll(async () => {
  testData = await setupTestDatabase();
  testData.vehicle = await prisma.vehicle.create({ data: {
    userId: testData.users.driver.id, make: 'Toyota', model: 'Vios', licensePlate: 'MARKET-TEST'
  } });

  // Login test users to get tokens
  const driverLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({
      email: 'test-driver@example.com',
      password: 'testpass123',
    });
  authTokens.driver = driverLogin.body.token;

  const hostLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({
      email: 'test-host@example.com',
      password: 'testpass123',
    });
  authTokens.host = hostLogin.body.token;

  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  const developmentRouter = express.Router();
  marketplaceRoutes(developmentRouter);
  process.env.NODE_ENV = previousNodeEnv;
  developmentApp = express();
  developmentApp.use(express.json());
  developmentApp.use('/api/v1', developmentRouter);
});

afterAll(async () => {
  await teardownTestDatabase();
});

describe('Marketplace API Tests', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mediaService.generateListingPhotoUploadUrl.mockResolvedValue({
      uploadUrl: 'https://storage.googleapis.com/upload-url',
      fileName: 'listings/1/original_123.jpg',
      expiresAt: new Date('2026-05-26T00:00:00.000Z'),
    });
    mediaService.processListingPhoto.mockResolvedValue({
      original: 'https://storage.googleapis.com/parkpal/listings/1/original_123.jpg',
      large: 'https://storage.googleapis.com/parkpal/listings/1/large_123.jpg',
      medium: 'https://storage.googleapis.com/parkpal/listings/1/medium_123.jpg',
      thumbnail: 'https://storage.googleapis.com/parkpal/listings/1/thumbnail_123.jpg',
    });

    await prisma.payment.deleteMany({
      where: {
        booking: {
          slotId: testData.slot.id,
          status: { not: 'completed' },
        },
      },
    });
    await prisma.parkingSession.deleteMany({ where: { slotId: testData.slot.id } });
    await prisma.booking.deleteMany({
      where: {
        slotId: testData.slot.id,
        status: { not: 'completed' },
      },
    });
    await prisma.parkingSlot.update({
      where: { id: testData.slot.id },
      data: { isActive: true, status: 'available' },
    });
  });

  describe('POST /api/v1/marketplace/listings', () => {
    it('should create a new listing with QR code', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/listings')
        .set('Authorization', `Bearer ${authTokens.host}`)
        .send({
          lat: 14.5320,
          lon: 120.9850,
          price: 60,
          title: 'New Test Parking Slot',
          address: 'New Test Parking Slot',
          slotType: 'roadside_qr',
          description: 'A new test slot',
          amenities: ['covered', 'security', 'cctv'],
          photos: ['https://example.com/photo1.jpg'],
          zoneId: testData.zone.id,
        });

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty('id');
      expect(response.body).toHaveProperty('qrCode');
      expect(response.body.qrCode).toMatch(/^data:image\/png;base64,/);
      expect(response.body.address).toBe('New Test Parking Slot');
      expect(response.body.price).toBe(60);
      expect(response.body.owner.id).toBe(testData.users.host.id);
      expect(response.body.canHost).toBe(true);
      expect((await prisma.user.findUnique({ where: { id: testData.users.host.id } })).canHost).toBe(true);
    });

    it('grants host capability to a driver after the first listing is saved', async () => {
      const driver = await prisma.user.findUnique({ where: { id: testData.users.driver.id } });
      expect(driver.canHost).toBe(false);
      const response = await request(app)
        .post('/api/v1/marketplace/listings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({ lat: 14.532, lon: 120.985, price: 60, title: 'Driver first listing', address: 'Driver first listing address', slotType: 'roadside_qr' });

      expect(response.status).toBe(201);
      expect(response.body.canHost).toBe(true);
      expect((await prisma.user.findUnique({ where: { id: testData.users.driver.id } })).canHost).toBe(true);
    });

    it('should fail without authentication', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/listings')
        .send({
          lat: 14.5320,
          lon: 120.9850,
          price: 60,
          address: 'Test Slot',
          slotType: 'roadside_qr',
        });

      expect(response.status).toBe(401);
    });

    it('should fail with missing required fields', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/listings')
        .set('Authorization', `Bearer ${authTokens.host}`)
        .send({
          lat: 14.5320,
          // Missing lon, price, address, slotType
        });

      expect(response.status).toBe(400);
      expect(response.body).toHaveProperty('error');
      expect((await prisma.user.findUnique({ where: { id: testData.users.admin.id } })).canHost).toBe(false);
    });
  });

  describe('Listing photo upload contract', () => {
    describe('GET /api/v1/marketplace/listings/:id/photos/upload-url', () => {
      it('uses the route listing id and query fileName to generate an upload URL', async () => {
        const response = await request(app)
          .get(`/api/v1/marketplace/listings/${testData.slot.id}/photos/upload-url`)
          .query({ fileName: 'space.jpg' })
          .set('Authorization', `Bearer ${authTokens.host}`);

        expect(response.status).toBe(200);
        expect(mediaService.generateListingPhotoUploadUrl).toHaveBeenCalledWith(
          testData.slot.id,
          'space.jpg',
          'image/jpeg'
        );
        expect(response.body).toHaveProperty('uploadUrl');
      });

      it('returns 400 when fileName is missing', async () => {
        const response = await request(app)
          .get(`/api/v1/marketplace/listings/${testData.slot.id}/photos/upload-url`)
          .set('Authorization', `Bearer ${authTokens.host}`);

        expect(response.status).toBe(400);
        expect(response.body.error).toBe('fileName is required');
        expect(mediaService.generateListingPhotoUploadUrl).not.toHaveBeenCalled();
      });

      it('returns 403 when the authenticated user does not own the listing', async () => {
        const response = await request(app)
          .get(`/api/v1/marketplace/listings/${testData.slot.id}/photos/upload-url`)
          .query({ fileName: 'space.jpg' })
          .set('Authorization', `Bearer ${authTokens.driver}`);

        expect(response.status).toBe(403);
        expect(mediaService.generateListingPhotoUploadUrl).not.toHaveBeenCalled();
      });
    });

    describe('POST /api/v1/marketplace/listings/:id/photos/confirm', () => {
      it('uses the route listing id and body fileName to confirm upload', async () => {
        const response = await request(app)
          .post(`/api/v1/marketplace/listings/${testData.slot.id}/photos/confirm`)
          .set('Authorization', `Bearer ${authTokens.host}`)
          .send({
            listingId: 99999,
            fileName: 'listings/1/original_123.jpg',
          });

        expect(response.status).toBe(200);
        expect(mediaService.processListingPhoto).toHaveBeenCalledWith(
          'listings/1/original_123.jpg',
          testData.slot.id
        );
        expect(response.body).toHaveProperty('original');
      });

      it('returns 400 when fileName is missing', async () => {
        const response = await request(app)
          .post(`/api/v1/marketplace/listings/${testData.slot.id}/photos/confirm`)
          .set('Authorization', `Bearer ${authTokens.host}`)
          .send({ listingId: testData.slot.id });

        expect(response.status).toBe(400);
        expect(response.body.error).toBe('fileName is required');
        expect(mediaService.processListingPhoto).not.toHaveBeenCalled();
      });

      it('returns 403 when the authenticated user does not own the listing', async () => {
        const response = await request(app)
          .post(`/api/v1/marketplace/listings/${testData.slot.id}/photos/confirm`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({ fileName: 'listings/1/original_123.jpg' });

        expect(response.status).toBe(403);
        expect(mediaService.processListingPhoto).not.toHaveBeenCalled();
      });
    });
  });

  describe('PATCH /api/v1/marketplace/listings/:id/toggle', () => {
    it('sets a listing inactive when isActive is false', async () => {
      const response = await request(app)
        .patch(`/api/v1/marketplace/listings/${testData.slot.id}/toggle`)
        .set('Authorization', `Bearer ${authTokens.host}`)
        .send({ isActive: false });

      expect(response.status).toBe(200);
      expect(response.body.listing.isActive).toBe(false);
      expect(response.body.listing.availability).toBe(false);

      const updatedSlot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id },
      });
      expect(updatedSlot.isActive).toBe(false);
    });

    it('sets a listing active when isActive is true', async () => {
      await prisma.parkingSlot.update({
        where: { id: testData.slot.id },
        data: { isActive: false },
      });

      const response = await request(app)
        .patch(`/api/v1/marketplace/listings/${testData.slot.id}/toggle`)
        .set('Authorization', `Bearer ${authTokens.host}`)
        .send({ isActive: true });

      expect(response.status).toBe(200);
      expect(response.body.listing.isActive).toBe(true);
      expect(response.body.listing.availability).toBe(true);
    });

    it('flips the current active state when isActive is omitted', async () => {
      const response = await request(app)
        .patch(`/api/v1/marketplace/listings/${testData.slot.id}/toggle`)
        .set('Authorization', `Bearer ${authTokens.host}`)
        .send({});

      expect(response.status).toBe(200);
      expect(response.body.listing.isActive).toBe(false);
      expect(response.body.listing.availability).toBe(false);
    });

    it('returns 400 when isActive is not boolean', async () => {
      const response = await request(app)
        .patch(`/api/v1/marketplace/listings/${testData.slot.id}/toggle`)
        .set('Authorization', `Bearer ${authTokens.host}`)
        .send({ isActive: 'false' });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('isActive must be a boolean');
    });
  });

  describe('GET /api/v1/marketplace/search', () => {
    it('should return available listings', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/search')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('data');
      expect(response.body).toHaveProperty('pagination');
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    it('allows anonymous date search, excludes overlapping reservations, and includes free intervals on reserved slots', async () => {
      const bookedStart = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
      bookedStart.setUTCHours(12, 0, 0, 0);
      const bookedEnd = new Date(bookedStart.getTime() + 60 * 60 * 1000);
      await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: bookedStart,
          endTime: bookedEnd,
          price: 50,
          platformFee: 2.5,
          hostEarnings: 47.5,
          status: 'confirmed',
        },
      });
      await prisma.parkingSlot.update({ where: { id: testData.slot.id }, data: { status: 'reserved' } });

      const overlapping = await request(app).get('/api/v1/marketplace/search').query({
        availableFrom: new Date(bookedStart.getTime() + 30 * 60 * 1000).toISOString(),
        availableTo: new Date(bookedEnd.getTime() + 30 * 60 * 1000).toISOString(),
      });
      const adjacent = await request(app).get('/api/v1/marketplace/search').query({
        availableFrom: bookedEnd.toISOString(),
        availableTo: new Date(bookedEnd.getTime() + 60 * 60 * 1000).toISOString(),
      });

      expect(overlapping.status).toBe(200);
      expect(overlapping.body.data.some((listing) => listing.id === testData.slot.id)).toBe(false);
      expect(adjacent.status).toBe(200);
      expect(adjacent.body.data.some((listing) => listing.id === testData.slot.id)).toBe(true);
    });

    it('should filter by location and radius', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/search?lat=14.5312&lon=120.9844&radius=10')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(response.body.data).toBeDefined();
      // Should include distance field when location provided
      if (response.body.data.length > 0) {
        expect(response.body.data[0]).toHaveProperty('distance');
      }
    });

    it('filters listings to the supplied viewport before returning results', async () => {
      const response = await request(app).get('/api/v1/marketplace/search').query({
        south: 14.531, west: 120.984, north: 14.533, east: 120.986,
      });

      expect(response.status).toBe(200);
      expect(response.body.data.some((listing) => listing.id === testData.slot.id)).toBe(true);
      expect(response.body.data.every((listing) => listing.lat >= 14.531 && listing.lat <= 14.533 && listing.lon >= 120.984 && listing.lon <= 120.986)).toBe(true);
    });

    it.each([
      [{ south: 14.5, west: 120.9, north: 14.6 }],
      [{ south: 14.6, west: 120.9, north: 14.5, east: 121 }],
      [{ south: -91, west: 120, north: 14, east: 121 }],
    ])('rejects incomplete or invalid viewport bounds: %o', async (bounds) => {
      const response = await request(app).get('/api/v1/marketplace/search').query(bounds);
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
    });

    it('does not expand an empty viewport search', async () => {
      const response = await request(app).get('/api/v1/marketplace/search').query({
        south: -1, west: -1, north: 1, east: 1,
      });
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual([]);
    });

    it('should filter by price range', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/search?minPrice=40&maxPrice=60')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      response.body.data.forEach((listing) => {
        expect(listing.price).toBeGreaterThanOrEqual(40);
        expect(listing.price).toBeLessThanOrEqual(60);
      });
    });

    it('should filter by slot type', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/search?slotType=roadside_qr')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      response.body.data.forEach((listing) => {
        expect(listing.slotType).toBe('roadside_qr');
      });
    });

    it('should filter by amenities', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/search?amenities=covered,security')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      response.body.data.forEach((listing) => {
        const amenities = listing.amenities;
        expect(amenities).toContain('covered');
        expect(amenities).toContain('security');
      });
    });

    it('should parse JSON fields correctly', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/search')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      if (response.body.data.length > 0) {
        const firstListing = response.body.data[0];
        expect(Array.isArray(firstListing.amenities)).toBe(true);
        expect(Array.isArray(firstListing.photos)).toBe(true);
      }
    });
  });

  describe('POST /api/v1/marketplace/bookings', () => {
    it('should create a booking with correct pricing', async () => {
      const startTime = new Date(Date.now() + 3600000); // 1 hour from now
      const endTime = new Date(Date.now() + 7200000); // 2 hours from now

      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          vehicleId: testData.vehicle.id,
        });

      expect(response.status).toBe(201);
      expect(response.body.booking).toHaveProperty('id');
      expect(response.body.booking.price).toBe(50); // 1 hour * 50
      expect(response.body.booking.platformFee).toBe(2.5); // 5% of 50
      expect(response.body.booking.hostEarnings).toBe(47.5); // 50 - 2.5
      expect(response.body.booking.status).toBe('pending');
      expect(response.body.booking.userId).toBe(testData.users.driver.id);
    });

    it('should fail when slot is not available', async () => {
      // First, update slot to occupied
      await prisma.parkingSlot.update({
        where: { id: testData.slot.id },
        data: { status: 'occupied' },
      });

      const startTime = new Date(Date.now() + 3600000);
      const endTime = new Date(Date.now() + 7200000);

      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          vehicleId: testData.vehicle.id,
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('not available');

      // Reset slot status
      await prisma.parkingSlot.update({
        where: { id: testData.slot.id },
        data: { status: 'available' },
      });
    });

    it('should fail for non-existent slot', async () => {
      const startTime = new Date(Date.now() + 3600000);
      const endTime = new Date(Date.now() + 7200000);

      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: 99999,
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          vehicleId: testData.vehicle.id,
        });

      expect(response.status).toBe(404);
    });

    it('should update slot status to reserved', async () => {
      const startTime = new Date(Date.now() + 3600000);
      const endTime = new Date(Date.now() + 7200000);

      await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          vehicleId: testData.vehicle.id,
        });

      const slot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id },
      });

      expect(slot.status).toBe('reserved');

      // Reset for other tests
      await prisma.parkingSlot.update({
        where: { id: testData.slot.id },
        data: { status: 'available' },
      });
      await prisma.booking.deleteMany({
        where: { slotId: testData.slot.id },
      });
    });
  });

  describe('POST /api/v1/marketplace/bookings/:id/dev-confirm', () => {
    const makePendingBooking = async (overrides = {}) => {
      await prisma.parkingSlot.update({ where: { id: testData.slot.id }, data: { status: 'available' } });
      return prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
          endTime: new Date(Date.now() + 25 * 60 * 60 * 1000),
          price: 50,
          platformFee: 2.5,
          hostEarnings: 47.5,
          status: 'pending',
          ...overrides,
        },
      });
    };

    afterEach(async () => {
      await prisma.payment.deleteMany({ where: { booking: { slotId: testData.slot.id } } });
      await prisma.booking.deleteMany({ where: { slotId: testData.slot.id } });
      await prisma.parkingSlot.update({ where: { id: testData.slot.id }, data: { status: 'available' } });
    });

    it('confirms an owned pending booking and reserves its slot without payment or cash notification', async () => {
      const booking = await makePendingBooking();
      const paymentCount = await prisma.payment.count({ where: { bookingId: booking.id } });
      const notificationCount = await prisma.notification.count({ where: { userId: testData.users.host.id } });

      const response = await request(developmentApp)
        .post(`/api/v1/marketplace/bookings/${booking.id}/dev-confirm`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(response.body.booking.status).toBe('confirmed');
      expect((await prisma.parkingSlot.findUnique({ where: { id: testData.slot.id } })).status).toBe('reserved');
      expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(paymentCount);
      expect(await prisma.notification.count({ where: { userId: testData.users.host.id } })).toBe(notificationCount);
    });

    it('rejects a booking owned by another user', async () => {
      const booking = await makePendingBooking();
      const response = await request(developmentApp)
        .post(`/api/v1/marketplace/bookings/${booking.id}/dev-confirm`)
        .set('Authorization', `Bearer ${authTokens.host}`);
      expect(response.status).toBe(403);
    });

    it('returns not found and rejects non-pending bookings', async () => {
      const missing = await request(developmentApp)
        .post('/api/v1/marketplace/bookings/999999/dev-confirm')
        .set('Authorization', `Bearer ${authTokens.driver}`);
      expect(missing.status).toBe(404);

      const booking = await makePendingBooking({ status: 'confirmed' });
      const nonPending = await request(developmentApp)
        .post(`/api/v1/marketplace/bookings/${booking.id}/dev-confirm`)
        .set('Authorization', `Bearer ${authTokens.driver}`);
      expect(nonPending.status).toBe(400);
    });

    it('is not registered outside development mode', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/bookings/1/dev-confirm')
        .set('Authorization', `Bearer ${authTokens.driver}`);
      expect(response.status).toBe(404);
    });
  });

  describe('POST /api/v1/marketplace/bookings - Rental Modes', () => {
    it('should create fixed duration booking with endTime', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          endTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
          rentalMode: 'fixed',
          vehicleId: testData.vehicle.id,
        });

      expect(response.status).toBe(201);
      expect(response.body.booking.rentalMode).toBe('fixed');
      expect(response.body.booking.endTime).toBeTruthy();
      expect(response.body.booking.maxDuration).toBeNull();
      expect(response.body.booking.authAmount).toBeNull();
    });

    it('should create open time booking without endTime', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          rentalMode: 'open',
          maxDuration: 12,
          vehicleId: testData.vehicle.id,
        });

      expect(response.status).toBe(201);
      expect(response.body.booking.rentalMode).toBe('open');
      expect(response.body.booking.endTime).toBeNull();
      expect(response.body.booking.maxDuration).toBe(12);
      expect(response.body.booking.authAmount).toBe(900);
      expect(response.body.booking.platformFee).toBe(0);
      expect(response.body.booking.authAmount).toBe(50 * 12 * 1.5);
    });

    it('stores an owned vehicle on the booking', async () => {
      const vehicle = await prisma.vehicle.create({ data: {
        userId: testData.users.driver.id, make: 'Toyota', model: 'Vios', year: 2023,
        color: 'Silver', licensePlate: 'WEB-123',
      } });
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          endTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          vehicleId: vehicle.id,
        });

      expect(response.status).toBe(201);
      expect(response.body.booking.vehicleId).toBe(vehicle.id);
      expect(response.body.booking.vehicle.licensePlate).toBe('WEB-123');
    });

    it('rejects a vehicle owned by another account', async () => {
      const vehicle = await prisma.vehicle.create({ data: {
        userId: testData.users.host.id, make: 'Honda', model: 'City', year: 2022,
        color: 'Blue', licensePlate: 'HOST-22',
      } });
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          endTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          vehicleId: vehicle.id,
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('active vehicle');
    });

    it('rejects open-time bookings longer than twelve hours', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          rentalMode: 'open',
          maxDuration: 13,
        });

      expect(response.status).toBe(400);
      expect(response.body.details).toEqual(expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('12 hours') })
      ]));
    });

    it('should require endTime for fixed rental mode', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          rentalMode: 'fixed',
          vehicleId: testData.vehicle.id,
          // Missing endTime
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('endTime is required');
    });

    it('should require maxDuration for open rental mode', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          rentalMode: 'open',
          vehicleId: testData.vehicle.id,
          // Missing maxDuration
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('maxDuration is required');
    });

    it('should validate rental mode value', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          endTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
          rentalMode: 'invalid'
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
    });
  });

  describe('POST /api/v1/marketplace/qr/checkin', () => {
    let qrCode;

    beforeEach(async () => {
      // Get QR code from slot
      const slot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id },
      });
      qrCode = slot.qrCode;

      // Extract QR data (format: data:image/png;base64,...)
      // We need to generate valid QR data
      const { generateQRCodeData } = require('../services/qrcode');
      qrCode = await generateQRCodeData(testData.slot.id.toString());
    });

    it('should check in successfully with valid QR code', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/qr/checkin')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          qrData: qrCode,
          userLat: testData.slot.lat,
          userLon: testData.slot.lon,
        });

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('session');
      expect(response.body.session.userId).toBe(testData.users.driver.id);
      expect(response.body.session.slotId).toBe(testData.slot.id);
      expect(response.body.session.status).toBe('active');
    });

    it('should fail with invalid QR code format', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/qr/checkin')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          qrData: 'INVALID:QR:CODE',
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
      expect(response.body.details).toBeDefined();
      expect(response.body.details[0].message).toContain('Invalid QR code format');
    });

    it('should update slot status to occupied', async () => {
      await request(app)
        .post('/api/v1/marketplace/qr/checkin')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          qrData: qrCode,
          userLat: testData.slot.lat,
          userLon: testData.slot.lon,
        });

      const slot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id },
      });

      expect(slot.status).toBe('occupied');
    });

    it('requires a confirmed fixed booking within its check-in window', async () => {
      const booking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000),
          endTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
          price: 50,
          hostEarnings: 47.5,
          status: 'pending',
          rentalMode: 'fixed',
        },
      });
      const checkIn = () => request(app)
        .post('/api/v1/marketplace/qr/checkin')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({ qrData: qrCode, bookingId: booking.id, userLat: testData.slot.lat, userLon: testData.slot.lon });

      const pending = await checkIn();
      expect(pending.status).toBe(400);
      expect(pending.body.error).toContain('must be confirmed');

      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'confirmed' } });
      const early = await checkIn();
      expect(early.status).toBe(400);
      expect(early.body.error).toContain('15 minutes');

      await prisma.booking.update({
        where: { id: booking.id },
        data: { startTime: new Date(Date.now() - 2 * 60 * 60 * 1000), endTime: new Date(Date.now() - 1000) },
      });
      const ended = await checkIn();
      expect(ended.status).toBe(400);
      expect(ended.body.error).toContain('has ended');

      await prisma.booking.update({
        where: { id: booking.id },
        data: { startTime: new Date(Date.now() - 5 * 60 * 1000), endTime: new Date(Date.now() + 60 * 60 * 1000) },
      });
      const eligible = await checkIn();
      expect(eligible.status).toBe(200);
    });
  });

  describe('POST /api/v1/marketplace/qr/checkout', () => {
    let sessionId;
    let qrData;

    beforeEach(async () => {
      // Create an active session first
      const { generateQRCodeData } = require('../services/qrcode');
      qrData = await generateQRCodeData(testData.slot.id.toString());

      const checkinResponse = await request(app)
        .post('/api/v1/marketplace/qr/checkin')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          qrData,
          userLat: testData.slot.lat,
          userLon: testData.slot.lon,
        });

      sessionId = checkinResponse.body.session.id;
    });

    it('should checkout successfully and calculate payment', async () => {
      // Wait a bit to have some duration
      await new Promise((resolve) => setTimeout(resolve, 1000));

      const response = await request(app)
        .post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          sessionId,
          qrData,
        });

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('totalAmount');
      expect(response.body).toHaveProperty('durationMinutes');
      expect(response.body).toHaveProperty('payment');
      expect(response.body.session.status).toBe('completed');
      expect(response.body.totalAmount).toBeGreaterThan(0);
    });

    it('should fail for non-existent session', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          sessionId: 99999,
          qrData,
        });

      expect(response.status).toBe(404);
    });

    it('requires signed QR data for a session ID checkout', async () => {
      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`).send({ sessionId });
      expect(response.status).toBe(400);
      expect((await prisma.parkingSession.findUnique({ where: { id: sessionId } })).status).toBe('active');
    });

    it('should fail if session belongs to different user', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.host}`)
        .send({
          sessionId,
          qrData,
        });

      expect(response.status).toBe(403);
    });

    it('should update slot status to available after checkout', async () => {
      await request(app)
        .post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          sessionId,
          qrData,
        });

      const slot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id },
      });

      expect(slot.status).toBe('available');
    });

    const createBookingSession = async () => {
      const booking = await prisma.booking.create({ data: {
        slotId: testData.slot.id, userId: testData.users.driver.id,
        vehicleId: testData.vehicle.id, startTime: new Date(Date.now() - 3600000),
        endTime: new Date(Date.now() + 3600000), status: 'active', rentalMode: 'open',
        price: 50, platformFee: 2.5, hostEarnings: 47.5,
        authId: `checkout-auth-${Date.now()}`, authAmount: 500,
      } });
      await prisma.parkingSession.update({ where: { id: sessionId }, data: { bookingId: booking.id } });
      return booking;
    };

    it('checks out an active session by booking ID and verified QR', async () => {
      const booking = await createBookingSession();
      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`).send({ bookingId: booking.id, qrData });
      expect(response.status).toBe(200);
      expect(response.body.session.id).toBe(sessionId);
      expect(paymongoService.capturePaymentIntent).toHaveBeenCalledTimes(1);
    });

    it('reconciles a captured authorization after an uncertain capture response', async () => {
      const booking = await createBookingSession();
      const payment = await prisma.payment.create({ data: {
        userId: booking.userId, bookingId: booking.id, amount: 500,
        paymentMethod: 'card', status: 'authorized', transactionId: booking.authId,
      } });
      paymongoService.capturePaymentIntent.mockResolvedValueOnce({ success: false, error: { message: 'timeout' } });
      paymongoService.__mockPaymentDetails.set(booking.authId, {
        status: 'succeeded',
        payments: [{ id: 'pay_recovered', attributes: {
          status: 'paid', currency: 'PHP', amount: 5250, payment_intent_id: booking.authId,
        } }],
      });

      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`).send({ bookingId: booking.id, qrData });
      expect(response.status).toBe(200);
      expect(response.body.payment).toMatchObject({ id: payment.id, status: 'completed', amount: 52.5, providerPaymentId: 'pay_recovered' });
      expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
    });

    it('restores a seed checkout from a paid authorization without capturing again', async () => {
      const booking = await createBookingSession();
      await prisma.payment.create({ data: {
        userId: booking.userId, bookingId: booking.id, amount: 500,
        paymentMethod: 'card', status: 'authorized', transactionId: booking.authId,
      } });
      paymongoService.__mockPaymentDetails.set(booking.authId, {
        status: 'succeeded',
        payments: [{ id: 'pay_seed_prior', attributes: {
          status: 'paid', currency: 'PHP', amount: 5250, payment_intent_id: booking.authId,
        } }],
      });
      const previous = process.env.APP_ENV;
      process.env.APP_ENV = 'development';
      try {
        const response = await request(app).post('/api/v1/marketplace/qr/checkout')
          .set('Authorization', `Bearer ${authTokens.driver}`).send({ bookingId: booking.id, qrData });
        expect(response.status).toBe(200);
        expect(response.body.payment).toMatchObject({ status: 'completed', amount: 52.5, providerPaymentId: 'pay_seed_prior' });
        expect(paymongoService.capturePaymentIntent).not.toHaveBeenCalled();
      } finally {
        if (previous === undefined) delete process.env.APP_ENV;
        else process.env.APP_ENV = previous;
      }
    });

    it('reuses the persisted seed quote after elapsed time changes the calculated rental price', async () => {
      const booking = await createBookingSession();
      const payment = await prisma.payment.create({ data: {
        userId: booking.userId, bookingId: booking.id, amount: 500,
        paymentMethod: 'card', status: 'authorized', transactionId: booking.authId,
      } });
      paymongoService.__mockPaymentDetails.set(booking.authId, { status: 'awaiting_capture' });
      paymongoService.capturePaymentIntent.mockResolvedValueOnce({ success: false, error: { message: 'timeout' } });
      const previous = process.env.APP_ENV;
      process.env.APP_ENV = 'development';
      jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'performance'] });
      const checkout = () => request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`).send({ bookingId: booking.id, qrData });
      try {
        expect((await checkout()).status).toBe(500);
        const quote = await prisma.payment.findUnique({ where: { id: payment.id } });
        expect(quote.checkoutCaptureAmount).toBeGreaterThan(0);
        jest.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
        paymongoService.capturePaymentIntent.mockResolvedValueOnce({ success: true, paymentIntent: {
          id: booking.authId, attributes: { status: 'succeeded', payments: [{ id: 'pay_quoted', attributes: {
            status: 'paid', currency: 'PHP', amount: Math.round(quote.checkoutCaptureAmount * 100), payment_intent_id: booking.authId,
          } }] },
        } });
        const response = await checkout();
        expect(response.status).toBe(200);
        expect(paymongoService.capturePaymentIntent).toHaveBeenNthCalledWith(1, booking.authId, quote.checkoutCaptureAmount);
        expect(paymongoService.capturePaymentIntent).toHaveBeenNthCalledWith(2, booking.authId, quote.checkoutCaptureAmount);
        expect(response.body.session.checkOutTime).toBe(quote.checkoutCaptureRequestedAt.toISOString());
        expect(response.body.payment).toMatchObject({ amount: quote.checkoutCaptureAmount, capturedParkingAmount: quote.checkoutParkingDue });
      } finally {
        jest.useRealTimers();
        if (previous === undefined) delete process.env.APP_ENV;
        else process.env.APP_ENV = previous;
      }
    });

    it.each([
      ['wrong space', async () => require('../services/qrcode').generateQRCodeData(String(testData.slot.id + 1)), 'QR code does not match this parking space'],
      ['invalid signature', async () => `PARKPAL:${testData.slot.id}:${Date.now()}:deadbeef`, 'QR code verification failed'],
    ])('rejects %s before payment or session update', async (_label, makeQr, error) => {
      const booking = await createBookingSession();
      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({ bookingId: booking.id, qrData: await makeQr() });
      expect(response.status).toBe(400);
      expect(response.body.error).toBe(error);
      expect(paymongoService.capturePaymentIntent).not.toHaveBeenCalled();
      expect((await prisma.parkingSession.findUnique({ where: { id: sessionId } })).status).toBe('active');
      expect((await prisma.booking.findUnique({ where: { id: booking.id } })).status).toBe('active');
    });

    it('rejects a booking without an active session', async () => {
      const booking = await createBookingSession();
      await prisma.parkingSession.update({ where: { id: sessionId }, data: { status: 'completed' } });
      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`).send({ bookingId: booking.id, qrData });
      expect(response.status).toBe(404);
      expect(response.body.error).toBe('No active session found for this booking');
      expect(paymongoService.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it('rejects a booking with no session', async () => {
      const booking = await createBookingSession();
      await prisma.parkingSession.update({ where: { id: sessionId }, data: { bookingId: null } });
      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`).send({ bookingId: booking.id, qrData });
      expect(response.status).toBe(404);
      expect(paymongoService.capturePaymentIntent).not.toHaveBeenCalled();
    });

    it('rejects a wrong QR on the existing session ID path', async () => {
      const wrongQr = await require('../services/qrcode').generateQRCodeData(String(testData.slot.id + 1));
      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.driver}`).send({ sessionId, qrData: wrongQr });
      expect(response.status).toBe(400);
      expect((await prisma.parkingSession.findUnique({ where: { id: sessionId } })).status).toBe('active');
    });

    it('rejects checkout of another driver’s booking', async () => {
      const booking = await createBookingSession();
      const response = await request(app).post('/api/v1/marketplace/qr/checkout')
        .set('Authorization', `Bearer ${authTokens.host}`).send({ bookingId: booking.id, qrData });
      expect(response.status).toBe(403);
      expect(paymongoService.capturePaymentIntent).not.toHaveBeenCalled();
      expect((await prisma.parkingSession.findUnique({ where: { id: sessionId } })).status).toBe('active');
    });
  });

  describe('PATCH /api/v1/marketplace/bookings/:id/cancel - Updated Cancellation', () => {
    let bookingToCancel;

    beforeEach(async () => {
      // Create a booking that can be cancelled (starts in 2 hours)
      bookingToCancel = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() + 2 * 60 * 60 * 1000), // 2 hours from now
          endTime: new Date(Date.now() + 4 * 60 * 60 * 1000),
          rentalMode: 'fixed',
          status: 'confirmed',
          price: 100,
          platformFee: 5,
          hostEarnings: 95
        }
      });
    });

    it('should cancel booking before deadline', async () => {
      const response = await request(app)
        .patch(`/api/v1/marketplace/bookings/${bookingToCancel.id}/cancel`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      expect(response.body.booking.status).toBe('cancelled');
      expect(response.body.booking.cancelledAt).toBeTruthy();
    });

    it('should not cancel booking within 30 minutes of start', async () => {
      // Update booking to start in 20 minutes
      await prisma.booking.update({
        where: { id: bookingToCancel.id },
        data: {
          startTime: new Date(Date.now() + 20 * 60 * 1000),
          endTime: new Date(Date.now() + 2 * 60 * 60 * 1000)
        }
      });

      const response = await request(app)
        .patch(`/api/v1/marketplace/bookings/${bookingToCancel.id}/cancel`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('within 30 minutes');
      expect(response.body.code).toBe('CANCELLATION_DEADLINE_PASSED');
    });

    it('should not cancel active booking', async () => {
      await prisma.booking.update({
        where: { id: bookingToCancel.id },
        data: { status: 'active' }
      });

      const response = await request(app)
        .patch(`/api/v1/marketplace/bookings/${bookingToCancel.id}/cancel`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('active booking');
      expect(response.body.code).toBe('BOOKING_ALREADY_ACTIVE');
    });

    it('should not cancel completed booking', async () => {
      await prisma.booking.update({
        where: { id: bookingToCancel.id },
        data: { status: 'completed' }
      });

      const response = await request(app)
        .patch(`/api/v1/marketplace/bookings/${bookingToCancel.id}/cancel`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('BOOKING_COMPLETED');
    });

    it('should not cancel already cancelled booking', async () => {
      await prisma.booking.update({
        where: { id: bookingToCancel.id },
        data: { status: 'cancelled', cancelledAt: new Date() }
      });

      const response = await request(app)
        .patch(`/api/v1/marketplace/bookings/${bookingToCancel.id}/cancel`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('ALREADY_CANCELLED');
    });

    it('should not cancel booking that has already started', async () => {
      // Update booking to have started 10 minutes ago
      await prisma.booking.update({
        where: { id: bookingToCancel.id },
        data: {
          startTime: new Date(Date.now() - 10 * 60 * 1000),
          endTime: new Date(Date.now() + 60 * 60 * 1000)
        }
      });

      const response = await request(app)
        .patch(`/api/v1/marketplace/bookings/${bookingToCancel.id}/cancel`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CANCELLATION_DEADLINE_PASSED');
    });
  });

  describe('Booking Extension Tests', () => {
    let extendableBooking;

    beforeEach(async () => {
      // Create a fixed duration booking that can be extended
      extendableBooking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() + 60 * 60 * 1000), // 1 hour from now
          endTime: new Date(Date.now() + 3 * 60 * 60 * 1000), // 3 hours from now
          originalEndTime: null,
          rentalMode: 'fixed',
          status: 'confirmed',
          price: 150,
          platformFee: 7.5,
          hostEarnings: 142.5,
          extensionCount: 0,
          totalExtensionHrs: 0
        }
      });
    });

    const createExtensionPayment = async (hours, transactionId) => {
      const base = testData.slot.price * hours;
      const amount = Number((base + 10 + base * 0.05).toFixed(2));
      await prisma.payment.create({ data: {
        userId: testData.users.driver.id, bookingId: extendableBooking.id, amount,
        paymentMethod: 'card', status: 'completed', purpose: 'extension', extensionHours: hours,
        transactionId,
      } });
      paymongoService.__mockPaymentDetails.set(transactionId, { status: 'succeeded', amount: Math.round(amount * 100), currency: 'PHP', payments: [{ id: `pay_${transactionId}`, attributes: { status: 'paid' } }] });
    };

    describe('GET /api/v1/marketplace/bookings/:id/extension-availability', () => {
      it('should check extension availability successfully', async () => {
        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 })
          .set('Authorization', `Bearer ${authTokens.driver}`);

        expect(response.status).toBe(200);
        expect(response.body).toHaveProperty('available');
        expect(response.body).toHaveProperty('currentEndTime');
        expect(response.body).toHaveProperty('requestedEndTime');
        expect(response.body).toHaveProperty('extensionHours', 2);
        expect(response.body).toHaveProperty('pricing');
        expect(response.body.pricing).toHaveProperty('extensionCost');
        expect(response.body.pricing).toHaveProperty('serviceFee', 10);
        expect(response.body.pricing).toHaveProperty('tax');
        expect(response.body.pricing).toHaveProperty('total');
      });

      it('should detect conflicting bookings', async () => {
        // Create a conflicting booking
        await prisma.booking.create({
          data: {
            slotId: testData.slot.id,
            userId: testData.users.host.id, // Different user
            startTime: new Date(Date.now() + 4 * 60 * 60 * 1000), // 4 hours from now
            endTime: new Date(Date.now() + 6 * 60 * 60 * 1000),
            rentalMode: 'fixed',
            status: 'confirmed',
            price: 100,
            platformFee: 5,
            hostEarnings: 95
          }
        });

        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 }) // Would extend past conflicting booking
          .set('Authorization', `Bearer ${authTokens.driver}`);

        expect(response.status).toBe(200);
        expect(response.body.available).toBe(false);
        expect(response.body.conflictingBooking).toBeTruthy();
        expect(response.body.conflictingBooking.startTime).toBeTruthy();
      });

      it('should not allow extension for open rental mode', async () => {
        // Update booking to open mode
        await prisma.booking.update({
          where: { id: extendableBooking.id },
          data: { rentalMode: 'open', endTime: null, maxDuration: 12 }
        });

        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 })
          .set('Authorization', `Bearer ${authTokens.driver}`);

        expect(response.status).toBe(400);
        expect(response.body.error).toContain('Only fixed duration bookings can be extended');
        expect(response.body.code).toBe('INVALID_RENTAL_MODE');
      });

      it('should not allow extension for completed booking', async () => {
        await prisma.booking.update({
          where: { id: extendableBooking.id },
          data: { status: 'completed' }
        });

        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 })
          .set('Authorization', `Bearer ${authTokens.driver}`);

        expect(response.status).toBe(400);
        expect(response.body.code).toBe('BOOKING_COMPLETED');
      });

      it('should not allow extension for cancelled booking', async () => {
        await prisma.booking.update({
          where: { id: extendableBooking.id },
          data: { status: 'cancelled', cancelledAt: new Date() }
        });

        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 })
          .set('Authorization', `Bearer ${authTokens.driver}`);

        expect(response.status).toBe(400);
        expect(response.body.code).toBe('BOOKING_CANCELLED');
      });

      it('should not allow extension for booking that has ended', async () => {
        // Update booking to have ended 1 hour ago
        await prisma.booking.update({
          where: { id: extendableBooking.id },
          data: {
            startTime: new Date(Date.now() - 3 * 60 * 60 * 1000),
            endTime: new Date(Date.now() - 60 * 60 * 1000)
          }
        });

        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 })
          .set('Authorization', `Bearer ${authTokens.driver}`);

        expect(response.status).toBe(400);
        expect(response.body.error).toContain('already ended');
        expect(response.body.code).toBe('BOOKING_ENDED');
      });

      it('should require authentication', async () => {
        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 });

        expect(response.status).toBe(401);
      });

      it('should verify booking ownership', async () => {
        const response = await request(app)
          .get(`/api/v1/marketplace/bookings/${extendableBooking.id}/extension-availability`)
          .query({ hours: 2 })
          .set('Authorization', `Bearer ${authTokens.host}`); // Different user

        expect(response.status).toBe(403);
        expect(response.body.error).toBe('Unauthorized');
      });
    });

    describe('POST /api/v1/marketplace/bookings/:id/extend', () => {
      it('rejects an extension when the provider amount differs from the stored quote', async () => {
        await createExtensionPayment(2, 'mismatched_extension_payment');
        paymongoService.__mockPaymentDetails.get('mismatched_extension_payment').amount += 1;
        const response = await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({ hours: 2, paymentIntentId: 'mismatched_extension_payment' });
        expect(response.status).toBe(409);
        expect(response.body.error).toContain('matching extension payment');
      });

      it('should extend booking successfully', async () => {
        await createExtensionPayment(2, 'test_payment_intent_123');
        const response = await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            hours: 2,
            paymentIntentId: 'test_payment_intent_123'
          });

        expect(response.status).toBe(200);
        expect(response.body.message).toContain('extended successfully');
        expect(response.body.booking.extensionCount).toBe(1);
        expect(response.body.booking.totalExtensionHrs).toBe(2);
        expect(response.body.booking.lastExtendedAt).toBeTruthy();
        expect(response.body.booking.originalEndTime).toBeTruthy();
        expect(response.body.extension.hours).toBe(2);
        expect(response.body.extension.newEndTime).toBeTruthy();

        // Verify the previously completed extension payment remains linked.
        const payment = await prisma.payment.findFirst({
          where: {
            bookingId: extendableBooking.id,
            purpose: 'extension'
          }
        });
        expect(payment).toBeTruthy();
        expect(payment.status).toBe('completed');
        expect(payment.transactionId).toBe('test_payment_intent_123');
      });

      it('should track multiple extensions', async () => {
        await createExtensionPayment(1, 'test_payment_1');
        // First extension
        await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            hours: 1,
            paymentIntentId: 'test_payment_1'
          });

        // Second extension
        await createExtensionPayment(2, 'test_payment_2');
        const response = await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            hours: 2,
            paymentIntentId: 'test_payment_2'
          });

        expect(response.status).toBe(200);
        expect(response.body.booking.extensionCount).toBe(2);
        expect(response.body.booking.totalExtensionHrs).toBe(3); // 1 + 2
      });

      it('should validate hours range (1-4)', async () => {
        const response = await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            hours: 5, // Too many
            paymentIntentId: 'test_payment_intent_123'
          });

        expect(response.status).toBe(400);
        expect(response.body.error).toContain('must be between 1 and 4');
      });

      it('should require hours and paymentIntentId', async () => {
        const response = await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            // Missing fields
          });

        expect(response.status).toBe(400);
        expect(response.body.error).toContain('Missing required fields');
      });

      it('should detect race condition (slot becomes unavailable)', async () => {
        await createExtensionPayment(2, 'test_payment_intent_123');
        // Create a conflicting booking between checking and extending
        await prisma.booking.create({
          data: {
            slotId: testData.slot.id,
            userId: testData.users.host.id,
            startTime: new Date(Date.now() + 4 * 60 * 60 * 1000),
            endTime: new Date(Date.now() + 6 * 60 * 60 * 1000),
            rentalMode: 'fixed',
            status: 'confirmed',
            price: 100,
            platformFee: 5,
            hostEarnings: 95
          }
        });

        const response = await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            hours: 2,
            paymentIntentId: 'test_payment_intent_123'
          });

        expect(response.status).toBe(409);
        expect(response.body.error).toContain('no longer available');
        expect(response.body.code).toBe('SLOT_CONFLICT');
        expect(response.body.refundStatus).toBe('succeeded');
        const payment = await prisma.payment.findFirst({ where: { transactionId: 'test_payment_intent_123' } });
        expect(payment).toMatchObject({ providerPaymentId: 'pay_test_payment_intent_123', refundStatus: 'succeeded', refundProviderId: 're_pay_test_payment_intent_123' });
        expect(payment.refundIdempotencyKey).toBeTruthy();
        const duplicate = await request(app).post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({ hours: 2, paymentIntentId: 'test_payment_intent_123' });
        expect(duplicate.status).toBe(409);
        expect(paymongoService.createRefund).toHaveBeenCalledTimes(1);
      });

      it('should notify slot owner of extension', async () => {
        await createExtensionPayment(2, 'test_payment_intent_123');
        await request(app)
          .post(`/api/v1/marketplace/bookings/${extendableBooking.id}/extend`)
          .set('Authorization', `Bearer ${authTokens.driver}`)
          .send({
            hours: 2,
            paymentIntentId: 'test_payment_intent_123'
          });

        // Verify notification created
        const notification = await prisma.notification.findFirst({
          where: {
            userId: testData.users.host.id,
            type: 'booking_extended'
          }
        });
        expect(notification).toBeTruthy();
        expect(notification.title).toContain('Extended');
      });
    });
  });

  describe('POST /api/v1/marketplace/reviews', () => {
    beforeEach(async () => {
      // Clean up reviews before each test
      await prisma.review.deleteMany({
        where: { slotId: testData.slot.id },
      });
      // Reset slot rating
      await prisma.parkingSlot.update({
        where: { id: testData.slot.id },
        data: { rating: 0 },
      });
    });

    it('should create a review and update slot rating', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/reviews')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          rating: 5,
          comment: 'Excellent parking spot!',
        });

      expect(response.status).toBe(201);
      expect(response.body.rating).toBe(5);
      expect(response.body.comment).toBe('Excellent parking spot!');
      expect(response.body.authorId).toBe(testData.users.driver.id);

      // Check that slot rating was updated
      const slot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id },
      });

      expect(slot.rating).toBe(5);
    });

    it('should fail with invalid rating', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/reviews')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          rating: 6, // Invalid: should be 1-5
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
      expect(response.body.details[0].message).toContain('between 1 and 5');
    });

    it('should fail for non-existent slot', async () => {
      const response = await request(app)
        .post('/api/v1/marketplace/reviews')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: 99999,
          rating: 5,
        });

      expect(response.status).toBe(404);
    });

    it('should calculate average rating correctly', async () => {
      // Create another user for second review
      const bcrypt = require('bcrypt');
      const hashedPassword = await bcrypt.hash('testpass123', 10);
      const user2 = await prisma.user.create({
        data: {
          email: 'test-driver2@example.com',
          password: hashedPassword,
          name: 'Test Driver 2',
          role: 'driver',
        },
      });

      const loginResponse = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'test-driver2@example.com',
          password: 'testpass123',
        });

      const token2 = loginResponse.body.token;

      // First review: 5 stars
      await request(app)
        .post('/api/v1/marketplace/reviews')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({
          slotId: testData.slot.id,
          rating: 5,
        });

      // Second review: 3 stars
      await request(app)
        .post('/api/v1/marketplace/reviews')
        .set('Authorization', `Bearer ${token2}`)
        .send({
          slotId: testData.slot.id,
          rating: 3,
        });

      const slot = await prisma.parkingSlot.findUnique({
        where: { id: testData.slot.id },
      });

      // Average should be 4
      expect(slot.rating).toBe(4);
    });
  });

  describe('GET /api/v1/marketplace/host/earnings', () => {
    let booking;

    beforeEach(async () => {
      // Clean up bookings and payments
      await prisma.payment.deleteMany({});
      await prisma.booking.deleteMany({});

      // Create a completed booking
      const startTime = new Date(Date.now() - 7200000); // 2 hours ago
      const endTime = new Date(Date.now() - 3600000); // 1 hour ago

      booking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime,
          endTime,
          price: 50,
          platformFee: 2.5,
          hostEarnings: 47.5,
          status: 'completed',
        },
      });
    });

    it('should return host earnings summary', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/host/earnings')
        .set('Authorization', `Bearer ${authTokens.host}`);

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('summary');
      expect(response.body).toHaveProperty('bookings');
      expect(response.body).toHaveProperty('payouts');

      const { summary } = response.body;
      expect(summary.totalEarnings).toBe(47.5);
      expect(summary.totalBookings).toBe(1);
      expect(summary.platformFeesTotal).toBe(2.5);
    });

    it('should filter by date range', async () => {
      const yesterday = new Date(Date.now() - 86400000);
      const tomorrow = new Date(Date.now() + 86400000);

      const response = await request(app)
        .get('/api/v1/marketplace/host/earnings')
        .query({
          startDate: yesterday.toISOString().split('T')[0],
          endDate: tomorrow.toISOString().split('T')[0],
        })
        .set('Authorization', `Bearer ${authTokens.host}`);

      expect(response.status).toBe(200);
      expect(response.body.summary.totalBookings).toBeGreaterThanOrEqual(1);
    });

    it('should calculate pending payout correctly', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/host/earnings')
        .set('Authorization', `Bearer ${authTokens.host}`);

      expect(response.status).toBe(200);
      const { summary } = response.body;

      // totalEarnings - totalPaidOut = pendingPayout
      expect(summary.pendingPayout).toBe(
        summary.totalEarnings - summary.totalPaidOut
      );
    });

    it('should only show earnings for host-owned slots', async () => {
      // Create another host's slot
      const otherHost = await prisma.user.create({
        data: {
          email: 'other-host@example.com',
          password: await require('bcrypt').hash('testpass123', 10),
          name: 'Other Host',
          role: 'host',
        },
      });

      const otherSlot = await createTestSlot(otherHost.id, testData.zone.id, {
        slotNumber: 'OTHER-001',
      });

      // Create booking for other host's slot
      await prisma.booking.create({
        data: {
          slotId: otherSlot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() - 7200000),
          endTime: new Date(Date.now() - 3600000),
          price: 100,
          platformFee: 5,
          hostEarnings: 95,
          status: 'completed',
        },
      });

      const response = await request(app)
        .get('/api/v1/marketplace/host/earnings')
        .set('Authorization', `Bearer ${authTokens.host}`);

      expect(response.status).toBe(200);
      // Should only include earnings from testData.slot, not otherSlot
      expect(response.body.summary.totalEarnings).toBe(47.5);
    });
  });

  describe('GET /api/v1/marketplace/listings/:id', () => {
    it('should return listing with qrCodeData', async () => {
      const response = await request(app)
        .get(`/api/v1/marketplace/listings/${testData.slot.id}`);

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('id', testData.slot.id);
      expect(response.body).toHaveProperty('qrCodeData');
      expect(response.body.qrCodeData).toMatch(/^PARKPAL:\d+:\d+:[a-f0-9]{8}$/);
    });

    it('should return 404 for non-existent listing', async () => {
      const response = await request(app)
        .get('/api/v1/marketplace/listings/99999');

      expect(response.status).toBe(404);
      expect(response.body.error).toBe('Listing not found');
    });
  });
});

describe('Booking Expiry Status Tests', () => {
  describe('PATCH /api/v1/marketplace/bookings/:id/cancel - After Expiry', () => {
    let expiredBooking;

    beforeEach(async () => {
      expiredBooking = await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() - 2 * 60 * 60 * 1000),
          endTime: new Date(Date.now() - 30 * 60 * 1000),
          rentalMode: 'fixed',
          status: 'expired',
          price: 100,
          platformFee: 5,
          hostEarnings: 95,
          cancellationReason: 'Booking expired - user did not check in'
        }
      });
    });

    it('should not allow cancellation of expired booking', async () => {
      const response = await request(app)
        .patch(`/api/v1/marketplace/bookings/${expiredBooking.id}/cancel`)
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CANCELLATION_DEADLINE_PASSED');
    });
  });

  describe('Expired Booking in My Bookings', () => {
    it('should return expired bookings in API', async () => {
      await prisma.booking.create({
        data: {
          slotId: testData.slot.id,
          userId: testData.users.driver.id,
          startTime: new Date(Date.now() - 3 * 60 * 60 * 1000),
          endTime: new Date(Date.now() - 1 * 60 * 60 * 1000),
          rentalMode: 'fixed',
          status: 'expired',
          price: 100,
          platformFee: 5,
          hostEarnings: 95
        }
      });

      const response = await request(app)
        .get('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`);

      expect(response.status).toBe(200);
      
      const bookings = response.body.data || response.body;
      const expiredBooking = bookings.find(b => b.status === 'expired');
      expect(expiredBooking).toBeTruthy();
      expect(expiredBooking.status).toBe('expired');
    });
  });

  describe('Pause and vehicle overlap safeguards', () => {
    beforeEach(async () => {
      await prisma.payment.deleteMany({ where: { booking: { slotId: testData.slot.id } } });
      await prisma.booking.deleteMany({ where: { slotId: testData.slot.id } });
      await prisma.booking.deleteMany({ where: { vehicleId: testData.vehicle.id } });
      await prisma.parkingSlot.deleteMany({ where: { slotNumber: { in: ['SECOND-VEHICLE', 'RACE-VEHICLE'] } } });
      await prisma.parkingSlot.update({ where: { id: testData.slot.id }, data: { isActive: true, status: 'available' } });
    });
    const interval = () => ({
      startTime: new Date(Date.now() + 2 * 3600000).toISOString(),
      endTime: new Date(Date.now() + 3 * 3600000).toISOString(),
    });
    const book = (slotId, times, vehicleId = testData.vehicle.id) => request(app)
      .post('/api/v1/marketplace/bookings')
      .set('Authorization', `Bearer ${authTokens.driver}`)
      .send({ slotId, vehicleId, ...times });
    const toggle = (isActive) => request(app)
      .patch(`/api/v1/marketplace/listings/${testData.slot.id}/toggle`)
      .set('Authorization', `Bearer ${authTokens.host}`)
      .send({ isActive });

    it.each(['confirmed', 'active'])('blocks Pause for a %s rental', async (status) => {
      const times = interval();
      await prisma.booking.create({ data: { slotId: testData.slot.id, userId: testData.users.driver.id,
        vehicleId: testData.vehicle.id, startTime: new Date(times.startTime), endTime: new Date(times.endTime),
        status, price: 50, platformFee: 2.5, hostEarnings: 47.5 } });
      const response = await toggle(false);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('PAUSE_BLOCKED');
      expect((await prisma.parkingSlot.findUnique({ where: { id: testData.slot.id } })).isActive).toBe(true);
    });

    it.each(['pending', 'completed'])('allows Pause for a %s booking and rejects direct booking on paused listing', async (status) => {
      const times = interval();
      await prisma.booking.create({ data: { slotId: testData.slot.id, userId: testData.users.driver.id,
        vehicleId: testData.vehicle.id, startTime: new Date(times.startTime), endTime: new Date(times.endTime),
        status, price: 50, platformFee: 2.5, hostEarnings: 47.5 } });
      expect((await toggle(false)).status).toBe(200);
      const response = await book(testData.slot.id, times);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('LISTING_PAUSED');
      expect((await toggle(true)).status).toBe(200);
    });

    it('blocks overlapping same-vehicle bookings across spaces and permits touching intervals', async () => {
      const secondSlot = await createTestSlot(testData.users.host.id, testData.zone.id, { slotNumber: 'SECOND-VEHICLE' });
      const times = interval();
      expect((await book(testData.slot.id, times)).status).toBe(201);
      const overlapping = await book(secondSlot.id, times);
      expect(overlapping.status).toBe(409);
      expect(overlapping.body.code).toBe('VEHICLE_CONFLICT');
      const touching = await book(secondSlot.id, { startTime: times.endTime, endTime: new Date(new Date(times.endTime).getTime() + 3600000).toISOString() });
      expect(touching.status).toBe(201);
    });

    it('serializes simultaneous bookings for the same vehicle', async () => {
      const secondSlot = await createTestSlot(testData.users.host.id, testData.zone.id, { slotNumber: 'RACE-VEHICLE' });
      const times = interval();
      const responses = await Promise.all([book(testData.slot.id, times), book(secondSlot.id, times)]);
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    });

    it('treats an open rental as holding its vehicle until it becomes terminal', async () => {
      const secondSlot = await createTestSlot(testData.users.host.id, testData.zone.id, { slotNumber: 'OPEN-VEHICLE' });
      const startTime = new Date(Date.now() + 3600000).toISOString();
      const open = await book(testData.slot.id, { startTime, rentalMode: 'open', maxDuration: 12 });
      expect(open.status).toBe(201);
      const future = { startTime: new Date(Date.now() + 4 * 3600000).toISOString(), endTime: new Date(Date.now() + 5 * 3600000).toISOString() };
      expect((await book(secondSlot.id, future)).body.code).toBe('VEHICLE_CONFLICT');
      await prisma.booking.update({ where: { id: open.body.booking.id }, data: { status: 'completed' } });
      expect((await book(secondSlot.id, future)).status).toBe(201);
    });

    it('requires a vehicle and rejects booking after Pause', async () => {
      const times = interval();
      const absent = await request(app).post('/api/v1/marketplace/bookings')
        .set('Authorization', `Bearer ${authTokens.driver}`)
        .send({ slotId: testData.slot.id, ...times });
      expect(absent.status).toBe(400);
      expect((await toggle(false)).status).toBe(200);
      expect((await book(testData.slot.id, times)).body.code).toBe('LISTING_PAUSED');
    });
  });
});
