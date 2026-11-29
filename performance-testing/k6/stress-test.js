import { sleep } from 'k6';
import { Rate } from 'k6/metrics';
import { searchAndDetail, loginAndProfile, readyHealth } from './fixture-requests.js';

const errors = new Rate('errors');
export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  stages: [
    { duration: '1m', target: 10 }, { duration: '1m', target: 50 },
    { duration: '1m', target: 100 }, { duration: '1m', target: 200 },
    { duration: '1m', target: 300 }, { duration: '1m', target: 500 },
    { duration: '2m', target: 500 }, { duration: '2m', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<2000', 'p(99)<5000'],
    http_req_failed: ['rate<0.05'],
    errors: ['rate<0.05'],
  },
};

export default function () {
  const choice = Math.random();
  const ok = choice < 0.5
    ? searchAndDetail({ scenario: 'search' })
    : choice < 0.8
      ? loginAndProfile({ scenario: 'auth' })
      : readyHealth({ scenario: 'health' });
  errors.add(!ok);
  sleep(0.5);
}

export function handleSummary(data) {
  return { 'performance-testing/reports/stress-test-summary.json': JSON.stringify(data, null, 2) };
}
