# Beta Readiness Checklist

**Checklist Updated:** May 25, 2026 (historical evidence snapshot; refresh each gate before approval)
**Status:** Development seed admission and later beta distribution are gated on fresh evidence.
**Historical Baseline:** `dev` at `600a7b5` after PR #161; no open PRs against `dev` as of May 25, 2026. Current branch, PR, and validation state must be checked afresh.

Use the dev seed gate for the invite-only cohort. Use the broader beta gate before public or app-store distribution.

## Required Before the Dev Seed Cohort

Record date, operator, commit and image digest, API and worker revisions, database target, and sanitized logs for each check. No check below is complete until fresh evidence is attached. See the [development seed runbook](DEPLOYMENT.md#development-seed-runbook).

- [ ] Inventory the existing dev database and bindings, web and mobile API URLs, enabled secret version metadata and PayMongo webhook destinations and mode. Record prior traffic and revisions. Verify active booking and payment state before switching databases.
- [ ] Rehearse clean and existing app migrations on an isolated database with `KNOWLEDGE_DATABASE_URL` absent. Demonstrate that the migration guard stops for knowledge tables or an unresolved migration. Verify separate local knowledge migration and startup.
- [ ] Verify a single pinned digest passed migration and staged both revisions. Check production runtime mode, explicit HTTPS CORS allowlist, app-only settings, one instance each, restricted worker ingress and IAM, and numbered Secret Manager bindings.
- [ ] Exercise booking expiry, missed open-time bookings, auto-checkout, reminders and refund retries. Re-deliver an identical Scheduler window and run concurrent deliveries. Verify one effect and durable per-task completion. Check each hourly, daily and Monday UTC slot.
- [ ] Verify cold-start latency and response, PostgreSQL and TLS Redis health, concurrent bookings, bounded DB pools and connection/memory headroom. Verify internal worker OIDC invocation and denied unauthenticated access.
- [ ] Record the API's measured NAT IPv4 and Places key restrictions. Verify approved signed-in autocomplete and resolve, denied unauthenticated search, and restrictions from an unapproved source. Verify client keys in their respective runtimes.
- [ ] In PayMongo sandbox, run booking payment, cancellation, and refund flows. Simulate provider capture followed by a failed database commit. Reconcile and replay the checkout without creating a second payment. Replay a valid webhook and confirm identical final state and no duplicate side effects. Reject malformed or wrong-mode signatures. Verify the live callback and credential version metadata separately before cutover.
- [ ] Confirm PayMongo has activated Hold Then Capture for the eligible live merchant. Demonstrate open-time hold, capture and reconciliation with an approved operator's valid Visa or Mastercard, and exercise the cash option. [PayMongo Hold Then Capture](https://docs.paymongo.com/do/docs/payment-acceptance-hold-then-capture)
- [ ] Confirm uninvited identities cannot register or use booking APIs, and approved identities can set credentials and use the proper client build. Verify email sender and password-reset delivery. Keep the preflight set limited to operators.
- [ ] Restore a backup/PITR point to an isolated instance. Record the restore duration and recovery point, app data validation, and reconciliation of payments/refunds after that point. Rehearse code rollback and drain or disable Scheduler and tagged writer routes before a restore.
- [ ] Demonstrate delivery of alerts for missing or failed scheduled tasks, API errors, database pressure and spend. Verify account scope and notifications for the Upstash spend limit. Name the incident owner.
- [ ] Record a monthly infrastructure projection of $20 or less, excluding Maps and payment-provider usage fees. Review weekly. Keep access invite-only and hold expansion if a check fails or the projection exceeds $20.

## Historical Validation Evidence (May 2026 snapshot; none of these rows establishes current readiness)

| Area | Latest Evidence | Beta Impact |
|------|-----------------|-------------|
| PR queue | `gh pr list --base dev --state open --json number,title,headRefName,updatedAt`: no open PRs against `dev` on May 25, 2026 | PR queue is clear for the current local-first baseline |
| Git hygiene | `git diff --check` passed locally on May 25, 2026 | Formatting whitespace is clean |
| Web tests | `frontend/web npm test -- --run`: 85/85 passing locally on May 25, 2026 after PR #161 stabilized Vitest timeouts; GitHub Frontend Web Tests passed for PR #161 on May 25, 2026 | Historical result; refresh before beta sign-off |
| Mobile tests | `frontend/mobile npx tsc --noEmit`: passing locally on May 25, 2026; `npm --prefix frontend/mobile test -- --runInBand --no-watchman`: 56/56 passing locally on May 25, 2026; targeted booking tests remain 9/9 passing on May 22, 2026 | Historical result; refresh before beta sign-off |
| Mobile TypeScript | Previous drift in `src/navigation/types.ts` and `src/screens/MyBookingsScreen.tsx` was resolved; latest mobile TypeScript passed locally on May 25, 2026 | Historical result; refresh before beta sign-off |
| Backend tests | `backend GCS_BUCKET_NAME=test-bucket npm test -- --runInBand --no-watchman`: 25 suites passed, 494/496 tests passed with 2 skipped locally on May 25, 2026; GitHub Backend Tests passed for PR #161 on May 25, 2026 | Historical result; refresh before beta sign-off |
| Backend Cloud Run health | Last direct `/health` evidence remains May 17, 2026: HTTP 503 degraded from the database check; Redis and Secret Manager were up | Recheck before GCP deployment/beta evidence is signed off |
| Web Cloud Run | Web service previously returned HTTP 200 | Recheck before GCP deployment/beta evidence is signed off |
| API docs | `/api-docs/` previously returned HTTP 200 after redirect | Recheck before GCP deployment/beta evidence is signed off |

## Required Before Beta

For every required gate below, attach fresh evidence tied to a date and commit/build, or record an explicit approved waiver with its scope and owner. Historical evidence above does not satisfy a gate.

### Mobile Build Readiness

- [ ] Confirm `frontend/mobile/eas.json` profiles match dev, preview, and production backend targets.
- [ ] Create fresh iOS and Android internal builds from current `dev`.
- [ ] Run smoke tests on at least one iOS device or simulator and one Android device or emulator.
- [ ] Verify auth, booking creation, booking cancellation, listing creation, image selection/upload, map search, and push-notification fallback in a development build.
- [ ] Capture build numbers, commit SHA, device matrix, and known issues in `STATUS_REPORT.md`.

### Payments

- [ ] Verify the rehearsal target uses sandbox keys and the live cohort uses separate numbered live credentials.
- [ ] Run successful payment flows for GCash, card, GrabPay, Maya, and cash-at-location where supported.
- [ ] Run failed, cancelled, expired, and duplicate payment scenarios.
- [ ] Confirm webhook signature verification and booking/payment state reconciliation.
- [ ] Document any payment method intentionally disabled for beta.

### Email

- [ ] Re-verify transactional delivery for password reset, booking confirmation, booking cancellation, and host/renter notifications.
- [ ] Confirm sender domain and reply-to configuration for `parknquik.com`.
- [ ] Verify email failures are logged without blocking the booking flow.
- [ ] Confirm rate limits and abuse controls for password reset.

### Maps And Location

- [ ] Confirm Google Maps keys are present for backend, web, iOS, and Android surfaces.
- [ ] Verify key restrictions for each platform before distributing builds.
- [ ] Run location permission flows on iOS and Android.
- [ ] Verify search, directions deep links, zone overlays, clustering, and offline fallback behavior.
- [ ] Confirm no hardcoded LAN IPs or local-only map endpoints remain in beta builds.

### Monitoring And Operations

- [ ] Before GCP deployment/beta, confirm Cloud Run backend and web logs are visible in GCP.
- [ ] Add or verify alerts for backend 5xx rate, Cloud SQL availability, payment webhook failures, and email delivery failures.
- [ ] Confirm cost alerts remain active.
- [ ] Define beta incident owner, triage channel, and rollback procedure.
- [ ] Record a health-check run where backend, web, API docs, database, Secret Manager, and email are all healthy.

### Redis

- [x] Redis remains deferred during current local-first stabilization.
- [ ] Verify the development seed uses TLS Redis and observe the configured spend limit and notifications.
- [ ] For environments using Redis fallback, document affected features and accepted performance risks.

### App Store Submission Prerequisites

- [ ] Prepare App Store Connect and Google Play Console app records.
- [ ] Prepare privacy policy, terms of service, support URL, and data-safety disclosures.
- [ ] Create final app icons, splash screens, screenshots, and store descriptions.
- [ ] Confirm bundle IDs/package names, signing credentials, and release channels.
- [ ] Submit only after the beta evidence above is complete and approved.

## Release Gate

Beta can proceed only when:

- No stale PRs are pending against `dev`.
- Web, mobile, and backend validation are green or explicitly risk-accepted.
- Cloud Run backend health is non-degraded before GCP deployment/beta, supported by a fresh health check; a degraded or missing check does not pass without an explicit waiver.
- Payments, email, maps, and monitoring have fresh evidence.
- App-store submission assets and compliance materials are ready.
