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

  it.each([0, 1])('creates only the missing account when account %s exists', async index => {
    const account = ACCOUNTS[index];
    const existing = { id: 12, ...account, role: 'driver', password: 'unchanged', mustChangePassword: false };
    const create = jest.fn().mockResolvedValue({ id: 13 });
    const update = jest.fn();
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findMany: jest.fn().mockResolvedValue([existing]), create, update } };
    await provision({ $transaction: callback => callback(tx) }, credentialPath);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data.email).toBe(ACCOUNTS[1-index].email);
    expect(update).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(credentialPath, 'utf8')).map(item => item.email)).toEqual([ACCOUNTS[1-index].email]);
    expect(existing.password).toBe('unchanged');
  });

  it('reuses both accounts and grants Bryan hosting without issuing passwords', async () => {
    const update = jest.fn();
    const create = jest.fn();
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findMany: jest.fn().mockResolvedValue(ACCOUNTS.map((account, id) => ({ ...account, id, role: 'driver', canHost: false }))), create, update } };
    await provision({ $transaction: callback => callback(tx) }, credentialPath);
    expect(update).toHaveBeenCalledWith({ where: { id: 0 }, data: { canHost: true } });
    expect(create).not.toHaveBeenCalled();
    expect(fs.existsSync(credentialPath)).toBe(false);
  });

  it('refuses a connection to a different database before looking up accounts', async () => {
    const findMany = jest.fn();
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'other_database' }]), user: { findMany } };
    await expect(provision({ $transaction: callback => callback(tx) }, credentialPath)).rejects.toThrow('Connected database');
    expect(findMany).not.toHaveBeenCalled();
    expect(fs.existsSync(credentialPath)).toBe(false);
  });

  it('creates Bryan with host capability and Kate as driver, each requiring a password change', async () => {
    assertTarget(env, credentialPath);
    const create = jest.fn().mockResolvedValue({ id: 1 });
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findMany: jest.fn().mockResolvedValue([]), create } };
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

  it.each(['CI', 'K_SERVICE', 'CLOUD_RUN_JOB'])('rejects non-local execution via %s', flag => {
    expect(() => assertTarget({ ...env, [flag]: 'true' }, credentialPath)).toThrow('local operator');
  });

  it('refuses credential overwrite and symlinks before creating users', async () => {
    fs.writeFileSync(credentialPath, 'existing', { mode: 0o600 });
    const create = jest.fn();
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findMany: jest.fn().mockResolvedValue([]), create } };
    await expect(provision({ $transaction: callback => callback(tx) }, credentialPath)).rejects.toThrow();
    expect(fs.readFileSync(credentialPath, 'utf8')).toBe('existing');
    expect(create).not.toHaveBeenCalled();
    const link = path.join(directory, 'link.json');
    fs.symlinkSync(credentialPath, link);
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]);
    await expect(provision({ $transaction: callback => callback(tx) }, link)).rejects.toThrow();
    expect(fs.readFileSync(credentialPath, 'utf8')).toBe('existing');
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps credentials when transaction acknowledgement fails after account creation', async () => {
    const create = jest.fn().mockResolvedValue({ id: 1 });
    const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: 'parkpal_demo' }]), user: { findMany: jest.fn().mockResolvedValue([]), create } };
    const prisma = { $transaction: async callback => { await callback(tx); throw new Error('connection lost at commit'); } };
    await expect(provision(prisma, credentialPath)).rejects.toThrow('reconcile both database accounts before any retry');
    expect(create).toHaveBeenCalledTimes(2);
    expect(fs.statSync(credentialPath).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(credentialPath, 'utf8'))).toHaveLength(2);
  });
});
