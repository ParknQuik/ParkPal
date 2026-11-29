const assert = require('node:assert/strict');

const base = process.env.BASE_URL || 'http://localhost:3000';

async function json(path, options) {
  const response = await fetch(`${base}${path}`, options);
  assert.equal(response.status, 200, `${path} returned HTTP ${response.status}`);
  return response.json();
}

(async () => {
  await json('/health/ready');
  const search = await json('/api/v1/marketplace/search?lat=14.5312&lon=120.9844&radius=5');
  const listingId = search.data?.[0]?.id;
  assert.ok(Number.isInteger(listingId), 'Seeded search did not return a listing ID');
  await json(`/api/v1/marketplace/listings/${listingId}`);
  const login = await json('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'juan@example.com', password: 'TestDev2024!SecurePass' }),
  });
  assert.ok(typeof login.token === 'string' && login.token, 'Seeded login did not return a token');
  await json('/api/v1/auth/me', { headers: { Authorization: `Bearer ${login.token}` } });
  console.log('Performance fixture and current routes verified.');
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
