import { sleep } from 'k6';
import { Rate } from 'k6/metrics';
import { searchAndDetail, loginAndProfile, readyHealth } from './fixture-requests.js';

const errors = new Rate('errors');
export const options = {
  stages: [
    { duration: '1m', target: 10 }, { duration: '3m', target: 50 },
    { duration: '5m', target: 50 }, { duration: '2m', target: 100 },
    { duration: '2m', target: 50 }, { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<500', 'p(99)<1000'],
    http_req_failed: ['rate<0.01'],
    errors: ['rate<0.01'],
    'http_req_duration{scenario:auth}': ['p(95)<300'],
    'http_req_duration{scenario:search}': ['p(95)<400'],
    'http_req_duration{scenario:health}': ['p(95)<600'],
  },
};

export default function () {
  const choice = Math.random();
  const ok = choice < 0.6
    ? searchAndDetail({ scenario: 'search' })
    : choice < 0.9
      ? loginAndProfile({ scenario: 'auth' })
      : readyHealth({ scenario: 'health' });
  errors.add(!ok);
  sleep(1);
}
