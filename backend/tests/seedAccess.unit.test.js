const {
  assertSeedAccess,
  isSeedInviteOnly,
  normalizeEmail,
  validateSeedAccessConfig,
} = require('../services/seedAccess');

describe('development seed invitation access', () => {
  const originalInviteOnly = process.env.SEED_INVITE_ONLY;
  const originalInvitedEmails = process.env.SEED_INVITED_EMAILS;

  beforeEach(() => {
    delete process.env.SEED_INVITE_ONLY;
    delete process.env.SEED_INVITED_EMAILS;
  });

  afterAll(() => {
    if (originalInviteOnly === undefined) delete process.env.SEED_INVITE_ONLY;
    else process.env.SEED_INVITE_ONLY = originalInviteOnly;
    if (originalInvitedEmails === undefined) delete process.env.SEED_INVITED_EMAILS;
    else process.env.SEED_INVITED_EMAILS = originalInvitedEmails;
  });

  it('requires an explicit invitation allowlist for a hosted seed', () => {
    expect(validateSeedAccessConfig(true)).toContain('SEED_INVITE_ONLY must be true');
    process.env.SEED_INVITE_ONLY = 'true';
    expect(validateSeedAccessConfig(true)).toContain('SEED_INVITED_EMAILS must contain comma-separated cohort email addresses');
  });

  it('normalizes invited emails and restricts access to the configured cohort', () => {
    process.env.SEED_INVITE_ONLY = 'true';
    process.env.SEED_INVITED_EMAILS = ' Driver@example.com ,host@example.com ';

    expect(isSeedInviteOnly()).toBe(true);
    expect(normalizeEmail(' Driver@Example.com ')).toBe('driver@example.com');
    expect(validateSeedAccessConfig(true)).toEqual([]);
    expect(() => assertSeedAccess(' DRIVER@example.com ')).not.toThrow();
    let denied;
    try { assertSeedAccess('other@example.com'); } catch (error) { denied = error; }
    expect(denied).toMatchObject({ statusCode: 403, message: 'A ParknQuik seed invitation is required' });
  });

  it('allows existing access when invite-only mode is disabled', () => {
    expect(isSeedInviteOnly()).toBe(false);
    expect(validateSeedAccessConfig(true)).toContain('SEED_INVITE_ONLY must be true');
    expect(() => assertSeedAccess('anyone@example.com')).not.toThrow();
  });
});
