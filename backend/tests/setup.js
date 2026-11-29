const dotenv = require('dotenv');
const path = require('path');

// Load backend/.env.test before creating the Prisma client.
const result = dotenv.config({ path: path.join(__dirname, '..', '.env.test') });

// CI supplies its runner-local database explicitly; .env.test is intentionally
// untracked. Local runs still require the file to avoid an accidental target.
if (result.error && !(process.env.CI && process.env.DATABASE_URL)) {
  console.error('Error loading .env.test file:', result.error);
  process.exit(1);
}

process.env.NODE_ENV = 'test';
// Test accounts are local fixtures; production MFA enforcement is covered by unit policy checks.
process.env.ADMIN_MFA_LOCAL_BYPASS = 'true';
process.env.ADMIN_MFA_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const prisma = new PrismaClient();

// Test user credentials
const TEST_USERS = {
  driver: {
    email: 'test-driver@example.com',
    password: 'testpass123',
    name: 'Test Driver',
    role: 'driver',
  },
  host: {
    email: 'test-host@example.com',
    password: 'testpass123',
    name: 'Test Host',
    role: 'host',
  },
  admin: {
    email: 'test-admin@example.com',
    password: 'testpass123',
    name: 'Test Admin',
    role: 'admin',
  },
};

async function cleanDatabase() {
  // Clean in order of dependencies
  await prisma.adminAccessAudit.deleteMany();
  await prisma.adminInvitation.deleteMany();
  await prisma.review.deleteMany();
  await prisma.payout.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.activityEvent.deleteMany();
  await prisma.parkingSession.deleteMany();
  await prisma.sensorEvent.deleteMany();
  await prisma.parkingSlot.deleteMany();
  await prisma.parkingCandidate.deleteMany();
  await prisma.parkingCandidateScanRun.deleteMany();
  await prisma.zone.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.pointsTransaction.deleteMany();
  await prisma.referral.deleteMany();
  await prisma.vehicle.deleteMany();
  await prisma.user.deleteMany();
}

async function createTestUsers() {
  const hashedPassword = await bcrypt.hash('testpass123', 10);

  const users = {};

  for (const [key, userData] of Object.entries(TEST_USERS)) {
    users[key] = await prisma.user.create({
      data: {
        ...userData,
        password: hashedPassword,
      },
    });
  }

  return users;
}

async function createTestZone() {
  return await prisma.zone.create({
    data: {
      name: 'Test Zone',
      type: 'commercial',
      address: 'Test Address',
      city: 'Test City',
      geofencePolygon: JSON.stringify({
        type: 'Polygon',
        coordinates: [
          [
            [120.9819, 14.5337],
            [120.9869, 14.5337],
            [120.9869, 14.5287],
            [120.9819, 14.5287],
            [120.9819, 14.5337],
          ],
        ],
      }),
      centerLat: 14.5312,
      centerLon: 120.9844,
      radiusMeters: 500,
      totalCapacity: 100,
      pricePerHour: 50,
    },
  });
}

async function createTestSlot(ownerId, zoneId, overrides = {}) {
  return await prisma.parkingSlot.create({
    data: {
      zoneId,
      slotNumber: 'TEST-001',
      lat: 14.5315,
      lon: 120.9845,
      address: 'Test Parking Slot Address',
      slotType: 'roadside_qr',
      status: 'available',
      price: 50,
      description: 'Test parking slot',
      amenities: JSON.stringify(['covered', 'security']),
      photos: JSON.stringify(['https://example.com/test.jpg']),
      rating: 0,
      ownerId,
      ...overrides,
    },
  });
}

async function createTestBooking(userId, slotId) {
  return await prisma.booking.create({
    data: {
      userId,
      slotId,
      startTime: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      endTime: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      price: 500,
      hostEarnings: 450,
      status: 'completed',
    },
  });
}

async function createTestPayment(userId, bookingId) {
  return await prisma.payment.create({
    data: {
      userId,
      bookingId,
      amount: 500,
      status: 'completed',
      paymentMethod: 'gcash',
    },
  });
}

async function setupTestDatabase() {
  await cleanDatabase();
  const users = await createTestUsers();
  const zone = await createTestZone();
  const slot = await createTestSlot(users.host.id, zone.id);

  // Create multiple bookings and payments for earnings testing
  const booking1 = await createTestBooking(users.driver.id, slot.id);
  const booking2 = await createTestBooking(users.driver.id, slot.id);
  const payment1 = await createTestPayment(users.driver.id, booking1.id);
  const payment2 = await createTestPayment(users.driver.id, booking2.id);

  return { users, zone, slot, bookings: [booking1, booking2], payments: [payment1, payment2] };
}

async function teardownTestDatabase() {
  await cleanDatabase();
  await prisma.$disconnect();
}

module.exports = {
  prisma,
  TEST_USERS,
  cleanDatabase,
  createTestUsers,
  createTestZone,
  createTestSlot,
  createTestBooking,
  createTestPayment,
  setupTestDatabase,
  teardownTestDatabase,
};
