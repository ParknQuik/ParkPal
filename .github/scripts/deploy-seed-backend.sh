#!/usr/bin/env bash
set -euo pipefail
: "${PROJECT_ID:?}"
: "${GITHUB_SHA:?}"
: "${CLOUDSDK_AUTH_ACCESS_TOKEN:?}"
[[ "$PROJECT_ID" == parkpal-474417 ]] || exit 1
image_name="gcr.io/$PROJECT_ID/parkpal-backend"
printf '%s' "$CLOUDSDK_AUTH_ACCESS_TOKEN" |
  docker login -u oauth2accesstoken --password-stdin https://gcr.io
docker build --file backend/Dockerfile.production --tag "$image_name:$GITHUB_SHA" backend
# Fail before publication if the reviewed revision lacks the seed runtime.
docker run --rm --network none --entrypoint sh "$image_name:$GITHUB_SHA" -ec '
  node --check worker.js
  node --check scripts/migrate-databases.js
  grep -q -- "--app-only" scripts/migrate-databases.js
  grep -q "/health/ready" routes/health.js
'
docker push "$image_name:$GITHUB_SHA"
image=$(docker inspect --format='{{index .RepoDigests 0}}' "$image_name:$GITHUB_SHA")
if [[ ! "$image" =~ ^gcr\.io/$PROJECT_ID/parkpal-backend@sha256:[0-9a-f]{64}$ ]]; then
  echo 'Expected a pushed backend image digest.' >&2
  exit 1
fi
image=$(docker manifest inspect "$image" | python3 .github/scripts/resolve-run-image.py "$image")
printf 'image=%s\n' "$image" >> "$GITHUB_OUTPUT"
{
  printf '### Backend image ready for release review\n\n'
  printf -- '- Image `%s`\n' "$image"
  printf -- '- Source `%s`\n' "$GITHUB_SHA"
  printf 'This run passes the immutable digest to the guarded Cloud Run candidate release.\n'
} >> "$GITHUB_STEP_SUMMARY"
