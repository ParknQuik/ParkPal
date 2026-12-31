# Operations

## Deployment and promotion

The deploy-backend and deploy-web workflows in `.github/workflows/` hand an immutable image digest and source SHA to release-candidate.yml. Development uses `dev`; staging and production use reviewed `qa` and `main` dispatches with separately configured projects. A branch name alone does not establish a deployed environment. Mobile binaries use mobile-eas-build.yml and the mobile EAS profiles.

Start from one known revision serving 100% of traffic. Record its name and digest. The release script checks the target project, region, Cloud SQL attachment, database and Redis bindings, and one-instance caps on tagged revisions. Development backend requires a numbered Redis secret version. The candidate initially receives a tagged URL and zero stable traffic.

Review candidate health, signup, booking, rollback readiness and budget before approving the protected environment for promotion. PROMOTION_GATE_ENABLED must be true. The promotion job checks the reviewed revision, prior stable revision, image and source SHA before shifting traffic. The connection-test workflow can exercise tagged web and API revisions together.

## Health and serving revision

Read Cloud Run traffic assignments with the following command, substituting the reviewed target. Use the revision receiving traffic to inspect its image and compare it with the workflow digest.

```sh
gcloud run services describe SERVICE --project PROJECT --region REGION --format='yaml(status.url,status.traffic)'
gcloud run revisions describe REVISION --project PROJECT --region REGION --format='yaml(metadata.name,status.imageDigest,spec.containers[0].image)'
```

Check /health/live, /health/ready and /health. Inspect the reported database and Redis states. Exercise /api/v1/marketplace/search with lat, lon and radius in kilometers. On web, verify the actual API origin, browser CSP and API CORS, then repeat against the stable URLs after promotion.

## Rollback

On failure after a traffic shift, the release script attempts to restore the recorded prior revision and remove the candidate tag. Verify the resulting traffic and repeat health and search checks. If an authorized manual rollback is needed, use `gcloud run services update-traffic SERVICE --to-revisions PRIOR_REVISION=100 --project PROJECT --region REGION`, then verify the serving revision again. Traffic rollback leaves database migrations in place.

## Configuration and security verification

Inspect `.github/workflows/deploy-backend.yml`, `deploy-web.yml`, `release-candidate.yml`, `.github/scripts/release-candidate.sh`, and `connection-test.yml` for the requested environment. Verify actual service/revision configuration rather than historical environment examples. Check numbered secret bindings and runtime identity access as metadata; never retrieve or print credential values. Keep the old stable revision and its secret versions available until rollback is verified. Prefer narrowly scoped OIDC identities and preserve repository/ref/environment restrictions.

The development backend uses the `parkpal-demo-db` SQL attachment and numbered `parkpal-dev-upstash-redis-url` Redis binding. Redis uses TCP `rediss://` with certificate verification and the system trust store by default; never disable verification to recover connectivity. API `CORS_ALLOWED_ORIGINS`, the built web `VITE_API_BASE_URL`, and browser CSP `connect-src` must allow the same intended API destination. Maps keys have platform/API restrictions; web keys are public client configuration, backend secrets are not. Secret rotation requires checking all consumers and rollout/rollback bindings; an old note about `latest` is not evidence of automatic runtime refresh.

Treat invite-only signup configuration, auth, rate limiting, unauthenticated admin denial, health, and discovery as release acceptance checks. For the Redis candidate verify real rate-limit behavior (including 429 and `Retry-After`) and failure behavior, not only PING. Candidate web and API must be tested together before stable promotion. Keep schema changes backward compatible and record migration results against the exact target; traffic rollback does not reverse migrations.

## Cost and resource safeguards

For the development preview retain the existing USD 20/month whole-project forecast gate; refresh actual billing, forecast, currency, exclusions, and any external Redis cost before staging and promotion. A project budget is alerts only. Verify the separate Cloud Run spend-cap configuration and status; do not treat it as covering SQL, Maps, networking, or other services. Report billed totals, forecasts, and resource-based estimates separately with observation times. Never treat historical costs or a configured limit as proof of current spend.

Audit service limits and every reachable tagged revision: the release script checks revision max one and preserves min-zero/service-max-two safeguards. Confirm Upstash still shows Free, its current limits/usage, and account payment-method state; do not upgrade or add a payment method as part of validation. Keep the demo database within the approved operating scope; recheck current authorization and measured forecast before changing its lifecycle. Do not revive a historical 24-hour stop deadline without a current agreement.

`seed-infrastructure.yml` apply is disabled by default. Do not enable while infrastructure and the release workflow both own service revisions/scaling/traffic; reconcile ownership first. Recheck projects, IAM, billing controls, protected environments, SQL, and secrets before staging/production. Missing live access leaves those checks unverified; it does not justify bypassing the promotion gate.
