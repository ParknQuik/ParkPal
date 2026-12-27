const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcrypt');
const { assertTarget, provision, ACCOUNTS } = require('../scripts/provision-dev-test-accounts');

const instance = 'parkpal-474417:asia-southeast1:parkpal-demo-db';
const targetUrl = `postgresql://operator:secret@localhost:5432/parkpal_demo?host=/cloudsql/${instance}`;

describe('guarded dev test account provisioning', () => {
  let directory;
  let credentialPath;
  let env;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpal-provision-test-'));
    credentialPath = path.join(directory, 'credentials.json');
    env = {
      DATABASE_URL: targetUrl,
      SEED_INVITE_ONLY: 'true',
      SEED_INVITED_EMAILS: 'bryanyaneza11@gmail.com,katerepizo26@gmail.com',
    };
  });

  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  it('refuses a wrong database or Cloud SQL instance', () => {
    expect(() => assertTarget({ ...env, DATABASE_URL: targetUrl.replace('parkpal_demo', 'parknquik_test') }, credentialPath)).toThrow('DATABASE_URL must use');
    expect(() => assertTarget({ ...env, DATABASE_URL: targetUrl.replace('parkpal-demo-db', 'parkpal-db') }, credentialPath)).toThrow('DATABASE_URL must use');
    expect(() => assertTarget({ ...env, DATABASE_URL: 'postgresql://operator:secret@localhost:5432/parkpal_demo' }, credentialPath)).toThrow('DATABASE_URL must use');
  });

  it('accepts the exact demo Unix socket under a writable temporary directory', () => {
    const socketUrl = `${targetUrl.split('?')[0]}?host=${directory}/${instance}`;
    expect(() => assertTarget({ ...env, DATABASE_URL: socketUrl }, credentialPath)).not.toThrow();
    expect(() => assertTarget({ ...env, DATABASE_URL: `${socketUrl}-other` }, credentialPath)).toThrow('DATABASE_URL must use');
  });

  it('accepts the OS temporary directory when /private/tmp is absent', () => {
    const realpath = fs.realpathSync.bind(fs);
    const spy = jest.spyOn(fs, 'realpathSync').mockImplementation(root => {
      if (root === '/private/tmp') throw new Error('ENOENT');
      return realpath(root);
    });
    try {
      const socketUrl = `${targetUrl.split('?')[0]}?host=${directory}/${instance}`;
      expect(() => assertTarget({ ...env, DATABASE_URL: socketUrl }, credentialPath)).not.toThrow();
    } finally { spy.mockRestore(); }
  });

  it('requires invite-only mode and both allowlisted emails', () => {
    expect(() => assertTarget({ ...env, SEED_INVITE_ONLY: 'false' }, credentialPath)).toThrow('SEED_INVITE_ONLY');
    expect(() => assertTarget({ ...env, SEED_INVITED_EMAILS: ACCOUNTS[0].email }, credentialPath)).toThrow('both test accounts');
    expect(() => assertTarget({ ...env, SEED_INVITED_EMAILS: `${ACCOUNTS[0].email},` }, credentialPath)).toThrow('valid comma-separated');
  });

  it('refuses any existing account without writing credentials or creating users', async () => {
    const create = jest.fn();
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findFirst: jest.fn().mockResolvedValue({ id: 12 }), create } };
    const prisma = { $transaction: callback => callback(tx) };
    await expect(provision(prisma, credentialPath)).rejects.toThrow('already exists');
    expect(create).not.toHaveBeenCalled();
    expect(fs.existsSync(credentialPath)).toBe(false);
  });

  it('refuses a connection to a different database before looking up accounts', async () => {
    const findFirst = jest.fn();
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'other_database' }]), user: { findFirst } };
    await expect(provision({ $transaction: callback => callback(tx) }, credentialPath)).rejects.toThrow('Connected database');
    expect(findFirst).not.toHaveBeenCalled();
    expect(fs.existsSync(credentialPath)).toBe(false);
  });

  it('creates Bryan with host capability and Kate as driver, each requiring a password change', async () => {
    assertTarget(env, credentialPath);
    const create = jest.fn().mockResolvedValue({ id: 1 });
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findFirst: jest.fn().mockResolvedValue(null), create } };
    const prisma = { $transaction: callback => callback(tx) };
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await provision(prisma, credentialPath);
      const credentials = JSON.parse(fs.readFileSync(credentialPath, 'utf8'));
      expect(credentials).toHaveLength(2);
      expect(credentials[0].password).not.toBe(credentials[1].password);
      expect(fs.statSync(credentialPath).mode & 0o777).toBe(0o600);
      expect(create).toHaveBeenCalledTimes(2);
      for (let index = 0; index < 2; index++) {
        const data = create.mock.calls[index][0].data;
        expect(data).toMatchObject({ email: ACCOUNTS[index].email, role: 'driver', canHost: index === 0, mustChangePassword: true });
        expect(await bcrypt.compare(credentials[index].password, data.password)).toBe(true);
      }
      expect(log.mock.calls.flat().join(' ')).not.toContain(credentials[0].password);
      expect(log.mock.calls.flat().join(' ')).not.toContain(credentials[1].password);
      expect(error.mock.calls.flat().join(' ')).not.toContain(credentials[0].password);
      expect(error.mock.calls.flat().join(' ')).not.toContain(credentials[1].password);
    } finally { log.mockRestore(); error.mockRestore(); }
  });

  it('keeps credentials when transaction acknowledgement fails after account creation', async () => {
    const create = jest.fn().mockResolvedValue({ id: 1 });
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findFirst: jest.fn().mockResolvedValue(null), create } };
    const prisma = { $transaction: async callback => { await callback(tx); throw new Error('connection lost at commit'); } };
    await expect(provision(prisma, credentialPath)).rejects.toThrow('reconcile both database accounts before any retry');
    expect(create).toHaveBeenCalledTimes(2);
    expect(fs.statSync(credentialPath).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(credentialPath, 'utf8'))).toHaveLength(2);
  });
});
