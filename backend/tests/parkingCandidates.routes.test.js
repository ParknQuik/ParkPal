const express = require('express');
const { parkingCandidateScanSchema } = require('../validators/admin');
const { requireAdmin } = require('../middleware/adminGuard');
let mockRole = 'admin';
const mockFindMany = jest.fn();

jest.mock('../services/auth', () => ({
  authenticate: (req, res, next) => {
    req.user = { id: 1, role: mockRole, mfaVerified: true };
    next();
  },
}));

jest.mock('../controllers/adminController', () => ({
  googleScan: jest.fn((req, res) => res.json({ ok: true })),
  listCandidates: jest.fn((req, res) => res.json({ ok: true })),
  getLiveDetails: jest.fn((req, res) => res.json({ ok: true })),
  approvePreview: jest.fn((req, res) => res.json({ ok: true })),
  verifyGeofence: jest.fn((req, res) => res.json({ ok: true })),
  verifyCommercial: jest.fn((req, res) => res.json({ ok: true })),
  reject: jest.fn((req, res) => res.json({ ok: true })),
}));

jest.mock('../config/prisma', () => ({ payment: { findMany: (...args) => mockFindMany(...args) } }));

const adminRoutes = require('../routes/admin');
const adminController = require('../controllers/adminController');

const app = express();
app.use(express.json());
adminRoutes(app);
app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ error: error.message }));

const routeExists = (method, path) => {
  return app._router.stack.some((layer) => {
    return layer.route?.path === path && layer.route?.methods?.[method];
  });
};
const refundRoute = () => app._router.stack.find((layer) => layer.route?.path === '/admin/extension-refunds').route.stack;

describe('parking candidate admin routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRole = 'admin';
  });

  it('mounts candidate scan under /admin', async () => {
    expect(routeExists('post', '/admin/parking-candidates/google/scan')).toBe(true);
  });

  it('does not expose candidate scan without the /admin prefix', async () => {
    expect(routeExists('post', '/parking-candidates/google/scan')).toBe(false);
  });

  it('validates candidate scan input before the controller', async () => {
    const { error } = parkingCandidateScanSchema.validate({
      lat: 120,
      lon: 120.9842,
      radius: 1000,
    });

    expect(error).toBeDefined();
    expect(adminController.googleScan).not.toHaveBeenCalled();
  });

  it('rejects candidate review access for authenticated non-admins', () => {
    const next = jest.fn();
    requireAdmin({ user: { id: 2, role: 'driver' } }, {}, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    expect(adminController.listCandidates).not.toHaveBeenCalled();
  });

  it('protects the extension refund listing from non-admins', () => {
    mockRole = 'driver';
    const [authenticate, requireAdmin, handler] = refundRoute().map((layer) => layer.handle);
    const req = {};
    const next = jest.fn();

    authenticate(req, {}, () => requireAdmin(req, {}, next));

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    expect(handler).toBeInstanceOf(Function);
    expect(mockFindMany).not.toHaveBeenCalled();
  });

  it('returns only actionable extension refund records in oldest-first order', async () => {
    const refunds = [{ id: 12, bookingId: 4, refundStatus: 'manual_review' }];
    mockFindMany.mockResolvedValue(refunds);
    const handler = refundRoute().at(-1).handle;
    const res = { json: jest.fn() };

    await handler({ user: { id: 1, role: 'admin', mfaVerified: true } }, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith({ refunds });
    expect(mockFindMany).toHaveBeenCalledWith({
      where: { refundStatus: { in: ['manual_review', 'pending', 'processing'] } },
      select: {
        id: true, bookingId: true, transactionId: true, providerPaymentId: true,
        refundStatus: true, refundProviderId: true, refundError: true,
        refundRequestedAt: true, refundLastAttemptAt: true,
      },
      orderBy: { refundRequestedAt: 'asc' },
      take: 100,
    });
  });
});
