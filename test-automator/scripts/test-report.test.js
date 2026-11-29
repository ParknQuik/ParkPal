const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gatherTestResults, generateHTMLReport } = require('./generate-test-report');
const { checkCoverage, MINIMUM_COVERAGE } = require('./test-coverage-enforcer');

test('downloaded coverage is reported without inventing a passing test result', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coverage-test-'));
  const previous = process.env.COVERAGE_REPORTS_DIR;
  process.env.COVERAGE_REPORTS_DIR = root;
  process.env.BACKEND_TEST_RESULT = 'failure';
  try {
    const dir = path.join(root, 'backend-coverage-report');
    fs.mkdirSync(dir);
    const total = Object.fromEntries(Object.entries(MINIMUM_COVERAGE).map(([k, pct]) => [k, { pct }]));
    fs.writeFileSync(path.join(dir, 'coverage-summary.json'), JSON.stringify({ total }));
    const results = gatherTestResults();
    assert.deepEqual(results.backend.coverage, total);
    assert.equal(results.backend.status, 'failure');
    assert.equal(results.mobile.coverage, null);
    assert.equal(results.mobile.status, 'unavailable');
    const html = generateHTMLReport(results);
    assert.match(html, /unavailable/);
    assert.match(html, /branches: 75%/);
    assert.match(html, /reporting only/);
    assert.equal(checkCoverage(total, 'Backend').passed, true);
    total.branches.pct = 74;
    assert.equal(checkCoverage(total, 'Backend').passed, false);
    fs.writeFileSync(path.join(dir, 'coverage-summary.json'), '{broken');
    assert.equal(gatherTestResults().backend.coverage, null);
  } finally {
    if (previous === undefined) delete process.env.COVERAGE_REPORTS_DIR;
    else process.env.COVERAGE_REPORTS_DIR = previous;
    delete process.env.BACKEND_TEST_RESULT;
    fs.rmSync(root, { recursive: true });
  }
});
