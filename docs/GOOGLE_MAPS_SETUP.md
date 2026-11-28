# Google Maps setup

Use Google Cloud Secret Manager in project `parkpal-474417` as the source of truth. Create five distinct API keys in Google Cloud, enable the APIs listed below in the owning project, and set each key's application and API restrictions before storing it. [Google Maps key restrictions](https://developers.google.com/maps/api-security-best-practices)

| Credential | Secret Manager entry | Application restriction | API restrictions |
| --- | --- | --- | --- |
| Web | `maps-web-api-key` | Approved deployed and local development web referrers | Maps JavaScript API, Places API (New) for destination search, and Places API for legacy listing address autocomplete |
| Android | `mobile-google-maps-api-key-android` | Package `com.parknquik.mobile` and verified signing certificate SHA-1s | Maps SDK for Android |
| iOS | `mobile-google-maps-api-key-ios` | Bundle ID `com.parknquik.mobile` | Maps SDK for iOS |
| Hosted backend | `google-places-api-key` | Verified Cloud Run public egress IPs | Places API (New) and legacy Places API for the candidate scanner |
| Local backend | `google-places-api-key-local` | Approved public IP of the development host | Places API (New) |

## Create or rotate a secret

Use an account with access to the specific secrets it manages. Set `SECRET_NAME` to a name from the table and `KEY_FILE` to an owner-only file containing the restricted key. Use your secret manager or a secure editor to prepare the file, then remove it after upload.

```bash
gcloud secrets create "$SECRET_NAME" --project=parkpal-474417 --replication-policy=automatic --data-file="$KEY_FILE"
gcloud secrets versions list "$SECRET_NAME" --project=parkpal-474417 --filter='state=ENABLED' --format='table(name,state,createTime)'
```

For an existing secret, record the prior enabled version and any version currently deployed in each environment. Add the replacement as a new version.

```bash
gcloud secrets versions add "$SECRET_NAME" --project=parkpal-474417 --data-file="$KEY_FILE"
```

## Local development

From the repository root, use Node.js 22 or newer and an authenticated `gcloud` with access to the four local-sync secrets in the table.

```bash
npm run maps:sync -- --target local
npm run maps:sync -- --target local --apply
npm run maps:check
```

The command updates `VITE_GOOGLE_MAPS_API_KEY` in `frontend/web/.env.local`, `GOOGLE_MAPS_API_KEY_ANDROID` and `GOOGLE_MAPS_API_KEY_IOS` in `frontend/mobile/.env.local` (or the existing `frontend/mobile/.env` when there is no `.env.local`), and `GOOGLE_PLACES_API_KEY` in `backend/.env`. It preserves API URLs and other settings and sets updated files to mode `0600`. When both mobile files exist, `.env.local` takes precedence. Keep other Vite mode files and exported shell variables free of stale overrides. Restart Vite, Expo, and the backend after a sync. Native mobile key updates take effect in a new native build.

## EAS and signed mobile builds

