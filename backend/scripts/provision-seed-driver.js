const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { assertSeedAccess, validateSeedAccessConfig, normalizeEmail } = require('../services/seedAccess');

async function main() {
  const [targetDatabase, suppliedEmail, name, ...extra] = process.argv.slice(2);
  const email = normalizeEmail(suppliedEmail);
  if (!targetDatabase || !email || !name?.trim() || extra.length) {
    throw new Error('Usage: node scripts/provision-seed-driver.js <database-name> <email> <full-name>');
  }
  const configErrors = validateSeedAccessConfig(true);
  if (configErrors.length) throw new Error(configErrors.join('. '));
  assertSeedAccess(email);
  if (!process.env.DATABASE_URL || decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1)) !== targetDatabase) {
    throw new Error('DATABASE_URL must target the operator-selected seed database');
  }

  const prisma = require('../config/prisma');
  try {
    const created = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(86420372)`;
      const existing = await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
      if (existing) return false;
      await tx.user.create({ data: {
        name: name.trim(), email, role: 'driver', password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12),
      } });
      return true;
    });
    console.log(created ? 'Seed driver created. Have the invitee use password reset.' : 'Account already exists. Verify ownership and access before inviting the user.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
