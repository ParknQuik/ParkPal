# Current state

## Current project status

Observed 2026-12-31 13:48 UTC. GitHub `dev` and the clean local `dev` checkout were at `9e3076d42d64d121cedf5f137475a51b1e34305b` ([#244](https://github.com/ParknQuik/ParkPal/pull/244)). The earlier [#240](https://github.com/ParknQuik/ParkPal/pull/240), [#241](https://github.com/ParknQuik/ParkPal/pull/241), [#242](https://github.com/ParknQuik/ParkPal/pull/242), and [#243](https://github.com/ParknQuik/ParkPal/pull/243) changes are included in this source commit.

Exact-head CI: the GitHub Actions [Playwright Tests run](https://github.com/ParknQuik/ParkPal/actions/runs/52971429502) on the `dev` push completed successfully; its `test` job and `Run Playwright tests` step succeeded. No other exact-head workflow run or commit status was reported by the checked GitHub endpoints. This CI result establishes source test evidence, not a deployed build or device acceptance.

## Mobile demo acceptance

The `dev` source includes guarded host/driver provisioning, synthetic SJDM listing provisioning, and mobile required-password-change navigation/API handling. Phone compatibility, both account logins, password change, map/list discovery, cash booking, host visibility, and cancellation remain unverified on devices against a verified serving API. This status update did not run provisioning or hosted database mutations.

Follow [the repeatable demo procedure](development.md#two-phone-mobile-demo). Record observed outcomes here with date, source SHA, serving API revision, device/client versions, and any failed step; keep temporary passwords and tokens out of documentation.

## Deployment evidence and next actions

Observed 2026-12-31 13:52 UTC in Cloud Run project `parkpal-474417`, region `asia-southeast1`:

- Web: `parkpal-web-dev-00047-rug` received 100% of stable traffic. Its image digest was `sha256:4d31eca8e499b0d510eeb907c19c1f36d27dd491fa57f43fcdcb2db479194e5e`; the stable root returned HTTP 200.
- Backend: `parkpal-backend-dev-demo-20261230a` received 100% of stable traffic. Its image digest was `sha256:7c56707680b1dc38028f114e7ae3fa36e5ad0a1faa9dfc1e3ed94bcd84b9e755`; stable `/health`, `/health/live`, and `/health/ready` returned HTTP 200. `/health` reported database, Redis, and Secret Manager up.

These serving images were not mapped to a verified source SHA. Neither serving revision is the latest ready candidate revision, and the `dev` source CI result above does not establish that `9e3076d` is serving. A mobile EAS build and device acceptance were not verified. Cloud SQL control-plane state, billing forecast, Upstash plan/usage, and promotion-environment protection remain unverified. Repository release safeguards are described in [operations](operations.md#deployment-and-promotion).

Before publishing a release, inspect the serving revision, refresh the project forecast and cost controls, review candidate acceptance, and use the protected promotion gate. Recheck Git and exact-head CI when `dev` advances.
