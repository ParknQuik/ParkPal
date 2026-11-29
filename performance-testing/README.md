# ParkPal performance checks

The scheduled performance workflow tests a disposable, seeded local backend.
Its four selectable scenarios are Artillery load and soak plus k6 stress and
spike. All requests use current search, listing detail, login, current-user,
and readiness routes. The separate Artillery stress and k6 load scripts use the
same fixture. Automated load runs do not create accounts, bookings, or payments.

## Local setup

Use Node 22.22.2, Artillery 2.0.21, k6 0.57.0, Lighthouse CI 0.13.0,
Chromium, and Docker. The workflow in
[performance-testing.yml](../.github/workflows/performance-testing.yml) is the
source for disposable Postgres, knowledge Postgres, Redis, migration, seed, and
backend start settings. Confirm the database target is disposable before
running `backend/prisma/seed.js`: it deletes existing rows.

The seed supplies `juan@example.com` with password
`TestDev2024!SecurePass` and listings near latitude `14.5312`,
longitude `120.9844`. A preflight search at
`/api/v1/marketplace/search?lat=14.5312&lon=120.9844&radius=5` must
return a nonempty `data` array. The backend readiness route is
`/health/ready`.

## API scenarios

From the repository root, with the disposable backend on port 3000:

```bash
PERFORMANCE_SMOKE=true BASE_URL=http://127.0.0.1:3000 bash .github/scripts/run-performance.sh load
PERFORMANCE_SMOKE=true BASE_URL=http://127.0.0.1:3000 bash .github/scripts/run-performance.sh soak
PERFORMANCE_SMOKE=true BASE_URL=http://127.0.0.1:3000 bash .github/scripts/run-performance.sh stress
PERFORMANCE_SMOKE=true BASE_URL=http://127.0.0.1:3000 bash .github/scripts/run-performance.sh spike
```

`PERFORMANCE_SMOKE=true` reduces each run to a two-second, one-user
wiring check. It does not establish capacity at the configured rates.
Without that flag, load lasts ten minutes, stress and spike use their
configured stages, and local soak lasts 24 hours. CI limits soak to one
hour at the existing arrival rate. Existing latency and error thresholds
are enforced by Artillery's ensure plugin and k6. Response assertions
also make wrong routes or fixture failures exit nonzero.

Artillery JSON reports are written to `performance-testing/reports/`.
Generate HTML with:

```bash
artillery report performance-testing/reports/artillery-load-report.json --output performance-testing/reports/artillery-load-report.html
```

k6 JSON event streams and threshold summaries are written in the same
directory. Full runs should be scheduled only against an isolated test
service, with resource and database monitoring enabled separately.

## Web Lighthouse

Build the web app first. Lighthouse CI starts an nginx container with
`frontend/web/nginx.conf` and `security-headers.conf`, matching the
serving configuration in the deployed image. It checks five desktop URLs
(`/`, `/login`, `/search`, `/privacy`, `/terms`) and three mobile URLs
(`/`, `/login`, `/search`) three times each:

```bash
npm --prefix frontend/web run build
cd performance-testing/lighthouse
lhci autorun
lhci autorun --config=.lighthouserc-mobile.json
```

Desktop and mobile artifacts are saved to `.lighthouseci-desktop/` and
`.lighthouseci-mobile/` respectively. The configured category, timing,
layout-shift, and 1.2 MB total-byte budgets are unchanged. The local
HTTP origin is trusted by Chrome because it is loopback; verify actual
HTTPS behavior on the deployed service separately. nginx response headers
are part of this local check; Vite preview headers are not equivalent.

The workflow uploads Artillery, k6, desktop Lighthouse, and mobile
Lighthouse reports. A green short run verifies scenario wiring and
assertion behavior. It does not demonstrate cloud capacity, production
latency, or release readiness.
