const { DEMO_SPACES, provisionSpaces } = require('../scripts/provision-dev-demo-spaces');
const { ACCOUNTS } = require('../scripts/provision-dev-test-accounts');

describe('guarded demo spaces', () => {
  let slots, tx, prisma;
  beforeEach(() => {
    slots = [];
    tx = {
      $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]),
      user: { findMany: jest.fn().mockResolvedValue([{ id: 17, email: ACCOUNTS[0].email, role: 'driver', canHost: true }]) },
      parkingSlot: {
        findMany: jest.fn(async ({ where }) => slots.filter(slot => slot.slotNumber === where.slotNumber)),
        create: jest.fn(async ({ data }) => { const slot = { ...data, id: slots.length + 100 }; slots.push(slot); return slot; }),
      },
    };
    prisma = { $transaction: callback => callback(tx) };
  });

  it('creates ten uniquely marked manual spaces near the center owned by Bryan', async () => {
    const results = await provisionSpaces(prisma);
    expect(results).toHaveLength(10);
    expect(new Set(results.map(slot => slot.identifier)).size).toBe(10);
    expect(tx.user.findMany).toHaveBeenCalledWith({ where: { email: { equals: ACCOUNTS[0].email, mode: 'insensitive' } } });
    for (const slot of slots) {
      expect(slot).toMatchObject({ ownerId: 17, slotType: 'commercial_manual', rating: 0, status: 'available', isActive: true });
      expect(slot.price).toBeGreaterThanOrEqual(16);
      expect(slot.price).toBeLessThanOrEqual(40);
      expect(Math.abs(slot.lat - 14.843192)).toBeLessThanOrEqual(0.0031);
      expect(Math.abs(slot.lon - 121.036866)).toBeLessThanOrEqual(0.0031);
      expect(slot.sensorId).toBeUndefined();
    }
  });

  it('reuses records and preserves occupancy, bookings, edits, inactive and unrelated spaces', async () => {
    await provisionSpaces(prisma);
    slots[0].status = 'occupied';
    slots[0].bookings = [{ id: 33 }];
    slots[1].isActive = false;
    slots[1].price = 39;
    slots.push({ id: 200, slotNumber: 'unrelated', ownerId: 88, status: 'occupied' });
    const before = JSON.parse(JSON.stringify(slots));
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]);
    const results = await provisionSpaces(prisma);
    expect(results.every(result => !result.created)).toBe(true);
    expect(slots).toEqual(before);
    expect(tx.parkingSlot.create).toHaveBeenCalledTimes(10);
  });

  it.each(['ownerId', 'slotType', 'description'])('rejects a demo identifier collision on %s', async field => {
    slots.push({ ...DEMO_SPACES[0], id: 1, ownerId: 17, [field]: 'unrelated' });
    await expect(provisionSpaces(prisma)).rejects.toThrow('collision');
    expect(tx.parkingSlot.create).not.toHaveBeenCalled();
  });

  it('refuses the wrong database before looking up records', async () => {
    tx.$queryRaw.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'production' }]);
    await expect(provisionSpaces(prisma)).rejects.toThrow('not parkpal_demo');
    expect(tx.user.findMany).not.toHaveBeenCalled();
  });

  it('refuses a missing host account', async () => {
    tx.user.findMany.mockResolvedValue([]);
    await expect(provisionSpaces(prisma)).rejects.toThrow('host-capable');
    expect(tx.parkingSlot.create).not.toHaveBeenCalled();
  });
});
