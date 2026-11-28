jest.mock('../config/prisma', () => ({
  parkingSlot: { findUnique: jest.fn() },
  user: { findUnique: jest.fn() },
  vehicle: { findMany: jest.fn() },
  $transaction: jest.fn(),
}));
jest.mock('../config/secretManager', () => ({
  getSecret: jest.fn().mockResolvedValue('walk-in-controller-test-secret'),
}));
jest.mock('../services/penaltyService', () => ({ checkSuspension: jest.fn() }));
jest.mock('../services/bookingGuards', () => ({
  lockBookingResources: jest.fn(),
  bookingConflict: jest.fn(),
  pauseBlocker: jest.fn(),
  extensionError: jest.fn(),
}));
jest.mock('../services/websocket', () => ({ broadcast: jest.fn() }));
jest.mock('../config/logger', () => ({ error: jest.fn(), info: jest.fn() }));
jest.mock('../services/mediaService', () => ({}));

const prisma = require('../config/prisma');
const { generateQRCodeData } = require('../services/qrcode');
const { checkSuspension } = require('../services/penaltyService');
const { bookingConflict } = require('../services/bookingGuards');
const { qrWalkInPreviewSchema } = require('../validators/marketplace');
const controller = require('../controllers/marketplaceController');

const driverId = 4;

function response() {
  const res = { statusCode: 200, body: null };
  res.status = jest.fn(code => { res.statusCode = code; return res; });
  res.json = jest.fn(body => { res.body = body; return res; });
  return res;
}

function request(body = {}) { return { body, params: {}, user: { id: driverId } }; }

let slot;
let user;
let vehicle;
let validQr;
let sessionId = 0;
let bookingId = 0;
let transactionQueue;

function setupTransactionMocks() {
  const tx = {
    $executeRaw: jest.fn(),
    parkingSlot: {
      findUnique: jest.fn(async () => ({ ...slot })),
      update: jest.fn(async ({ data }) => { Object.assign(slot, data); return { ...slot }; }),
    },
    user: { findUnique: jest.fn(async () => ({ ...user })) },
    vehicle: { findFirst: jest.fn(async () => vehicle ? { ...vehicle } : null) },
    booking: {
      create: jest.fn(async ({ data }) => ({ id: ++bookingId, ...data, slot: { ...slot }, vehicle: { ...vehicle } })),
    },
    parkingSession: {
      create: jest.fn(async ({ data }) => ({ id: ++sessionId, ...data, slot: { ...slot }, booking: { id: bookingId } })),
    },
  };
  // Serialize mocked transactions like PostgreSQL advisory locks do in production.
  transactionQueue = Promise.resolve();
  prisma.$transaction.mockImplementation(callback => {
    const run = transactionQueue.then(() => callback(tx));
    transactionQueue = run.catch(() => {});
    return run;
  });
  return tx;
}

beforeEach(async () => {
  jest.clearAllMocks();
  slot = {
    id: 3, ownerId: 2, slotType: 'roadside_qr', isActive: true, status: 'available',
    price: 50, address: 'Test street', title: 'Covered space', lat: 14.5315, lon: 120.9845,
    owner: { id: 2, name: 'Host' },
  };
  user = { isActive: true, suspendedUntil: null };
  vehicle = { id: 9, userId: driverId, isActive: true };
  sessionId = 0;
  bookingId = 0;
  validQr = await generateQRCodeData(String(slot.id));
  checkSuspension.mockResolvedValue(null);
  bookingConflict.mockResolvedValue(null);
  prisma.parkingSlot.findUnique.mockImplementation(async () => ({ ...slot }));
  prisma.user.findUnique.mockResolvedValue({ ...user });
  prisma.vehicle.findMany.mockResolvedValue([{ ...vehicle }]);
});

