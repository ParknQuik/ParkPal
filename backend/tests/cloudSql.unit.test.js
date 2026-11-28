jest.mock('../config/logger', () => ({ warn: jest.fn(), info: jest.fn() }));

const logger = require('../config/logger');
const { isCloudSqlConnector, matchesCloudSqlTarget } = require('../config/cloudSql');
const { validateDatabaseUrl } = require('../config/env-validation');

describe('Cloud SQL URL validation', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterAll(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'production';
  });

  it('recognizes only Cloud SQL socket paths', () => {
    expect(isCloudSqlConnector(new URL('postgresql://user:pass@localhost/app?host=%2Fcloudsql%2Fproject%3Aregion%3Ainstance'))).toBe(true);
    expect(isCloudSqlConnector(new URL('postgresql://user:pass@localhost/app?host=%2Ftmp%2Fother-socket'))).toBe(false);
  });

  it('matches the selected Cloud SQL instance and database', () => {
    const url = new URL('postgresql://user:pass@localhost/parknquik_dev?host=%2Fcloudsql%2Fproject%3Aregion%3Ainstance&connection_limit=5');
    const env = { CLOUD_SQL_CONNECTION_NAME: 'project:region:instance', CLOUD_SQL_DATABASE_NAME: 'parknquik_dev' };

    expect(matchesCloudSqlTarget(url, env)).toBe(true);
    expect(matchesCloudSqlTarget(url, { ...env, CLOUD_SQL_DATABASE_NAME: 'other' })).toBe(false);
  });

  it('accepts a Cloud SQL socket without sslmode and does not warn about SSL', () => {
    expect(validateDatabaseUrl('postgresql://user:pass@localhost/app?host=%2Fcloudsql%2Fproject%3Aregion%3Ainstance&connection_limit=5')).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('requires a valid PostgreSQL URL', () => {
    expect(validateDatabaseUrl('postgresql://[::1')).toBe(false);
    expect(validateDatabaseUrl('sqlite://local.db')).toBe(false);
  });
});
