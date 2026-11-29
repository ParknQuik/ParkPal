# Workflow maintenance validation

Local evidence collected November 29, 2026. No workflow was dispatched, no EAS
build was purchased, and no cloud infrastructure was changed.

## Checks

- `actionlint`: every root workflow, including ShellCheck, passed.
- `bash -n .github/scripts/*.sh` (one invocation per file): passed.
- OpenTofu formatting and validation: passed; five offline mocked tests passed.
- `python3 .github/scripts/test-check-seed-plan.py`: nine tests passed.
- `python3 .github/scripts/test-seed-workflows.py`: eleven tests passed.
- `python3 .github/scripts/test-seed-staging.py`: six tests passed, including
  changed traffic, implicit latest pins, missing jobs, and enabled Scheduler.
- `node --test test-automator/scripts/test-report.test.js`: passed, including
  downloaded artifacts, missing/malformed coverage, and threshold boundaries.
- Backend Jest: final isolated rerun passed 763 tests, with 11 skipped (59
  passing suites, one skipped). An earlier run had intermittent timeouts and
  another assertion failure; both failing suites passed when rerun alone.
- Web Vitest: 190 passed (27 files) in an isolated two-worker rerun. After the
  final Places focus fix, all seven focused Search tests passed. A prior
  concurrent run timed out in one MapView test while Lighthouse was active.
- Mobile Jest: 261 passed (36 suites); mobile TypeScript passed.
- Web TypeScript, API contract validation, and production build: passed.
- Disposable nginx served the production build with CSP response nonces, cache
  controls, and security headers; the response header check passed.
- Lighthouse desktop: all assertions passed across 15 runs covering home,
  login, search, privacy, and terms. Performance scored 0.99-1.00;
  accessibility, SEO, and PWA each scored 1.00. Login best practices scored
  0.96; other pages scored 1.00.
- Lighthouse mobile: all assertions passed across nine runs covering home,
  login, and search. Performance scored 0.90-0.93; accessibility, SEO, and PWA
  each scored 1.00. Reports were exported to separate desktop/mobile folders.
  The Lighthouse 11 `csp-xss` audit returned an informational null score, so
  LHCI does not assert its score; the local nginx response test asserts the
  CSP policy and fresh nonces directly. Other category and timing gates remain.
- Playwright: 22 passed, nine skipped in the default run; 31 passed with
  `SOCIAL_AUTH_E2E=1`, including all nine provider cases.

Backend verification required the three pending repository migrations on the
verified local `parknquik_app_test` database. Tests now accept CI's explicit
database configuration without requiring an untracked `.env.test`. Shared
database fixtures require serial backend suites. Focused test repairs isolate
Resend, assert HTTP 410 for retired client-created payments, and provide the
ListSlot auth mock.

## Performance limitation

Short load, soak, stress, and spike runs passed against a loopback-only test
backend backed by disposable PostgreSQL, knowledge PostgreSQL, and Redis.
Artillery JSON and HTML load/soak reports and k6 JSON stress/spike reports were
generated. A separate short run also passed for the legacy Artillery stress
fixture. The scenarios use seeded listings and login, current read routes, and
HTTP 200 checks; booking and payment writes were removed. The preflight fails
if the seeded routes or credentials are unavailable. No thresholds were
lowered. These short runs verify fixtures and test wiring, not capacity.

Artillery is pinned at 2.0.21 to retain the locally verified `report` command;
it was removed in 2.0.22. See the [official report documentation](https://www.artillery.io/docs/reference/cli/report).
CI caps the existing 24-hour soak at one hour at its original arrival rate to
fit hosted runner limits. Local runs keep the full duration by default.

## Delivery boundary

Changes remain uncommitted on `chore/workflow-seed-alignment`. Repository
instructions require approval before committing or pushing. After publication,
inspect actual PR checks. After merge to `dev`, the approved plan calls for one
seed preview and artifact inspection; live apply remains a separate operator
decision. Local tests do not verify environment protections, remote branch
rules, cloud readiness, or EAS completion behavior against a paid build.
