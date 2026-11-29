# Singapore preview inventory, 28 November 2026

Project parkpal-474417, region asia-southeast1. Recheck traffic immediately before dispatch. The existing API resolves LATEST to parkpal-backend-dev-00046-gfh at 100%, with no tags. Set api_traffic to that concrete revision at 100%. Preserve its public allUsers invoker grant. The web service and 48 legacy backend migration jobs are outside this state.

The exact ten import addresses and IDs are in imports.tf. Use parkpal-dev-photos for photo_bucket. Seven managed APIs already exist. Compute Engine and Cloud Scheduler APIs are disabled, so network, NAT and scheduler inventory must be repeated after separately approved API enablement. Cloud SQL listed zero instances. There is no seed worker, seed migration job, seed runtime account or seed project IAM member. Existing buckets are parkpal-474417_cloudbuild, parkpal-dev-photos, parkpal-prod-backups, parkpal-prod-documents and parkpal-prod-photos.

Secret Manager enabled versions (metadata only): ADMIN_MFA_ENCRYPTION_KEY 1, DATABASE_URL 1–7, GOOGLE_MAPS_API_KEY 1–3, JWT_SECRET 1, PAYMONGO_PUBLIC_KEY 1, PAYMONGO_SECRET_KEY 1, ParkPal_FrontEnd_Key 2, REDIS_URL 1, RESEND_API_KEY 1. All thirteen required parkpal-seed-* secret names in seed.tfvars.example are missing. Secure provisioning and credential selection belong to the operator. Leave Places unbound, schedules paused, worker traffic empty and release approval false.

## Preview bootstrap proposal

Use a dedicated versioned Singapore state bucket named parkpal-474417-dev-seed-state subject to availability, uniform access and public access prevention. Grant bucket-scoped object access to separate plan/apply identities. Create a GitHub WIF pool/provider with repository ID 1069696659, owner ID 236130475 and dev-ref restrictions. Separate plan, apply and image publisher identities as specified in README.md. Restrict image publication to the backend registry and development environment. Verify plan lock acquisition and reviewer-protected apply impersonation after bootstrap. No WIF pools were listed. GitHub returned 404 for development-infrastructure and the seed workflow. The default branch is main and must register the manual workflow for dispatch against dev. Review default-branch publication separately.

The isolated infra revision is based on 3146fb53. Its backend has no worker.js. Review worker.js, scheduledTasks and scheduledTaskRunner, their dependencies and Prisma schema/migration, Dockerfile.production, app-only migration handling, Cloud SQL configuration and API/worker health behavior before publishing an image. A published image digest and live plan are pending.

Production provisioning requires a verified Singapore cost projection including managed SQL, backups, PITR, NAT, storage, requests, egress, build/image storage and Upstash. Hosted egress, PayMongo sandbox, restore and alert delivery still require evidence.

## Preview bootstrap, 29 November 2026

Created `parkpal-474417-dev-seed-state` in `asia-southeast1` with uniform access, public access prevention, and versioning. Created WIF pool `parkpal-seed-preview` and OIDC provider `github-dev`, constrained to repository ID `1069696659`, owner ID `236130475`, `refs/heads/dev`, and separate `development` environment publisher versus branch planner subjects. Created `parkpal-seed-image-publisher` and `parkpal-seed-tofu-plan`. The publisher has writer access on the existing `us/gcr.io` Artifact Registry repository; the planner has object access on the state bucket and service-level Viewer on `parkpal-backend-dev`. No apply account or reviewer environment was created.

Set five non-secret GitHub Actions repository variables for WIF, the two accounts, state bucket, and seed inputs. Inputs pin `parkpal-backend-dev-00046-gfh` at 100%, leave worker traffic empty and schedules paused, omit Places, and carry thirteen numbered but unprovisioned seed secret references. The preview artifact must therefore be treated as not applicable. Immediately recheck traffic before dispatch.

The planner's remaining read permissions are unresolved. Automatic approval review rejected project-wide `roles/viewer` because it exposes unrelated project resources; scope any additional read grants to the resources and metadata needed by this plan before dispatch.
