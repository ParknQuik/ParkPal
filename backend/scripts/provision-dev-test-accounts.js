const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcrypt');
const { normalizeEmail } = require('../services/seedAccess');

const INSTANCE = 'parkpal-474417:asia-southeast1:parkpal-demo-db';
const DATABASE = 'parkpal_demo';
const ACCOUNTS = [
  { email: 'bryanyaneza11@gmail.com', name: 'Bryan', canHost: true },
  { email: 'katerepizo26@gmail.com', name: 'Kate', canHost: false },
];

function isDemoSocket(socketPath) {
  if (socketPath === `/cloudsql/${INSTANCE}`) return true;
  if (typeof socketPath !== 'string' || !path.isAbsolute(socketPath) || path.basename(socketPath) !== INSTANCE) return false;
  let directory;
  try { directory = fs.realpathSync(path.dirname(socketPath)); } catch { return false; }
  const temporaryRoots = [os.tmpdir(), '/private/tmp'].map(root => fs.realpathSync(root));
  return temporaryRoots.some(root => directory === root || directory.startsWith(`${root}${path.sep}`));
}

function assertTarget(env, credentialPath) {
  if (env.CI || env.K_SERVICE || env.CLOUD_RUN_JOB) throw new Error('Run this command only from a local operator terminal.');
  if (env.SEED_INVITE_ONLY !== 'true') throw new Error('SEED_INVITE_ONLY must be true.');
  const invited = (env.SEED_INVITED_EMAILS || '').split(',').map(normalizeEmail);
  if (!invited.length || invited.some(email => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email))) {
    throw new Error('SEED_INVITED_EMAILS must contain valid comma-separated email addresses.');
  }
  if (!ACCOUNTS.every(account => invited.includes(account.email))) {
    throw new Error('SEED_INVITED_EMAILS must include both test accounts.');
  }
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { throw new Error('DATABASE_URL is invalid.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || decodeURIComponent(url.pathname.slice(1)) !== DATABASE ||
      !isDemoSocket(url.searchParams.get('host'))) {
    throw new Error(`DATABASE_URL must use the ${DATABASE} database through a Unix socket for ${INSTANCE}.`);
  }
  if (!credentialPath || !path.isAbsolute(credentialPath)) {
    throw new Error('Provide an absolute --credentials-file path under the OS temporary directory.');
  }
  const directory = fs.realpathSync(path.dirname(credentialPath));
  const temporaryRoots = [os.tmpdir(), '/private/tmp'].map(root => fs.realpathSync(root));
  if (!temporaryRoots.some(root => directory === root || directory.startsWith(`${root}${path.sep}`))) {
    throw new Error('Credential file must be outside the repository under the OS temporary directory.');
  }
  return credentialPath;
}

async function provision(prisma, credentialPath) {
  let credentialCreated = false;
  try {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(86420373)`;
      const [connected] = await tx.$queryRaw`SELECT current_database() AS name`;
      if (connected?.name !== DATABASE) throw new Error('Connected database does not match the verified demo database.');
      const existing = await tx.user.findFirst({ where: { OR: ACCOUNTS.map(({ email }) => ({ email: { equals: email, mode: 'insensitive' } })) } });
      if (existing) throw new Error('At least one test account already exists; refusing to alter accounts or issue credentials.');
      const credentials = ACCOUNTS.map(account => ({
        email: account.email,
        password: `Pq-${crypto.randomBytes(24).toString('base64url')}!7a`,
      }));
      const fd = fs.openSync(credentialPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
      credentialCreated = true;
      try {
        fs.writeFileSync(fd, `${JSON.stringify(credentials, null, 2)}\n`, { encoding: 'utf8' });
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      for (const account of ACCOUNTS) {
        const password = credentials.find(item => item.email === account.email).password;
        await tx.user.create({ data: {
          email: account.email, name: account.name, role: 'driver', canHost: account.canHost,
          password: await bcrypt.hash(password, 12), mustChangePassword: true,
        } });
      }
    });
  } catch (error) {
    if (credentialCreated) {
      throw new Error('Provisioning outcome is uncertain. Keep the restricted credential file and reconcile both database accounts before any retry.', { cause: error });
    }
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--credentials-file') {
    throw new Error('Usage: node scripts/provision-dev-test-accounts.js --credentials-file /private/tmp/parkpal-test-credentials.json');
  }
  const credentialPath = assertTarget(process.env, args[1]);
  const prisma = require('../config/prisma');
  try {
    await provision(prisma, credentialPath);
    console.log('Created two invited test accounts. Temporary credentials were saved to the restricted local file.');
  } finally { await prisma.$disconnect(); }
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { assertTarget, provision, ACCOUNTS };
