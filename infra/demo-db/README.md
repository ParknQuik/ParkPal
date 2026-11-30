# Fresh-data development demo

This OpenTofu root owns the Singapore PostgreSQL instance and its application database. It uses the existing state bucket under the separate `demo-db` prefix. Run `tofu init`, `tofu plan -out=demo.tfplan` and inspect `tofu show demo.tfplan` from this directory before applying a saved plan.

The instance was stopped early on November 30, 2026 with activation policy
`NEVER`. The November 29 prices, revision pointers, health checks, and promotion
below are historical observations, not a current availability claim. Recheck
the live instance, state, traffic, and costs before any new operation. An
OpenTofu apply requires a separate reviewed plan and approval; this PR does not
run one. Do not commit state, saved plans, credentials, or `.terraform` contents.

## November 29 estimate

For 744 hours, the approved existing Google Cloud forecast is $1.69. Singapore Enterprise zonal shared-core compute costs $0.0147 per running hour ($10.94). The 10 GiB SSD costs $0.000326027/GiB-hour ($2.43). Allowing 10 GiB average billed backup usage at $0.000153425/GiB-hour adds $1.14. This is a low-volume demo assumption. Seven daily backups and seven days of recovery logs are configured. For this new Enterprise instance, Google stores PITR logs in Cloud Storage at no additional cost. [Cloud SQL recovery log billing](https://docs.cloud.google.com/sql/docs/postgres/backup-recovery/restore) Allow $0.50 for first-month setup and $0.75 for additional requests, secrets and transfer. The full-precision sum is $17.44. A 12% contingency for tax or usage brings it to $19.54. These are forecasts in USD. [Singapore Cloud SQL rates](https://cloud.google.com/sql/pricing)

Review actual project spend after the first demo and weekly thereafter. At an $18 projection, recalculate before booking more hours. The Singapore idle IPv4 rate is $0.014 per stopped hour. For a full month with H running hours, use 0.0147 × H + 0.014 × (744 − H) for compute and idle IPv4 combined. Retain the full SSD, backup and other allowances. Stopping saves only $0.0007 per hour at these rates. Check storage growth and actual billing before relying on that saving. The existing actual-spend alerts are $10, $18 and $20, with a $20 forecast alert. [Cloud SQL IP billing](https://docs.cloud.google.com/sql/docs/postgres/configure-ip)

Keep stable traffic pinned to the recorded serving revision while testing the candidate. Require explicit approval before promotion. Keep Scheduler disabled and in-process cron off on the candidate.

## November 29 staging evidence (historical)

OpenTofu applied two creates. The guarded app-only migration completed against `parkpal_demo`. The database attachment is `parkpal-474417:asia-southeast1:parkpal-demo-db`, with the API using `parkpal-demo-api-database-url:1` through a separate PostgreSQL runtime login. The isolated driver registered over loopback through the application route (HTTP 201). Its login is `parkpal-demo-driver@example.com`. An authorized operator can retrieve the password from `parkpal-demo-driver-password:1` in Secret Manager.

The `fresh-demo` tag points to `parkpal-backend-dev-00048-pam` at 0%. Its readiness and login checks returned HTTP 200, and an uninvited registration returned HTTP 403. Stable API traffic is pinned at 100% to `parkpal-backend-dev-00046-gfh`. The web service serves `parkpal-web-dev-00034-sqh`. Both services have zero minimum instances. The Cloud Scheduler API was disabled during inventory. [Candidate readiness](https://fresh-demo---parkpal-backend-dev-cxntrkjjmq-as.a.run.app/api/v1/health/ready)

The 31-day allowance covers all 744 running hours within $20 at the assumed usage. The contingency-inclusive projection already crosses the $18 review threshold. Even 744 stopped hours would save only $0.52 before contingency. Review actual backup usage and non-database spend before expanding demo usage.

The stop operation completed with activation policy NEVER. The tagged readiness endpoint returned HTTP 503 during startup. The first confirmed HTTP 200 after the start request took **340.3 seconds**. A fresh login then returned HTTP 200 for the same persisted driver ID. The final activation policy is ALWAYS.

## November 29 promotion (historical)

After explicit approval, Cloud Run routed 100% of development API traffic to `parkpal-backend-dev-00048-pam`. The stable API returned HTTP 200 for database-backed readiness and for a fresh login with the controlled demo driver. [Stable readiness](https://parkpal-backend-dev-cxntrkjjmq-as.a.run.app/api/v1/health/ready)