describe('walk-in QR preview controller', () => {
  test('requires both coordinates for a preview', () => {
    const { error } = qrWalkInPreviewSchema.validate({ qrData: validQr }, { abortEarly: false });
    expect(error.details.map(detail => detail.path[0])).toEqual(expect.arrayContaining(['userLat', 'userLon']));
  });

  test('rejects an invalid signed QR', async () => {
    const res = response();
    const qrData = `${validQr.slice(0, -1)}x`;
    await controller.previewWalkInRental(request({ qrData, userLat: slot.lat, userLon: slot.lon }), res, jest.fn());
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/verification failed/i);
  });

  test('rejects a driver outside the 100 meter radius', async () => {
    const res = response();
    await controller.previewWalkInRental(request({ qrData: validQr, userLat: 14.54, userLon: 120.99 }), res, jest.fn());
    expect(res.statusCode).toBe(403);
    expect(res.body.distanceMeters).toBeGreaterThan(100);
  });

  test.each(['roadside_qr', 'commercial_manual'])('previews a host-owned %s listing', async slotType => {
    slot.slotType = slotType;
    const res = response();
    await controller.previewWalkInRental(request({ qrData: validQr, userLat: slot.lat, userLon: slot.lon }), res, jest.fn());
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ listing: { id: slot.id }, hourlyRate: slot.price, available: true });
  });

  test.each([
    ['IoT', { slotType: 'commercial_iot' }, 400, /bookable host parking space/],
    ['ownerless', { ownerId: null }, 400, /bookable host parking space/],
    ['paused', { isActive: false }, 409, /Listing is paused/],
    ['occupied', { status: 'occupied' }, 409, /Parking space is not available/],
  ])('rejects a %s listing on preview', async (_case, overrides, statusCode, message) => {
    Object.assign(slot, { slotType: 'commercial_manual' }, overrides);
    const res = response();
    await controller.previewWalkInRental(request({ qrData: validQr, userLat: slot.lat, userLon: slot.lon }), res, jest.fn());
    expect(res.statusCode).toBe(statusCode);
    expect(res.body.error ?? res.body.message).toMatch(message);
  });
});

describe('walk-in start controller', () => {
  const input = () => ({ qrData: validQr, userLat: slot.lat, userLon: slot.lon, vehicleId: 9, expectedHourlyRate: slot.price });

  test('rejects a vehicle not actively owned by the driver', async () => {
    setupTransactionMocks();
    vehicle = null;
    const res = response();
    await controller.startWalkInRental(request(input()), res, jest.fn());
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('INVALID_VEHICLE');
  });

  test('rejects a suspended driver before creating a rental', async () => {
    checkSuspension.mockResolvedValue(new Date(Date.now() + 60_000));
    const res = response();
    await controller.startWalkInRental(request(input()), res, jest.fn());
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test.each(['roadside_qr', 'commercial_manual'])('starts a %s rental and occupies the space', async slotType => {
    slot.slotType = slotType;
    const tx = setupTransactionMocks();
    const res = response();
    await controller.startWalkInRental(request(input()), res, jest.fn());
    expect(res.statusCode).toBe(201);
    expect(res.body.booking.status).toBe('active');
    expect(res.body.session.bookingId).toBe(res.body.booking.id);
    expect(res.body.session.agreedHourlyRate).toBe(50);
    expect(tx.parkingSlot.update).toHaveBeenCalledWith({ where: { id: slot.id }, data: { status: 'occupied' } });
  });

  test.each([
    ['IoT', { slotType: 'commercial_iot' }, 400, 'NOT_BOOKABLE'],
    ['ownerless', { ownerId: null }, 400, 'NOT_BOOKABLE'],
    ['paused', { isActive: false }, 409, 'LISTING_PAUSED'],
    ['occupied', { status: 'occupied' }, 409, 'SLOT_UNAVAILABLE'],
  ])('rejects a listing that becomes %s before the transaction reads it', async (_case, overrides, statusCode, code) => {
    slot.slotType = 'commercial_manual';
    const tx = setupTransactionMocks();
    tx.parkingSlot.findUnique.mockResolvedValueOnce({ ...slot, ...overrides });
    const res = response();
    await controller.startWalkInRental(request(input()), res, jest.fn());
    expect(res.statusCode).toBe(statusCode);
    expect(res.body.code).toBe(code);
    expect(tx.booking.create).not.toHaveBeenCalled();
    expect(tx.parkingSession.create).not.toHaveBeenCalled();
  });

  test('competing scans can start only one rental', async () => {
    const tx = setupTransactionMocks();
    const calls = [response(), response()];
    await Promise.all(calls.map(res => controller.startWalkInRental(request(input()), res, jest.fn())));
    expect(calls.map(res => res.statusCode).sort()).toEqual([201, 409]);
    expect(tx.booking.create).toHaveBeenCalledTimes(1);
    expect(tx.parkingSession.create).toHaveBeenCalledTimes(1);
    expect(slot.status).toBe('occupied');
  });
});
