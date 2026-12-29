const assert = require('node:assert/strict');

async function check(path) {
  const response = await fetch(`http://127.0.0.1:4173${path}`, {
    headers: { 'If-Modified-Since': 'Fri, 01 Jan 2100 00:00:00 GMT' },
  });
  assert.equal(response.status, 200, `${path} must return fresh HTML`);
  const csp = response.headers.get('content-security-policy') || '';
  const nonce = csp.match(/script-src 'nonce-([0-9a-f]{32})'/)?.[1];
  assert.ok(nonce, `${path} must have a per-response script nonce`);
  assert.match(csp, /'strict-dynamic'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  assert.match(await response.text(), new RegExp(`<script nonce="${nonce}" type="module"`));
  return nonce;
}

(async () => {
  assert.notEqual(await check('/'), await check('/login'), 'nonces must differ across responses');
  const worker = await fetch('http://127.0.0.1:4173/service-worker.js');
  assert.match(worker.headers.get('cache-control') || '', /no-store/);
  console.log('Production web headers and response nonces verified.');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
