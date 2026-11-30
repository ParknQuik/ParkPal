# Dev preview release and later promotion

## Current dev guard

The demo in GCP project `parkpal-474417` is the development preview. Its
Cloud Run spend cap is the separate monthly USD 15 budget
`f67951cb-0dd2-46c1-8f76-b4862101c3f0`, scoped to Cloud Run service
`152E-C115-5142`. The existing monthly USD 20 project budget remains an
alerts-only budget. Check that the cap reports **Configured** before a public
release. **Enforced** means Cloud Run usage has paused; hold the release.
Notifications occur automatically at 50%, 80%, and 100%. Gross estimated Cloud
Run charges can exceed the cap briefly because enforcement is delayed. Cloud SQL,
Maps, networking, and other project charges are outside this cap.

Both public dev services have zero minimum and a service maximum of two
instances. Every new revision has a maximum of one. Tagged revisions are
reachable independently of the service cap: audit all tags and their revision
limits before every release. The release script rejects a tagged revision whose
maximum exceeds one. The November 30 audit found backend stable and three
tagged revisions at max one. The web signup tags were recreated from their
original image digests on revisions `parkpal-web-dev-00039-xop` and
`parkpal-web-dev-00040-riz`, each at max one. Stable web traffic remains on
`parkpal-web-dev-00034-sqh`, whose revision maximum is five but whose service
allocation is capped at two. The normal release replaces that stable revision
at max one.

## Development release

1. Merge a focused PR to `dev` after backend limiter, authentication and
   discovery tests, web checks, workflow tests, `actionlint`, and diff review.
   Do not include the separate signup or demo database edits.
2. Confirm the cap is **Configured**. Record the UTC start time for the
   24-hour tester window and compute the exact UTC stop deadline. Start
   `parkpal-demo-db`, verify activation policy `ALWAYS` and
   `/health/ready` returns 200. Record these in the release evidence.
3. The backend push job publishes an image digest with the existing image
   publisher identity. The reusable release job uses
   `parkpal-dev-run-deployer` through the GitHub provider, restricted to
   `dev` and `development`. That identity has Run Developer only on
   `parkpal-backend-dev` and Service Account User only on its current runtime
   account. It must not use the repository-wide GCP key. The web publisher
   continues its existing key until a scoped replacement is provisioned.
4. The release workflow requires the merged source SHA and immutable digest.
   It checks the existing backend's `parkpal-demo-db` attachment and database
   and Redis secret bindings, deploys a tagged candidate with no stable traffic,
   verifies the candidate's digest, one-instance cap, SQL attachment, and
   database-backed health, then moves 100% traffic to it and verifies the stable
   URL. Failure before promotion preserves prior stable traffic; failure after
   promotion attempts to restore the previous revision. It removes its
   candidate tag at the end. A failed rollback needs operator intervention.
5. Exercise ordinary web loading, driver signup, mobile API access, 429 with
   `Retry-After`, Redis failure (503), Google discovery quota, and denied
   unauthenticated admin access. Check stable URLs, every remaining tag and
   revision cap, request counts, 429 rates, and gross Cloud Run charges. Keep a
   future worker private with IAM invoker access only.
6. At the recorded deadline, stop `parkpal-demo-db`. Verify activation policy
   `NEVER`, state `STOPPED`, and the expected API readiness outage. Do not
   leave the database running past the agreed window. A later always-on
   decision needs measured usage and billing evidence.

No database migration is needed for the limiter and deployment-only change.
For a later schema change, approve and run a backward-compatible migration
against the verified environment database before candidate promotion, and
record its result. Never automatically reverse database migrations on rollback.
The old backend workflow's migration target `parkpal-db` must not be used for
this demo.

## Resource ownership and later environments

`seed-infrastructure.yml` apply is gated off by default with
`SEED_INFRA_APPLY_ENABLED` unset. Do not enable it while
`infra/dev-seed/services.tf` still owns `parkpal-backend-dev`. Redesign or
remove that ownership first. The release workflow owns service revisions,
scaling, and traffic; infrastructure owns SQL, IAM, secrets, and foundations.

QA and production use protected PRs `dev → qa` and `qa → main`.
Neither branch push deploys backend or web. Before manually dispatching
staging or production, provision a separate project and set environment
variables `RELEASE_PROJECT_ID`, `RELEASE_REGION`,
`RELEASE_BACKEND_SERVICE`, `RELEASE_WEB_SERVICE`,
`RELEASE_SQL_INSTANCE`, `RUN_WORKLOAD_IDENTITY_PROVIDER`, and
`RUN_DEPLOYER_SERVICE_ACCOUNT`. Provision database, secrets, buckets, service
agent read access to the dev image, environment-scoped publisher and deployer
identities, billing controls, and protected GitHub environments. The backend
dispatch must select the reviewed dev image digest. Web builds from the
environment branch commit with that environment's Vite API URL and Maps values.

Configure separate `staging-promotion` and `production-promotion` GitHub
environments with required human reviewers and `PROMOTION_GATE_ENABLED=true`
only after protection is verified. Candidate jobs run first and report the
tagged URL; promotion jobs wait for environment approval. Before approving,
review the migration result or evidence that none is required, candidate
health, booking and signup smoke tests, rollback path, and budget. A missing
project, identity, SQL target, promotion gate, or approval fails closed.
Initial limits are min zero, service max two, revision max one. Raise capacity
only with measured load and an approved cost projection.
