---
name: deployment-status
description: Read-only verification of ParkPal serving revisions and live health.
---

# Deployment status

Read [health and serving revision](../../../docs/operations.md#health-and-serving-revision) and current release configuration. Resolve the requested project, region, service and traffic-receiving revision through authorized read-only access. Compare its source/image with the reviewed workflow; check the relevant health endpoints and dependencies. Latest-created revision is not necessarily serving.

Report observation time, evidence source, traffic assignment, health, and unverified checks. Inspect secret bindings as metadata only. Never infer live health from local tests or historical notes. Status work does not authorize deploys, database starts, traffic shifts, or cost-bearing changes. Continue independent checks when access is unavailable.
