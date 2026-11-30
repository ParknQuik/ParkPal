function isSeedInviteOnly() {
  return process.env.SEED_INVITE_ONLY === 'true';
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function invitedEmails() {
  return (process.env.SEED_INVITED_EMAILS || '').split(',').map(normalizeEmail);
}

function isInvitedDriver(email) {
  return isSeedInviteOnly() && !!email && invitedEmails().includes(normalizeEmail(email));
}

function validateSeedAccessConfig(required = false) {
  if (required && !isSeedInviteOnly()) return ['SEED_INVITE_ONLY must be true'];
  if (isSeedInviteOnly() && !invitedEmails().every(email => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email))) {
    return ['SEED_INVITED_EMAILS must contain comma-separated cohort email addresses'];
  }
  return [];
}

function assertSeedAccess(email) {
  if (isSeedInviteOnly() && !isInvitedDriver(email)) {
    throw Object.assign(new Error('A ParknQuik seed invitation is required'), { statusCode: 403 });
  }
}

module.exports = { isSeedInviteOnly, isInvitedDriver, assertSeedAccess, validateSeedAccessConfig, normalizeEmail };
