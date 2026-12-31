---
name: gcp-cloud-run
description: ParkPal release configuration, candidate validation, protected promotion and rollback.
source: vibeship-spawner-skills (Apache 2.0), reviewed for ParkPal
---

# Cloud Run

Start with [deployment and promotion](../../../docs/operations.md#deployment-and-promotion), [configuration](../../../docs/operations.md#configuration-and-security-verification), and current release workflows/scripts. Resolve exact environment, project, region, service, immutable image, source SHA, SQL attachment, secret versions and identities. Preserve scaling/tag limits and cost gates.

Stage candidates at zero stable traffic and validate health, real auth/booking/discovery, CORS/CSP and rollback. Promotion uses the reviewed protected environment and must recheck the same candidate and prior stable revision. Keep previous secrets/revision for rollback and verify resulting traffic and stable health. Traffic rollback does not undo schema migrations.

Listen on PORT, keep handlers stateless, handle shutdown, and size concurrency/connections from measured dependency limits. Do not introduce unrelated services or increase resources from generic examples. Follow session authorization for changes; never bypass protected promotion or commit/push approval. Separate repository configuration, local tests and live observations.
