# ParkPal Deployment Guide

For the current 24-hour demo preview and guarded dev release, use the
[dev preview release runbook](DEV_PREVIEW_RELEASE.md). The seed instructions
below describe a separate unfinished infrastructure design and must not be
applied to the demo service.

## Table of Contents

1. [Development seed runbook](#development-seed-runbook)
2. [Overview](#overview)
3. [Current Deployment Status](#current-deployment-status)
4. [GCP Infrastructure](#gcp-infrastructure)
5. [Backend Deployment](#backend-deployment)
6. [Frontend Deployment](#frontend-deployment)
7. [Database Migrations](#database-migrations)
8. [CI/CD Pipeline](#cicd-pipeline)
9. [Troubleshooting](#troubleshooting)

---

## Development seed runbook

The seed uses the existing `parkpal-backend-dev` service in `parkpal-474417`,
Singapore (`asia-southeast1`), with a private `parkpal-backend-dev-worker` and
dedicated `parkpal_seed` database. GitHub uses the `development` environment on
`dev`. The API and worker use production runtime settings, request-based billing,
one vCPU and 512 MiB. The API has a service maximum of two and a revision
maximum of one; the worker has a maximum of one for both. Both use zero minimum
instances. The worker's concurrency is one.
Only the worker runs hosted scheduled work. Knowledge stays local.

### Inventory and rehearsal

Record the UTC time, active API traffic and image digests, Cloud SQL and
database identity, secret **version metadata**, actual web and EAS client API
URLs, and PayMongo live and sandbox webhook IDs, events and destinations.
Keep secret payloads out of the record and check for active bookings, unsettled
payments and producers using the legacy database before changing targets.
Verify the current stable API and web origins,
`https://parkpal-backend-dev-cxntrkjjmq-as.a.run.app` and
`https://parkpal-web-dev-cxntrkjjmq-as.a.run.app`.

Read-only preflight on November 21, 2026 found API revision
`parkpal-backend-dev-00046-gfh` at 100%, with a
`parkpal-474417:asia-southeast1:parkpal-db` attachment. Cloud SQL listed no
instances, and the Compute and Cloud Scheduler APIs were disabled. Recheck
these observations before setup. If the prior environment contains real data,
rehearse an approved transfer or restore and reconcile payments before cutover.

Use a named isolated database such as `parkpal_rehearsal`, isolated Redis,
controlled email recipients and PayMongo sandbox keys and webhook. For a hosted
worker rehearsal, use a distinct private service, distinct Scheduler names,
`PAYMONGO_MODE=test` and the candidate digest. Verify guarded app-only migrations
on both a clean database and a representative existing app-only database, with
`KNOWLEDGE_DATABASE_URL` absent. Verify knowledge tables or unresolved migrations
halt rollout. Verify local knowledge startup with both database URLs and
`npm --prefix backend run db:migrate`. Run fixtures and reset commands only on
the isolated target. Exercise cold starts, booking concurrency, the scheduled
work, webhooks and a database restore before promoting the seed.

For the hosted rehearsal, create separate API and worker services named
`parkpal-rehearsal-api` and `parkpal-rehearsal-worker` with separate runtime
accounts. Use `CLOUD_SQL_CONNECTION_NAME` and `CLOUD_SQL_DATABASE_NAME=parkpal_rehearsal`
on migration, API and worker. On strict runtime set `APP_ENV=development`,
`NODE_ENV=production`, `KNOWLEDGE_ENABLED=false`,
`ENABLE_IN_PROCESS_CRON=false` and `PAYMONGO_MODE=test`. Bind only pinned
rehearsal database, OAuth, sandbox payment, email and Redis settings.
Configure the worker's `WORKER_SCHEDULER_JOB_PREFIX=parkpal-rehearsal`
and use the three worker paths and UTC schedules from the seed script.
Target the rehearsal worker's own default URL for OIDC and its own Invoker
account. Point sandbox PayMongo at the rehearsal API's webhook. Confirm the
stable dev API retains its current revisions and bindings during rehearsal.

### Prepare the seed resources

- Provision or verify a Singapore Enterprise PostgreSQL `db-f1-micro` instance
  with 10 GiB SSD, instance deletion protection, daily backups and PITR.
  Use Cloud SQL Connector access without authorized public networks. Create
  `parkpal_seed` and separate PostgreSQL owners/logins for migration, API,
  and worker. The migration login owns the app schema and configures default
  privileges. Scope each runtime login to the tables and sequences it needs.

  SQL and database creation/adoption now belongs to
  [OpenTofu](../infra/dev-seed/README.md). Import existing resources and review
  their settings before applying; do not create/update them independently.

- Start Prisma pools at three connections for the API, two for the worker,
  and one for migration, plus one migration guard connection. Measure actual
  PostgreSQL connection and memory headroom under load. Count all active and
  staged revisions, reserved connections, migration and operators when
  checking the limit. Store credential URLs with encoded usernames/passwords
  and Cloud SQL socket query parameters, for example:

  ```text
  postgresql://ROLE:ENCODED_PASSWORD@localhost/parkpal_seed?host=/cloudsql/parkpal-474417:asia-southeast1:SQL_INSTANCE&schema=public&connection_limit=3&pool_timeout=10&connect_timeout=10&socket_timeout=30
  ```

- Prepare Direct VPC egress and the restricted Places key using the
  [Google Maps seed egress steps](GOOGLE_MAPS_SETUP.md#development-seed-egress).
  Provision pay-as-you-go Upstash Redis with a `rediss://` TLS URL, a spend cap,
  and usage alerts. Use private, separate photo and extract buckets. Publish
  a fresh `ph-metro-manila.geojson` before Monday 03:00 UTC from the trusted
  `backend/scripts/prepare-osm-extract.py` job. The worker mounts it read-only.
- Use these separately scoped service accounts in `parkpal-474417`.

| Identity | Access |
| --- | --- |
| `parkpal-seed-api` | Cloud SQL Client, accessor on the API's secrets, and object access limited to the photo bucket. Scope any required `iam.serviceAccounts.signBlob` permission to this account. |
| `parkpal-seed-worker` | Cloud SQL Client, accessor on its database URL and live PayMongo secret, and Object Viewer on the extract bucket. |
| `parkpal-seed-migrate` | Cloud SQL Client and accessor on the migration database URL only. |
| `parkpal-seed-scheduler` | Cloud Run Invoker on the worker only. Retain the normal Cloud Scheduler service-agent role for OIDC. |
| Seed deployer | Workload Identity Federation through the approved repository's `dev` branch and `development` environment, image push to the backend Artifact Registry repository, read access to resource/version metadata, Cloud Run deploy and Jobs execution, and act-as on the API, worker and migration accounts. |

In GitHub, protect the `development` environment and require operator approval.
Set `SEED_WORKLOAD_IDENTITY_PROVIDER` and `SEED_DEPLOYER_SERVICE_ACCOUNT` to
the dedicated deployer's provider and account. Configure `SEED_SQL_INSTANCE`
(short instance ID), `SEED_FRONTEND_URL` (HTTPS web origin for payment and
email redirects), `SEED_CORS_ALLOWED_ORIGINS` (comma-separated exact HTTPS
origins including the client web origin), `SEED_PHOTO_BUCKET`, and
`SEED_EXTRACT_BUCKET`. Configure only verified OAuth client IDs. Set
`SEED_SECRET_VERSIONS` to a JSON object mapping these names to their enabled
numeric versions.

| Secret name | Where used |
| --- | --- |
| `parkpal-seed-api-database-url` | API `DATABASE_URL` |
| `parkpal-seed-worker-database-url` | Worker `DATABASE_URL` |
| `parkpal-seed-migration-database-url` | Migration `DATABASE_URL` |
| `parkpal-seed-paymongo-secret-key` | Both services, same live `sk_live_` key |
| `parkpal-seed-paymongo-public-key` and `parkpal-seed-paymongo-webhook-secret` | API, matching live `pk_live_` key and webhook signing secret |
| `parkpal-seed-jwt-secret`, `parkpal-seed-admin-mfa-encryption-key`, and `parkpal-seed-qr-secret` | API |
| `parkpal-seed-redis-url` and `parkpal-seed-resend-api-key` | API |
| `parkpal-seed-google-maps-api-key` | API legacy Maps client configuration |
| `parkpal-seed-invited-emails` | API, comma-separated approved users and operators |
| `parkpal-seed-facebook-app-secret` | API when `FACEBOOK_APP_ID` is configured |

The restricted Places key has a separate `GOOGLE_PLACES_SECRET_VERSION` pin.
Keep prior versions enabled. Cloud Run injects pinned values and the runtime
disables dynamic `latest` lookups. Verify live PayMongo registration and event
subscriptions for the stable API's `/api/v1/payments/webhook`. Keep sandbox
credentials and fixtures out of the live services and migration job.
Confirm PayMongo enabled Hold Then Capture on the eligible live merchant
account. Open-time checkout supports cash or manual capture with Visa or
Mastercard. Before invitations, demonstrate live authorization and capture
with an approved operator's eligible card and verify payment/booking
reconciliation. [PayMongo Hold Then Capture](https://docs.paymongo.com/do/docs/payment-acceptance-hold-then-capture)

### Stage and cut over

OpenTofu now owns the development resources. Follow
[the infrastructure adoption and rollout runbook](../infra/dev-seed/README.md)
for bootstrap, imports and the protected saved-plan workflow. The commands in
older deployment evidence describe the former imperative workflow.

1. Dispatch `deploy-backend.yml` from `dev` with `environment=development`.
   The workflow builds the immutable seed image and passes its digest directly
   to the reusable OpenTofu workflow. `apply=false` is the default: review the
   saved plan artifact and import existing resources before applying. For an
   apply, provide the release-evidence URL and select `apply=true`; the
   `development-infrastructure` reviewers approve that run's exact saved plan.
   After approval, the workflow applies it, executes `parkpal-seed-migrate`,
   checks `/health/ready`, confirms API traffic stays pinned to explicit
   revisions, and confirms all seed Scheduler jobs remain paused. It does not
   promote traffic or enable Scheduler. First creation of the private worker
   can use its latest revision without scheduled callers.
2. Use subsequent, separately reviewed OpenTofu plans to add an
   operator-only candidate tag to the exact new API revision. Check database
   and Redis health, egress and the release checklist through that tag.
   For promotion, pause/drain workers and retire legacy cron before overlap;
   update explicit API and worker traffic inputs through another saved plan.
   Verify stable endpoints, then approve a plan with Scheduler enabled.
   Remove candidate tags through the same inputs when verification is complete.

   The three UTC OIDC jobs POST to the default worker URL. Booking ticks every
   five minutes, with reminders at ten and auto-checkout at 30 minute
   intervals. Hourly aggregation runs at minute 05. Maintenance ticks every 15
   minutes between 02:00 and 03:45. Metrics retention runs at 02:15,
   coordinate cleanup at 02:30, and regional refresh Mondays at 03:00.
4. Add cohort accounts after stable-endpoint, restore, monitoring, and budget
   checks pass. With a secure operator Cloud SQL connection to the verified
   database, seed allowlist, and `SEED_INVITE_ONLY=true`, run from `backend`:

   ```bash
   node scripts/provision-seed-driver.js parkpal_seed "$INVITEE_EMAIL" "$INVITEE_NAME"
   ```

   The approved identity uses password reset to set a private credential.
   Verify the Resend sender and reset link. Self-service signups are closed.
   Keep operators and separately provisioned hosts on the same allowlist.

### Budget, alerts, and scaling

| Driver | Monthly USD planning assumption |
| --- | --- |
| Shared-core Cloud SQL and 10 GiB SSD | About $13.11 for 730 hours before backups and PITR. Five-minute jobs keep the database active. The shared-core tier has no SLA. |
| Public NAT and static IPv4 | About $4–$5 at low usage. The address alone is $3.65 at $0.005/hour for 730 hours. Assignments, processing, and transfer vary. |
| Upstash pay-as-you-go | $0.20 per 100,000 commands. |
| Cloud Scheduler | Three jobs. $0.30 if the billing account already uses all three free jobs. |
| API and worker compute, backups, transfer, and related services | Fit within the remaining margin after actual usage and applicable free tiers. |

Measure spend before admitting users and review the month-end projection
weekly. Hold cohort expansion if a release check fails or the projection
exceeds $20, excluding Maps and payment-provider usage fees. Configure Cloud
Billing notifications for 50%, 90%, and 100% of actual budget and 100%
forecast, scoped to the seed where available. Upstash has its own cap and
alerts. [Cloud SQL pricing](https://cloud.google.com/sql/pricing) ·
[Shared-core limits](https://docs.cloud.google.com/sql/docs/postgres/faq) ·
[Cloud Run pricing](https://cloud.google.com/run/pricing) ·
[Cloud NAT pricing](https://cloud.google.com/nat/pricing) ·
[Cloud Scheduler pricing](https://cloud.google.com/scheduler/pricing) ·
[Upstash pricing](https://upstash.com/pricing/redis)

Set `SEED_SQL_INSTANCE`, `SEED_MONITORING_CHANNEL` (full Monitoring channel
resource name) and `SEED_SQL_CONNECTION_THRESHOLD` (a measured alert
threshold) for `bash .github/scripts/configure-seed-alerts.sh --preview`.
Review the output and use `--apply` with an authorized operator. Test delivery
of the API and worker error, missing-job, and Cloud SQL pressure alerts. Record
the worker's first successful completion, which starts Monitoring's absence
window. Check exact daily and weekly task windows against the durable run
ledger. Also track webhook delivery, Cloud SQL availability, and disk use.
Before raising the API replica cap, verify aggregate pool capacity, memory,
concurrent bookings and cross-replica WebSocket fan-out/reconnect under load.
Recalculate spend.

### Roll back and restore

Freeze invitations, pause and drain scheduled work, then route to recorded
compatible revisions with their original versions still enabled. Remove all
candidate API tags from the public service, since they can still write even
with zero stable traffic.

```bash
bash .github/scripts/seed-scheduler.sh pause
# Use the comma-separated tags from the API service traffic listing.
gcloud run services update-traffic parkpal-backend-dev \
  --remove-tags="$CANDIDATE_TAGS" --region=asia-southeast1 --project=parkpal-474417
gcloud run services update-traffic parkpal-backend-dev \
  --to-revisions="$PRIOR_API_REVISION=100" --region=asia-southeast1 --project=parkpal-474417
# Only when a prior compatible worker existed.
gcloud run services update-traffic parkpal-backend-dev-worker \
  --to-revisions="$PRIOR_WORKER_REVISION=100" --region=asia-southeast1 --project=parkpal-474417
```

When restoring the pre-seed API, freeze cohort access at ingress first and
keep Scheduler paused. That API can allow public registration and run its
own cron, and its last observed health returned HTTP 503. Route to it only
after verifying its database and payment callback, or keep the stable endpoint
in maintenance while repairing the seed. Restore recorded service-level scale
settings if the prior release requires them. Resume jobs only after checking
that the restored API and worker are compatible. Reconcile uncertain refunds
before changing PayMongo key versions because the provider scopes idempotency
to the secret key.

Handle database recovery separately. Stop booking and payment writers and
scheduled work while retaining provider events. Clone to a new Cloud SQL
instance at the chosen UTC restore point.

```bash
gcloud sql instances clone "$SEED_SQL_INSTANCE" "$RESTORE_INSTANCE" \
  --point-in-time="$RESTORE_TIMESTAMP_UTC" --project=parkpal-474417
```

Verify schema and data and reconcile
every provider payment, webhook, and refund between that point and
resumption. Point reviewed, numbered database secrets to the verified restore
and stage and promote a compatible pair. Keep the original instance through
reconciliation and incident review. [Cloud SQL PITR](https://docs.cloud.google.com/sql/docs/postgres/backup-recovery/pitr)

---

## Overview

ParkPal uses **Google Cloud Platform (GCP)** for its infrastructure:

- **Backend**: Cloud Run (containerized Node.js)
- **Database**: Cloud SQL (PostgreSQL)
- **Caching**: Upstash Redis over TLS for seed
- **Storage**: Cloud Storage (photos)
- **Secrets**: Secret Manager
- **Frontend**: Firebase Hosting or Cloud Run (TBD)

**Architecture:**
```
┌─────────────────────────────────────────────────────────────┐
│                     Production Setup                         │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  Frontend (Web)          Frontend (Mobile)                  │
│  Firebase Hosting        EAS Build → App Stores             │
│        │                        │                            │
│        └────────────────────────┘                            │
│                 │                                            │
│                 ▼                                            │
│         Backend API (Cloud Run)                             │
│         parkpal-backend-dev                                 │
│         https://parkpal-backend-dev-*.run.app               │
│                 │                                            │
│         ┌───────┴───────┬──────────┬──────────┐            │
│         │               │          │          │             │
│         ▼               ▼          ▼          ▼             │
│   Cloud SQL      Secret Manager  GCS    Upstash Redis     │
│   PostgreSQL     (env vars)    (photos)  (caching)         │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

---

## Current Deployment Status

The development Cloud Run services exist. The API still needs the database
and release evidence in the [seed runbook](#development-seed-runbook).
Verify web with `.github/workflows/deploy-web.yml` and the stable dev URL.
For mobile, verify the current EAS development URL and internal build before
distributing to invited testers.

---

## GCP Infrastructure

### Project Configuration

**Active Project:** `parkpal-474417` (Development)

```bash
gcloud config set project parkpal-474417
```

**Other Projects (Paused):**
- `parkpal-staging` - Staging environment (infrastructure created, not in use)
- `parkpal-production` - Production environment (not created yet)

### Legacy Service Account

The inventory below describes the older deployment configuration. Use the
scoped [seed resources](#prepare-the-seed-resources) for development seed.

**Name:** `parkpal-backend-service@parkpal-474417.iam.gserviceaccount.com`

**IAM Roles:**
- `roles/artifactregistry.writer` - Push Docker images
- `roles/run.admin` - Manage Cloud Run services
- `roles/iam.serviceAccountUser` - Act as service account
- `roles/storage.admin` - Access Cloud Storage
- `roles/secretmanager.secretAccessor` - Read secrets
- `roles/cloudsql.client` - Connect to Cloud SQL

### Secrets in Secret Manager

```bash
# List all secrets
gcloud secrets list --project=parkpal-474417
```

**Current Secrets:**
1. `DATABASE_URL` - PostgreSQL connection string (Unix socket)
2. `JWT_SECRET` - JWT signing key
3. `REDIS_URL` - Redis connection string
4. `PAYMONGO_SECRET_KEY` - Payment processor secret
5. `PAYMONGO_PUBLIC_KEY` - Payment processor public key
6. `GOOGLE_MAPS_API_KEY` - Google Maps API key
7. `SMTP_HOST` - Email server host
8. `SMTP_PORT` - Email server port
9. `SMTP_USER` - Email credentials
10. `SMTP_PASS` - Email password

### Legacy Cloud SQL Binding

Older workflows referenced `parkpal-474417:asia-southeast1:parkpal-db`.
Check resource and database existence before relying on a historical binding.

### Cloud Storage Buckets

```bash
gsutil ls -p parkpal-474417
```

**Buckets:**
- `gs://parkpal-dev-photos` - Development and staging user-uploaded photos
- `gs://parkpal-prod-photos` - Production user-uploaded photos
- `gs://parkpal-prod-backups` - Database backups

---

## Backend Deployment

### Deployment workflow

Pushes to `qa` and `main` trigger their existing deployment jobs. The
development seed uses manual dispatch on `dev` and the
[staged cutover](#stage-and-cut-over).

**Workflow File:** `.github/workflows/deploy-backend.yml`

**Process:**
1. Checkout code
2. Authenticate to GCP
3. Build Docker image with Prisma
4. Push to Google Container Registry
5. Run database migrations (Cloud Run Job)
6. Deploy to Cloud Run
7. Health check verification

**Deployment Time:** ~3 minutes

### Environment-Specific Configurations

| Branch | Environment | Service Name | GCS Bucket | Instances | Memory | CPU |
|--------|-------------|--------------|------------|-----------|--------|-----|
| `dev` | Development seed | `parkpal-backend-dev` and `parkpal-backend-dev-worker` | `SEED_PHOTO_BUCKET` and `SEED_EXTRACT_BUCKET` | 0–1 per service | 512 MiB | 1 |
| `qa` | Staging | `parkpal-backend-staging` | `parkpal-dev-photos` | 0-10 | 512Mi | 1 |
| `main` | Production | `parkpal-backend-prod` | `parkpal-prod-photos` | 1-100 | 1Gi | 2 |

---

## Frontend Deployment

### Web App (Pending Setup)

**Option 1: Firebase Hosting (Recommended)**

```bash
cd frontend/web

# Install Firebase CLI
npm install -g firebase-tools

# Login to Firebase
firebase login

# Initialize project
firebase init hosting

# Build and deploy
npm run build
firebase deploy --only hosting --project parkpal-474417
```

**Option 2: Vercel**

```bash
# Install Vercel CLI
npm install -g vercel

# Deploy
cd frontend/web
vercel --prod
```

**Option 3: Cloud Run (Containerized)**

```bash
# Build and deploy as container
cd frontend/web
gcloud builds submit --tag gcr.io/parkpal-474417/parkpal-web:latest
gcloud run deploy parkpal-web \
  --image gcr.io/parkpal-474417/parkpal-web:latest \
  --region asia-southeast1 \
  --platform managed \
  --allow-unauthenticated
```

### Mobile App (Pending Setup)

**EAS Build Setup:**

```bash
cd frontend/mobile

# Install EAS CLI
npm install -g eas-cli

# Login to Expo
eas login

# Configure project
eas build:configure

# Build for iOS
eas build --platform ios --profile production

# Build for Android
eas build --platform android --profile production

# Submit to stores
eas submit --platform ios
eas submit --platform android
```

**GitHub Secrets Required:**
- `EXPO_TOKEN` - Expo authentication token

---

## Database Migrations

### Automated Migrations (CI/CD)

Hosted deployments run `node scripts/migrate-databases.js --app-only` in a
Cloud Run Job wired only to the app database. The legacy migration guard
stops on knowledge tables or unresolved migrations. Review failures before
retrying or resolving a migration. The development job uses the same immutable
image digest as both staged services.

### Manual Migrations

Use the hosted workflow for the seed. To exercise its app migration against
an isolated database locally, supply its `DATABASE_URL` and run
`npm --prefix backend run db:migrate:app`. To migrate both local histories,
use `npm --prefix backend run db:migrate` with both local URLs.

---

## CI/CD Pipeline

### GitHub Actions Workflow

**File:** `.github/workflows/deploy-backend.yml`

The seed job runs by manual dispatch from `dev`, with Workload Identity
Federation and staged revisions. The remaining workflow details here apply
to the older jobs on `qa` and `main`.

**Workflow Steps:**

```yaml
1. Checkout Repository
2. Authenticate to GCP
   - Uses GCP_SA_KEY secret
3. Configure Docker for GCR
4. Build Docker Image
   - Multi-stage build
   - Prisma client generation
5. Push to Container Registry
6. Run Database Migrations
   - Cloud Run Job execution
7. Deploy to Cloud Run
   - Environment-specific config
8. Health Check
9. Generate Deployment Summary
```

**GitHub Secrets Required:**
- `GCP_SA_KEY` - Service account key JSON (base64 encoded)
- `GCP_PROJECT_ID` - Project ID (`parkpal-474417`)

### Deployment Metrics

**Speed Comparison:**
- **Manual Deployment:** ~30 minutes
- **Automated Deployment:** ~3 minutes
- **Improvement:** 90% faster

**Build Breakdown:**
```
Checkout code:         5s
Authenticate GCP:      20s
Build Docker image:    90s
Push to GCR:          30s
Database migration:    15s
Deploy to Cloud Run:   15s
Health check:          5s
────────────────────────
Total:                ~3 minutes
```

---

## Troubleshooting

### Common Issues

#### 1. Deployment Fails with "Permission Denied"

**Cause:** Service account missing IAM roles

**Fix:**
```bash
gcloud projects get-iam-policy parkpal-474417 \
  --flatten="bindings[].members" \
  --filter="bindings.members:parkpal-backend-service@parkpal-474417.iam.gserviceaccount.com"

# Add missing roles
gcloud projects add-iam-policy-binding parkpal-474417 \
  --member="serviceAccount:parkpal-backend-service@parkpal-474417.iam.gserviceaccount.com" \
  --role="roles/run.admin"
```

#### 2. Health Check Returns "degraded"

**Cause:** Database, Redis, or Secret Manager not accessible

**Check Logs:**
```bash
gcloud logging read \
  "resource.type=cloud_run_revision AND resource.labels.service_name=parkpal-backend-dev" \
  --limit 50 \
  --project parkpal-474417 \
  --format="table(timestamp,severity,textPayload)"
```

**Check Health:**
```bash
curl https://parkpal-backend-dev-cxntrkjjmq-as.a.run.app/health | jq
```

**Common Fixes:**
- Verify DATABASE_URL secret format: `postgresql://USER:PASS@localhost/DB?host=/cloudsql/CONNECTION_NAME`
- Check Redis connection string
- Verify Secret Manager IAM permissions

#### 3. Database Connection Fails

**Cause:** Incorrect connection string or missing Cloud SQL connection

Compare the instance connection name from `gcloud sql instances describe`
with the revision's attachment and the socket in each numbered database URL.
Verify the runtime identity and database user's permissions. For credential
changes, create new secret versions, review the pins and rerun the
[seed workflow](#stage-and-cut-over).

#### 4. Prisma Client Not Found

**Cause:** Prisma client not generated in Docker build

**Fix:** Verify Dockerfile includes:
```dockerfile
RUN npx prisma generate
```

The image needs the app schema and generated client. Run the migration job
through the [app-only migration path](#database-migrations).

#### 5. Workflow Doesn't Trigger

**Cause:** Branch protection or paths filter

**Check:**
- For the seed, dispatch the workflow from `dev` and review the
  `development` environment approval, branch restrictions and Workload
  Identity Federation settings.
- For staging or production, verify the push to `qa` or `main` includes paths
  selected by the workflow.

**Manual Trigger:**
```bash
gh workflow run deploy-backend.yml --ref dev -f environment=development
```

### Viewing Logs

**Cloud Run Logs:**
```bash
# Stream logs
gcloud run services logs tail parkpal-backend-dev \
  --region asia-southeast1 \
  --project parkpal-474417

# Search logs
gcloud logging read \
  "resource.type=cloud_run_revision AND resource.labels.service_name=parkpal-backend-dev AND severity=ERROR" \
  --limit 10 \
  --project parkpal-474417 \
  --format=json
```

**GitHub Actions Logs:**
```bash
# View recent runs
gh run list --workflow=deploy-backend.yml --limit 5

# View specific run
gh run view RUN_ID --log
```

### Health Check Endpoints

**Backend Health:**
```bash
curl https://parkpal-backend-dev-cxntrkjjmq-as.a.run.app/health
```

**Expected Response:**
```json
{
  "status": "ok",
  "environment": "development",
  "version": "1.0.0",
  "checks": {
    "database": {
      "status": "up",
      "responseTime": null
    },
    "redis": {
      "status": "down",
      "error": "Redis not available"
    },
    "secretManager": {
      "status": "down"
    }
  }
}
```

---

## Cost Estimates

See the [seed budget and cost assumptions](#budget-alerts-and-scaling) for
development. Confirm actual billing and forecast before invitations.

### Production Estimates (Future)

| Service | Configuration | Monthly Cost |
|---------|---------------|--------------|
| Cloud SQL | High availability | $300-500 |
| Cloud Run | 1-100 instances | $50-200 |
| Cloud Storage | Photos + backups | $10-50 |
| Firebase Hosting | Free tier | $0 |
| **Total** | | **~$360-750** |

---

## Next Steps

Complete the [development seed release checks](BETA_READINESS_CHECKLIST.md#required-before-the-dev-seed-cohort)
before inviting the cohort. The broader beta checklist governs app-store
distribution and expansion.

---

**Deployment Status:** 🟡 Partially Deployed (Backend only)
**Next Priority:** Frontend deployment infrastructure
**Contact:** Development Team
