import http from 'k6/http';
import { check } from 'k6';

const baseUrl = __ENV.BASE_URL || 'http://localhost:3000';
const api = `${baseUrl}/api/v1`;
const searchUrl = `${api}/marketplace/search?lat=14.5312&lon=120.9844&radius=5`;

export function searchAndDetail(tags = {}) {
  const search = http.get(searchUrl, { tags });
  let data = null;
  try { if (search.status === 200) data = search.json('data'); } catch { /* failed assertion below */ }
  const found = check(search, {
    'search returns seeded listing': (r) => r.status === 200 && Array.isArray(data) && Number.isInteger(data[0]?.id),
  });
  if (!found) return false;
  const detail = http.get(`${api}/marketplace/listings/${data[0].id}`, { tags });
  return check(detail, { 'listing detail returns 200': (r) => r.status === 200 });
}

export function loginAndProfile(tags = {}) {
  const login = http.post(`${api}/auth/login`, JSON.stringify({
    email: 'juan@example.com',
    password: 'TestDev2024!SecurePass',
  }), { headers: { 'Content-Type': 'application/json' }, tags });
  let token = null;
  try { if (login.status === 200) token = login.json('token'); } catch { /* failed assertion below */ }
  const authenticated = check(login, {
    'seeded driver login returns token': (r) => r.status === 200 && typeof token === 'string',
  });
  if (!authenticated) return false;
  const profile = http.get(`${api}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    tags,
  });
  return check(profile, { 'profile returns 200': (r) => r.status === 200 });
}

export function readyHealth(tags = {}) {
  const response = http.get(`${baseUrl}/health/ready`, { tags });
  return check(response, { 'ready health returns 200': (r) => r.status === 200 });
}
