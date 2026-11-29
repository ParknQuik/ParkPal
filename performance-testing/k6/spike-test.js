import { sleep } from 'k6';
import { Rate } from 'k6/metrics';
import { searchAndDetail, loginAndProfile, readyHealth } from './fixture-requests.js';

const errors = new Rate('errors');
export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  stages: [
    { duration: '30s', target: 10 }, { duration: '30s', target: 10 },
    { duration: '10s', target: 200 }, { duration: '1m', target: 200 },
    { duration: '10s', target: 10 }, { duration: '30s', target: 10 },
    { duration: '10s', target: 500 }, { duration: '1m', target: 500 },
    { duration: '30s', target: 10 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<1000', 'p(99)<2000'],
    http_req_failed: ['rate<0.05'],
    errors: ['rate<0.05'],
  },
};

export default function () {
  const choice = Math.random();
  const ok = choice < 0.6
    ? searchAndDetail({ scenario: 'search' })
    : choice < 0.8
      ? loginAndProfile({ scenario: 'auth' })
      : readyHealth({ scenario: 'health' });
  errors.add(!ok);
  sleep(Math.random() * 2);
}

export function handleSummary(data) {
  return { 'performance-testing/reports/spike-test-summary.json': JSON.stringify(data, null, 2) };
}
