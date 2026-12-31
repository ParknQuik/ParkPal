# Development

## Local development setup

Install Node.js with npm (CI uses Node 22.22.2), PostgreSQL, pgvector for the knowledge database, and Redis. Run `npm ci` in the root and in each package you will use. Run the following package commands from their respective directories.

In `backend/`, copy `.env.example` to `.env` on first setup. Set `DATABASE_URL` to a disposable local application database and `KNOWLEDGE_DATABASE_URL` to a separate local database with vector support. Set `REDIS_URL` and local JWT and QR secrets. Configure provider keys only for the integrations you intend to exercise.

## Database and startup

Create the databases named in the URLs, start Redis, then run `npm run prisma:generate` and `npm run db:migrate` in `backend/`. The migrations live under `prisma/migrations/` and `prisma/knowledge/migrations/`. Run `npm run dev`. The example listens on port 3001.

In `frontend/web/`, copy `.env.example` to `.env.local`, set `VITE_API_BASE_URL=http://localhost:3001/api/v1`, configure browser Maps credentials for map features, and run `npm run dev`. Open the URL Vite prints.

For Maps setup, run `npm run maps:check` at the root. Use distinct credentials restricted to the web origin, Android package and signing certificate, iOS bundle ID, and backend API as appropriate. Keep the existing deployed restrictions when rotating credentials. Preview local sync with `npm run maps:sync -- --target local` before applying it.

## Tests

From the root run `npm run contract:test` for API contract consistency. In the backend use a dedicated test database and `.env.test.example` as the configuration reference, then run `npm test -- --runInBand`. In the web package run `npm test -- --run` and `npm run type-check`. In mobile run `npm test -- --runInBand` and `npx tsc --noEmit`.

## Two-phone mobile demo

Use compatible installed development clients and put both phones and the Metro host on the same LAN. In `frontend/mobile/.env.local` preserve native auth and Maps settings, set `EXPO_PUBLIC_ENV=development` and point `EXPO_PUBLIC_API_URL` to the verified development HTTPS API including `/api/v1`. From the mobile package run `npm run env:check` and `npm run start:no-fetch -- --dev-client --lan --clear --port 8081`. Enter `http://<computer-LAN-IP>:8081` in each client's development-server selector. Metro serves the working-tree JavaScript. The phones contact the API directly.

For authorized demo preparation, verify the serving API revision, invite-only mode, and the real invite allowlist before provisioning. The scripts reject CI/Cloud Run execution, require both configured demo emails, and require the `parkpal_demo` database over a verified Cloud SQL Auth Proxy Unix socket for project `parkpal-474417`, region `asia-southeast1`, instance `parkpal-demo-db`. Pass database and invite values securely; do not log them.

From `backend/`, run `rtk node scripts/provision-dev-test-accounts.js --credentials-file /private/tmp/parkpal-new-demo-credentials.json` with a fresh absolute temporary credential path, then `rtk node scripts/provision-dev-demo-spaces.js`. Existing passwords are preserved; only new accounts receive temporary credentials in an exclusive mode-0600 file outside the repository. Keep that file and reconcile both accounts after an uncertain transaction before any retry. The listing script creates or reuses ten synthetic SJDM listings and rejects identifier collisions without resetting existing bookings. Verify the current scripts before using them.

Sign in as host and driver, complete required password change when prompted, check map and list discovery near 14.843192, 121.036866, make one cash booking, verify host visibility, then cancel through the app. See [current acceptance](current-state.md#mobile-demo-acceptance) for work that remains unverified.

## Migration boundaries

Application and knowledge databases have separate Prisma schemas. `rtk npm run db:migrate` invokes the migration helper for both; `db:migrate:app` targets application data and `knowledge:migrate` targets the knowledge schema. Verify both database targets before executing. Preserve migration checksums. The helper checks for legacy RAG tables before resolving the historical app migration; do not bypass that guard or assume a traffic rollback reverses schema changes. See [migration helper](../backend/scripts/migrate-databases.js).

## Environment and diagnostics

Use local ignored environment files for development and configured Cloud Run environment/Secret Manager references for deployments. Inspect the actual loader and `.env.example` before switching environments; do not copy historical production examples over local configuration. Never print credentials to diagnose a target. Restrict Maps keys by platform and API. Keep backend keys separate from client keys, limit CORS to intended origins, and preserve TLS verification for Redis. See [release configuration verification](operations.md#configuration-and-security-verification).

The backend has no lint, build, or typecheck script; select its Jest tests from `backend/package.json`. For auth failures inspect the intended local database and seed state before changing authentication. Run `rtk npm run seed` only when intentionally reseeding a disposable local database. Avoid hosted data as a workaround for local test setup. For sandboxed Jest use `--watchman=false` when needed. See [test selection skill](../.agents/skills/test-runner/SKILL.md).
