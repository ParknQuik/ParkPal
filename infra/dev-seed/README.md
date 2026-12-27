# Development seed infrastructure

OpenTofu owns only `parkpal-474417` / `asia-southeast1`. Staging and production
remain in the existing deployment workflow. Preview bootstrap may create only
the state and authentication prerequisites; OpenTofu apply remains a separate
reviewed operation. The $20/month limit is a release gate, not a
cost guarantee: include SQL storage/backups/PITR, NAT/IP, requests, builds,
buckets, egress and Upstash in a current projection. See the
[seed runbook](../../docs/DEPLOYMENT.md#budget-alerts-and-scaling).

## Ownership and safety

The root manages APIs, networking/NAT, SQL/database, four runtime accounts,
scoped IAM, two private buckets, API/worker, a migration job and three OIDC
Scheduler jobs. Secret **values**, SQL passwords/users/grants, Upstash, images,
WIF bootstrap and state bucket remain outside this state. Pre-create secret
containers/versions using the existing secure procedure. No secret-version data
source reads payloads. Inputs and saved plans contain metadata, so still restrict
artifact/state access. Places is absent from IAM and service bindings by default;
only supply its version after observing hosted API egress and restricting its
credential to that IP. Do not provision the Places credential from this module.

SQL uses PostgreSQL 16 Enterprise, zonal db-f1-micro, fixed 10 GiB SSD, daily
04:00 UTC backups (seven retained), seven days PITR, connector enforcement and
no authorized networks. Fixed disk size controls automatic cost growth; disk
pressure alerts and operator intervention are required. DB and bucket deletion
are blocked. Review imported settings rather than accepting replacement.

API and worker use request CPU, 512 MiB, zero minimum and one maximum instance
per service and per revision; concurrency 20/1. Review capacity during staging.
API uses all-traffic Direct VPC egress through the static NAT; worker stays private
with authenticated Scheduler invocation. The authoritative worker IAM policy
removes other invokers: review that change explicitly during adoption.

For Redis TLS, provision a numbered version for `parkpal-seed-redis-url`
(`rediss://` connection URL). The backend verifies the server certificate with
the system trust store by default. If the Redis provider uses a private CA,
also provide a numbered `parkpal-seed-redis-ca` version; only then does the API
receive `REDIS_CA`. Keep the Redis URL and optional CA contents out of Terraform
inputs, plans, and logs. Secret values and Redis server provisioning remain
operator-managed; review the current cost projection before creating resources.

## One-time bootstrap (authorized operator)

Choose a globally unique state bucket in this project. This is a cost-bearing
operation requiring explicit infrastructure approval; these commands are a runbook.

```bash
export STATE_BUCKET=REPLACE_WITH_APPROVED_STATE_BUCKET
export PROJECT_ID=parkpal-474417
gcloud storage buckets create "gs://$STATE_BUCKET" --project="$PROJECT_ID" \
  --location=asia-southeast1 --uniform-bucket-level-access \
  --public-access-prevention
gcloud storage buckets update "gs://$STATE_BUCKET" --versioning
```

The [GCS backend](https://opentofu.org/docs/language/settings/backends/gcs/)
requires this bucket to exist and supports locking. Restrict bucket-level
`roles/storage.objectAdmin` to the plan/apply identities and designated recovery
operators (planning needs lock-object writes). No public access, no secret values,
no lifecycle deletion of state history without a reviewed retention policy.

Create separate WIF identities for image publication, planning and applying.
Use repository **numeric ID**, approved owner ID, `refs/heads/dev`, and exact
GitHub OIDC subjects/attribute conditions. Plan subject is
`repo:OWNER/REPO:ref:refs/heads/dev`; apply subject is
`repo:OWNER/REPO:environment:development-infrastructure`, with an additional
mapped `assertion.ref == refs/heads/dev` condition. Grant
`roles/iam.workloadIdentityUser` only to those principal bindings. Never let the
plan or image identity impersonate the apply account.

Plan identity: resource/configuration read permissions (Viewer plus IAM policy
and secret-version **metadata** read permissions as necessary), backend object
access for locks/state, no resource writes or secret payload access. Apply
identity: narrowly scoped permissions to manage the listed resource types,
project IAM members and APIs, runtime account act-as, Run services/jobs/IAM,
Scheduler, SQL, network/NAT, bucket IAM and secret IAM. Bootstrap operators must
review a custom role or scoped service roles; do not grant Owner/Editor or secret
payload access. Managing IAM is privileged; restrict WIF and environment reviewers.
Grant the Cloud Run service agent required network access, and retain the normal
Cloud Scheduler service-agent role for OIDC. APIs must be enabled by bootstrap if
needed to create WIF/deployer identities. The module subsequently adopts them.

Create `development-infrastructure` **before any apply dispatch**, require
reviewers, prevent self-review, restrict deployment branches to `dev`, and
disable admin bypass where supported. A preview with `apply=false` can run
without this environment; its artifact is marked not applicable while seed
secret versions are unprovisioned. An apply request fails if reviewer protection
is missing or cannot be inspected. The apply identity's WIF condition must
require this exact environment; YAML alone cannot create GitHub approval
protections.

Repository variables used by plan: `SEED_WORKLOAD_IDENTITY_PROVIDER`,
`SEED_TOFU_PLAN_SERVICE_ACCOUNT`, `SEED_STATE_BUCKET`, `SEED_TOFU_INPUTS`.
Protected environment variable: `SEED_TOFU_APPLY_SERVICE_ACCOUNT` (and the same
state bucket/provider if overridden). `SEED_TOFU_INPUTS` is the JSON equivalent
of `seed.tfvars.example`, **excluding image**. Preview may use numbered,
unprovisioned seed references for design review only; apply requires every
referenced version to exist and be enabled. Use real bucket names, SQL name,
and observed prior revision traffic. Do not put
credentials in variables. The image workflow retains the existing `development`
environment and image publisher identity, with registry push permissions only.

## Inventory and import before management

Capture current service descriptions, traffic, IAM, API enablement, network,
SQL settings, bucket locations/IAM and all relevant resource names with read-only
`gcloud ... describe/list` commands. Store snapshots in restricted operator
storage. Copy examples to ignored local files and fill actual metadata:

```bash
cd infra/dev-seed
cp backend.tfbackend.example backend.tfbackend
cp seed.tfvars.example seed.auto.tfvars
tofu init -backend-config=backend.tfbackend
tofu fmt -check
tofu validate
```

The checked-in import block **requires** adoption of the existing
`parkpal-backend-dev`. It is idempotent once in state. Do not remove it to make a
failed import become a create. For every other resource already present, perform
an explicit `tofu import ADDRESS ID` before the first normal apply (state writes,
no remote provisioning), or add a reviewed import block. Examples:

| Address | Import ID |
| --- | --- |
| `google_cloud_run_v2_service.seed["worker"]` | `projects/parkpal-474417/locations/asia-southeast1/services/parkpal-backend-dev-worker` |
| `google_cloud_run_v2_job.migrate` | `projects/parkpal-474417/locations/asia-southeast1/jobs/parkpal-seed-migrate` |
| `google_project_service.seed["compute.googleapis.com"]` | `parkpal-474417/compute.googleapis.com` (repeat for each enabled API) |
| `google_compute_network.seed` | `projects/parkpal-474417/global/networks/parkpal-seed-vpc` |
| `google_compute_subnetwork.run` | `projects/parkpal-474417/regions/asia-southeast1/subnetworks/parkpal-seed-run` |
| `google_compute_address.egress` | `projects/parkpal-474417/regions/asia-southeast1/addresses/parkpal-seed-egress` |
| `google_compute_router.seed` | `projects/parkpal-474417/regions/asia-southeast1/routers/parkpal-seed-router` |
| `google_compute_router_nat.seed` | `parkpal-474417/asia-southeast1/parkpal-seed-router/parkpal-seed-nat` |
| `google_sql_database_instance.seed` | `projects/parkpal-474417/instances/INSTANCE` |
| `google_sql_database.seed` | `projects/parkpal-474417/instances/INSTANCE/databases/parkpal_seed` |
| `google_storage_bucket.seed["photos"]` / `["extracts"]` | Actual bucket name |
| `google_service_account.seed["api"]` (repeat four accounts) | `projects/parkpal-474417/serviceAccounts/parkpal-seed-api@parkpal-474417.iam.gserviceaccount.com` |
| `google_cloud_scheduler_job.seed["booking"]` (repeat three jobs) | `projects/parkpal-474417/locations/asia-southeast1/jobs/parkpal-seed-booking` |

Import existing IAM members using the provider's resource-specific
`RESOURCE role member` format (project IAM: `PROJECT role member`; bucket IAM:
`BUCKET role member`; service account IAM: `ACCOUNT_RESOURCE role member`; secret
IAM: `projects/PROJECT/secrets/NAME role member`; Run IAM: full service ID plus
role/member). The authoritative worker IAM policy imports by full service ID.
Quote addresses and IDs containing spaces. Inspect each plan for IAM changes.
Never import staging/production resources or use `-target` to skip the review.
Bucket location and subnet CIDR must match inventory; adjust intended inputs/code
before adoption rather than replacing storage or network resources.

## Preview, apply and rollout

1. Dispatch `deploy-backend.yml` from `dev` with `environment=development` and
   `apply=false` (the default). It builds the seed image, passes its digest to
   `seed-infrastructure.yml` as a reusable workflow, and uploads the saved plan
   and text for review. Confirm existing API import/update, only intended seed
   resources, no deletion/replacement, existing names/settings and preserved API
   traffic. The plan checker rejects deletion, wrong region/project, secret-value
   resource types and API creation. It does not replace human settings review.
2. For apply, provide the approved release-evidence URL and select `apply=true`.
   Review **that run's newly generated saved plan**
   before approving `development-infrastructure`. The apply job consumes that
   exact binary artifact, not a re-plan. State locking and workflow concurrency
   serialize operations; stale saved plans must be regenerated and reviewed.
   CI commits the provider lock file and initializes it read-only.
3. After apply, the workflow executes the managed migration job and verifies
   `/health/ready`, explicit pinned API traffic and paused Scheduler jobs.
   Migrations must remain compatible with the old API. Never deploy/update the
   managed job with gcloud. Traffic promotion, candidate tags and Scheduler
   enablement remain separate saved-plan reviews.
4. Read `latest_revisions` output. Pin worker traffic after its first creation.
   Add an API traffic entry with the exact candidate revision, `percent=0` and a
   private operator tag, retaining 100 percent on the old revision. Review/apply
   a new saved plan. Tagged URLs are live write paths; restrict knowledge of the
   URL and preserve the invite allowlist. Smoke database/Redis health and run
   operator-only checks. If verifying egress requires hosted resources, do that
   under separate explicit rehearsal approval; do not claim all release gates
   passed to bypass this workflow's evidence requirement.
6. Verify Places egress, PayMongo sandbox and eligible live payment checks from
   the seed runbook, PITR restore/reconciliation, alert delivery, fresh extracts,
   and a current <= USD20/month projection. Promotion is a separate reviewed
   change of explicit `api_traffic`/`worker_traffic` revisions. Pause and drain
   workers, retire legacy cron and drain old API instances before scheduled work.
   After stable-endpoint checks, set `release_checks_approved=true` and
   `scheduler_paused=false` through another reviewed plan. Never use LATEST
   traffic. Remove candidate tags through the same inputs after verification.

## Recovery

For an incident, `seed-scheduler.sh pause` remains an emergency stop; it cannot
configure/resume jobs. Record that drift and set `scheduler_paused=true` before
any next plan. Roll back image, pinned secret versions and explicit traffic inputs
to the recorded known-good values via a reviewed saved plan. Restoring an old
API can re-enable cron/public registration: freeze ingress and follow the
[seed recovery runbook](../../docs/DEPLOYMENT.md). Do not automatically reverse DB
migrations or replay payment jobs; restore to a separate SQL instance, reconcile
payments and change credential versions only after operator review.

For a lost runner, verify no active apply before force-unlocking its specific
lock ID. For state corruption, stop workflows, retain the current object and
recover a known GCS object version under operator review; check lineage/serial
and run a refresh-only plan before continuing. Never blindly force-push state.
Re-import resources if needed; deleting state never deletes or repairs resources.
No normal workflow destroys SQL/buckets or disables shared project APIs.

## Local verification

`tofu init -backend=false`, `tofu fmt -check`, and `tofu validate` need no cloud
mutation. Provider installation needs network access. A real saved plan requires
approved inputs, backend bootstrap, read credentials and complete import inventory:

```bash
tofu plan -lock-timeout=5m -out=seed.tfplan
tofu show -json seed.tfplan > /tmp/seed-plan.json
python3 ../../.github/scripts/check-seed-plan.py /tmp/seed-plan.json
```

Never call a mocked/offline plan proof of live adoption or release readiness.

Run `TOFU_BIN=/path/to/tofu bash .github/scripts/test-seed-infrastructure.sh`
from the repository root after provider initialization. It copies configuration
to a temporary directory and omits only `imports.tf`, because OpenTofu 1.13's
mock runner crashes on import blocks. Production validation and saved plans retain
the mandatory API import. These mock plans test defaults and rejected unsafe
inputs, not real adoption. Run `python3 .github/scripts/test-check-seed-plan.py`
for the saved-plan rejection checks.
