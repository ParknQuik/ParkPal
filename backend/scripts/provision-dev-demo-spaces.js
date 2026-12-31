const { assertDatabaseTarget, ACCOUNTS } = require('./provision-dev-test-accounts');

const DEMO_SPACES = Array.from({ length: 10 }, (_, index) => {
  const identifier = `PARKPAL-DEMO-SJDM-${String(index + 1).padStart(2, '0')}`;
  const angle = index * 2 * Math.PI / 10;
  return {
    slotNumber: identifier,
    title: `Demo parking ${index + 1} — San Jose del Monte`,
    lat: 14.843192 + Math.sin(angle) * 0.003,
    lon: 121.036866 + Math.cos(angle) * 0.003,
    address: `Synthetic demo space ${index + 1}, San Jose del Monte, Bulacan`,
    price: [16, 18, 20, 22, 24, 26, 28, 30, 35, 40][index],
    slotType: 'commercial_manual',
    description: `Synthetic ParkPal demo listing (${identifier}) for account and booking tests. No real business participation, sensors, or customer reviews.`,
    amenities: '[]', photos: '[]', rating: 0, status: 'available', isActive: true,
  };
});

async function provisionSpaces(prisma) {
  return prisma.$transaction(async tx => {
    // Shared lock serializes account and listing provisioning without resetting records.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(86420373)::text`;
    const [database] = await tx.$queryRaw`SELECT current_database() AS name`;
    if (database?.name !== 'parkpal_demo') throw new Error('Connected database is not parkpal_demo.');
    const owners = await tx.user.findMany({ where: { email: { equals: ACCOUNTS[0].email, mode: 'insensitive' } } });
    if (owners.length !== 1 || !owners[0].canHost || !['driver', 'host'].includes(owners[0].role)) throw new Error('Bryan must have a unique host-capable demo account.');
    const ownerId = owners[0].id;
    const result = [];
    for (const demo of DEMO_SPACES) {
      const matches = await tx.parkingSlot.findMany({ where: { slotNumber: demo.slotNumber } });
      if (matches.length > 1) throw new Error(`Duplicate demo identifier: ${demo.slotNumber}`);
      const existing = matches[0];
      if (existing && (existing.ownerId !== ownerId || existing.slotType !== demo.slotType || existing.description !== demo.description)) throw new Error(`Demo identifier collision: ${demo.slotNumber}`);
      const slot = existing || await tx.parkingSlot.create({ data: { ...demo, ownerId } });
      result.push({ identifier: demo.slotNumber, id: slot.id, ownerId: slot.ownerId, status: slot.status, created: !existing });
    }
    return result;
  });
}

async function main() {
  assertDatabaseTarget(process.env);
  const prisma = require('../config/prisma');
  try { console.log(JSON.stringify(await provisionSpaces(prisma), null, 2)); }
  finally { await prisma.$disconnect(); }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { DEMO_SPACES, provisionSpaces };