Before release sync, compare the Android restriction with the SHA-1 shown in EAS for directly distributed builds and the **App signing key certificate** in Play Console for Play builds. Verify the signer of a directly distributed APK with `apksigner verify --print-certs path/to/app.apk`. Include a local debug certificate only for locally signed builds that need native maps. [Expo Maps setup](https://docs.expo.dev/versions/latest/sdk/map-view/) · [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756)

```bash
cd frontend/mobile
eas credentials --platform android
cd ../..
npm run maps:sync -- --target eas --environment development
npm run maps:sync -- --target eas --environment development --apply
```

The sync uploads two project-scoped EAS variables from a protected temporary file and verifies both values. The mobile keys use Sensitive visibility so the CLI can verify them. If an existing Maps variable is account-wide or linked to multiple environments, arrange project-scoped, environment-specific variables in the EAS dashboard before syncing. [EAS environment variables](https://docs.expo.dev/eas/environment-variables/)

Use the same numbered Android and iOS versions throughout a rollout. Set `ANDROID_VERSION` and `IOS_VERSION` to the recorded numbers, and `EAS_ENV` to the environment being promoted. For rollback, use the previous version numbers for that environment and build again.

```bash
npm run maps:sync -- --target eas --environment "$EAS_ENV" \
  --android-version "$ANDROID_VERSION" --ios-version "$IOS_VERSION" --apply
```

Roll out to `development`, then `preview`, then `production` after each preceding stage passes. The mobile `staging` profile uses EAS `preview`. To build and test development from the root, run `npm --prefix frontend/mobile run build:dev:android` and `npm --prefix frontend/mobile run build:dev:ios`. Use `build:staging:android` and `build:staging:ios` for preview, then `build:prod:android` and `build:prod:ios` for production.

## Web and Cloud Run releases

Both web builds read the same numbered version of `maps-web-api-key` and inject it as `VITE_GOOGLE_MAPS_API_KEY`. Give the service account behind the existing GitHub `GCP_SA_KEY` Secret Manager Secret Accessor on that secret. Set the relevant repository variable to the numbered version before dispatching the corresponding web deployment. [Web deployment setup](../frontend/web/DEPLOYMENT_SETUP.md)

```bash
# Set the variable for the stage being promoted, after the preceding stage passes.
gh variable set MAPS_WEB_SECRET_VERSION_DEVELOPMENT --body "$WEB_SECRET_VERSION"
gh variable set MAPS_WEB_SECRET_VERSION_STAGING --body "$WEB_SECRET_VERSION"
gh variable set MAPS_WEB_SECRET_VERSION_PRODUCTION --body "$WEB_SECRET_VERSION"
```

Verify the deployed backend's outbound path before enabling Places. The
development seed uses the steps below. For staging and production, route all
outbound traffic through Direct VPC egress or a VPC connector and a Cloud NAT
with reserved public addresses, and verify the addresses from each runtime.
Grant the appropriate backend runtime Secret Manager Secret Accessor on
`google-places-api-key`. [Cloud Run static egress](https://docs.cloud.google.com/run/docs/configuring/static-outbound-ip) · [Cloud Run secret binding](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

```bash
gcloud secrets add-iam-policy-binding maps-web-api-key --project=parkpal-474417 \
  --member="serviceAccount:$WEB_CI_SERVICE_ACCOUNT" --role=roles/secretmanager.secretAccessor
gcloud secrets add-iam-policy-binding google-places-api-key --project=parkpal-474417 \
  --member='serviceAccount:parkpal-backend-service@parkpal-474417.iam.gserviceaccount.com' \
  --role=roles/secretmanager.secretAccessor
gh variable set GOOGLE_PLACES_SECRET_VERSION --env "$GITHUB_ENVIRONMENT_NAME" --body "$PLACES_SECRET_VERSION"
```

Use GitHub environments `development`, `staging`, and `production` (branches `dev`, `qa`, and `main`). Keep `GOOGLE_PLACES_SECRET_VERSION` unset for stages whose egress has yet to pass verification. When set, the next backend deployment binds `GOOGLE_PLACES_API_KEY` directly to the numbered version. Record each prior revision and pinned version. For seed rollback, use the [recorded revision rollback](DEPLOYMENT.md#roll-back-and-restore). For a first-time Places binding, remove the environment variable with `gh variable delete GOOGLE_PLACES_SECRET_VERSION --env "$GITHUB_ENVIRONMENT_NAME"` and redeploy to remove the binding. The legacy `GET /api/v1/config/maps-api-key` route remains available during rollout. Retire the older web key only after confirming deployed clients have migrated and obtaining approval.

Dispatch each workflow using the branch for the target stage in `DEPLOY_BRANCH`.

```bash
gh workflow run deploy-web.yml --ref "$DEPLOY_BRANCH" -f environment="$GITHUB_ENVIRONMENT_NAME"
gh workflow run deploy-backend.yml --ref "$DEPLOY_BRANCH" -f environment="$GITHUB_ENVIRONMENT_NAME"
```

## Development seed egress

Use `parkpal-474417` in Singapore. Review existing networks and address
reservations before creating anything. The seed API uses Direct VPC egress
with `all-traffic` on the dedicated subnet and Cloud NAT with one reserved
IPv4. Choose a non-overlapping CIDR of `/26` or larger. These commands
provision the expected names after billing and Compute API are enabled.
[Direct VPC egress](https://docs.cloud.google.com/run/docs/configuring/vpc-direct-vpc)

```bash
project=parkpal-474417
region=asia-southeast1
gcloud compute networks create parkpal-seed-vpc \
  --subnet-mode=custom --project="$project"
gcloud compute networks subnets create parkpal-seed-run \
  --network=parkpal-seed-vpc --range="$SEED_SUBNET_CIDR" \
  --region="$region" --project="$project"
gcloud compute addresses create parkpal-seed-egress \
  --region="$region" --project="$project"
gcloud compute routers create parkpal-seed-router \
  --network=parkpal-seed-vpc --region="$region" --project="$project"
gcloud compute routers nats create parkpal-seed-nat \
  --router=parkpal-seed-router --region="$region" --project="$project" \
  --nat-custom-subnet-ip-ranges=parkpal-seed-run \
  --nat-external-ip-pool=parkpal-seed-egress \
  --enable-logging --log-filter=ALL
```

1. Leave `GOOGLE_PLACES_SECRET_VERSION` unset and stage a dev revision with
   [the seed workflow](DEPLOYMENT.md#stage-and-cut-over). Confirm the
   tagged revision is actually using the required network, subnet and all
   traffic egress. Maintain this subnet for the seed API so an observed
   translation can be attributed to this revision during a controlled
   cold-start window.
2. Call `/health` on the tagged candidate from a cold start and check that
   the public Upstash TLS connection opens. Compare the NAT translation for
   that outbound connection, at the same timestamp and Upstash destination,
   with the single reserved IPv4. Use that observation to record the
   revision, date, destination and actual source IPv4 without logging
   credentials. A static reservation or local IP lookup alone gives no
   runtime evidence. [Cloud NAT logging](https://docs.cloud.google.com/nat/docs/monitoring)

   ```bash
   gcloud compute addresses describe parkpal-seed-egress \
     --region="$region" --project="$project" --format='value(address)'
   gcloud logging read \
     'log_id("compute.googleapis.com/nat_flows") AND jsonPayload.gateway_identifiers.gateway_name="parkpal-seed-nat"' \
     --project="$project" --freshness=30m \
     --format='table(timestamp,jsonPayload.connection.src_ip,jsonPayload.connection.dest_ip,jsonPayload.connection.nat_ip)'
   ```

3. Restrict `google-places-api-key` to that IPv4 and to Places API (New)
   plus the legacy Places API while the candidate scanner needs it. Grant
   accessor to `parkpal-seed-api@parkpal-474417.iam.gserviceaccount.com`
   only for the seed runtime. Supply the verified IPv4 and numbered key
   version in GitHub, then stage the candidate again.

   ```bash
   gh variable set SEED_VERIFIED_EGRESS_IPV4 --env development --body "$VERIFIED_RUNTIME_IPV4"
   gh variable set GOOGLE_PLACES_SECRET_VERSION --env development --body "$PLACES_SECRET_VERSION"
   gh workflow run deploy-backend.yml --ref dev -f environment=development
   ```

4. Run authenticated autocomplete and resolve on the dev candidate and
   prove the Places key rejects use from another source in a controlled
   operator check. Verify the expected admin scanner scope if enabled.
   Confirm the app clients use their platform-specific Maps keys and
   receive no hosted Places credential. Repeat the verification if an
   egress address, network or credential changes.

## Verify each stage

- **Web** — Open the map and search for an address on the deployed origin. Check the browser console for Google Maps authorization or referrer errors.
- **Android and iOS** — Install the signed builds for the target distribution channel. Open Explore and confirm the map renders and pans on both platforms. For Play-distributed Android, verify a build installed from a Play testing track.
- **Backend** — As a signed-in user, call `POST /api/v1/marketplace/places/autocomplete` with `q` and `sessionToken`, then call `POST /api/v1/marketplace/places/resolve` with a returned `placeId` and the same `sessionToken`. As an admin, call `POST /api/v1/admin/parking-candidates/google/scan` with a known point using `lat`, `lon`, and `radius`. Confirm each hosted call succeeds without an authorization error. The local key supports autocomplete and resolve.
- **Client builds** — Build the web and native client outputs with a synthetic `GOOGLE_PLACES_API_KEY` in the local process environment. Scan the generated bundles and public Expo config for the synthetic value and the server variable name. Both should be absent.
- **Sync regression checks** — Run `node --test scripts/maps-env.test.js` from the root to exercise local validation, preservation, redaction, and EAS upload isolation with temporary fixtures.
