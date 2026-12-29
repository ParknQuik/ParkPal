#!/usr/bin/env bash
set -euo pipefail

: "${RELEASE_COMPONENT:?backend or web}"
: "${RELEASE_PROJECT:?}"
: "${RELEASE_REGION:?}"
: "${RELEASE_SERVICE:?}"
: "${RELEASE_IMAGE:?immutable digest required}"
: "${RELEASE_SHA:?full source commit required}"
: "${RELEASE_EXPECTED_SQL_INSTANCE:=}"
: "${RELEASE_STAGE_ONLY:=false}"
: "${RELEASE_EXISTING_REVISION:=}"
: "${RELEASE_EXISTING_TAG:=}"
: "${RELEASE_EXPECTED_PRIOR_REVISION:=}"
: "${RELEASE_REDIS_SECRET_VERSION:=}"

[[ "$RELEASE_COMPONENT" == backend || "$RELEASE_COMPONENT" == web ]] || exit 1
[[ "$RELEASE_IMAGE" =~ @sha256:[0-9a-f]{64}$ ]] || { echo 'Release image must use a digest.' >&2; exit 1; }
[[ "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo 'Release source must be a full commit SHA.' >&2; exit 1; }
if [[ "$RELEASE_PROJECT" == parkpal-474417 && "$RELEASE_COMPONENT" == backend ]]; then
  [[ "$RELEASE_REDIS_SECRET_VERSION" =~ ^[1-9][0-9]*$ ]] || { echo 'Numbered Upstash Redis secret version required.' >&2; exit 1; }
fi

service_json=$(gcloud run services describe "$RELEASE_SERVICE" --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --format=json)
export RELEASE_SERVICE_JSON="$service_json"
prior_revision=$(python3 - <<'PY'
import json, os, sys
traffic = json.loads(os.environ['RELEASE_SERVICE_JSON'])['status']['traffic']
stable = [t['revisionName'] for t in traffic if t.get('percent') == 100]
if len(stable) != 1:
    sys.exit('A single stable revision at 100% is required')
print(stable[0])
PY
)
if [[ -n "$RELEASE_EXPECTED_PRIOR_REVISION" && "$prior_revision" != "$RELEASE_EXPECTED_PRIOR_REVISION" ]]; then
  echo 'Stable revision changed since candidate review.' >&2
  exit 1
fi
python3 - <<'PY'
import json, os, sys
s = json.loads(os.environ['RELEASE_SERVICE_JSON'])
if not s.get('status', {}).get('url') or not s.get('status', {}).get('traffic'):
    sys.exit('Existing stable service and traffic are required')
if os.environ['RELEASE_COMPONENT'] == 'backend':
    template = s.get('spec', {}).get('template', {}).get('spec', {})
    annotations = s.get('spec', {}).get('template', {}).get('metadata', {}).get('annotations', {})
    instances = annotations.get('run.googleapis.com/cloudsql-instances', '')
    if not os.environ['RELEASE_EXPECTED_SQL_INSTANCE'] or instances != os.environ['RELEASE_EXPECTED_SQL_INSTANCE']:
        sys.exit('Backend Cloud SQL attachment does not match the reviewed target')
    names = {e.get('name') for c in template.get('containers', []) for e in c.get('env', [])}
    if not {'DATABASE_URL', 'REDIS_URL'}.issubset(names):
        sys.exit('Backend database or Redis binding is absent')
PY

# Tags bypass the service-level cap. Require every reachable tagged revision to
# have its own one-instance limit before staging another public URL.
tagged_revisions=$(python3 - <<'PY'
import json, os
s = json.loads(os.environ['RELEASE_SERVICE_JSON'])
print(' '.join(sorted({t['revisionName'] for t in s['status']['traffic'] if t.get('tag')})))
PY
)
for tagged_revision in $tagged_revisions; do
  max=$(gcloud run revisions describe "$tagged_revision" --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --format=json |
    python3 -c 'import json,sys; print(json.load(sys.stdin)["metadata"]["annotations"].get("autoscaling.knative.dev/maxScale", ""))')
  [[ "$max" == 1 ]] || { echo "Tagged revision $tagged_revision must have revision max 1." >&2; exit 1; }
done

tag="candidate-$(printf '%s' "$RELEASE_SHA" | cut -c1-12)"
if [[ -n "$RELEASE_EXISTING_TAG" ]]; then
  [[ "$RELEASE_EXISTING_TAG" == "$tag" && "$RELEASE_EXISTING_REVISION" =~ ^[a-z0-9-]+$ ]] || exit 1
fi
candidate_created=false
promoted=false
release_ok=false
cleanup() {
  if [[ "$release_ok" == true || "$candidate_created" != true ]]; then return; fi
  if [[ "$promoted" == true ]]; then
    gcloud run services update-traffic "$RELEASE_SERVICE" --to-revisions "$prior_revision=100" \
      --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --quiet || true
  fi
  gcloud run services update-traffic "$RELEASE_SERVICE" --remove-tags "$tag" \
    --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --quiet || true
}
trap cleanup EXIT
if [[ -z "$RELEASE_EXISTING_REVISION" ]]; then
  # A deploy can create a tag and still return an error. Clean up that URL.
  candidate_created=true
  redis_secret_args=()
  if [[ "$RELEASE_PROJECT" == parkpal-474417 && "$RELEASE_COMPONENT" == backend ]]; then
    redis_secret_args=(--update-secrets "REDIS_URL=parkpal-dev-upstash-redis-url:$RELEASE_REDIS_SECRET_VERSION")
  fi
  gcloud run deploy "$RELEASE_SERVICE" \
    --image "$RELEASE_IMAGE" --no-traffic --tag "$tag" \
    "${redis_secret_args[@]}" \
    --min 0 --max 2 --min-instances 0 --max-instances 1 \
    --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --quiet
fi
candidate_created=true

service_json=$(gcloud run services describe "$RELEASE_SERVICE" --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --format=json)
export RELEASE_SERVICE_JSON="$service_json" RELEASE_TAG="$tag"
candidate=$(python3 - <<'PY'
import json, os, sys
s = json.loads(os.environ['RELEASE_SERVICE_JSON'])
items = [t for t in s['status']['traffic'] if t.get('tag') == os.environ['RELEASE_TAG']]
if len(items) != 1 or not items[0].get('url') or not items[0].get('revisionName'):
    sys.exit('Candidate tag or revision missing')
print(items[0]['url'] + ' ' + items[0]['revisionName'])
PY
)
read -r candidate_url revision <<< "$candidate"
[[ -z "$RELEASE_EXISTING_REVISION" || "$revision" == "$RELEASE_EXISTING_REVISION" ]] || { echo 'Reviewed candidate revision changed.' >&2; exit 1; }
revision_json=$(gcloud run revisions describe "$revision" --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --format=json)
export RELEASE_REVISION_JSON="$revision_json"
python3 - <<'PY'
import json, os, sys
r = json.loads(os.environ['RELEASE_REVISION_JSON'])
if r['spec']['containers'][0]['image'] != os.environ['RELEASE_IMAGE']:
    sys.exit('Candidate image digest differs from reviewed image')
if r['metadata']['annotations'].get('autoscaling.knative.dev/maxScale') != '1':
    sys.exit('Candidate revision must have maximum one instance')
if os.environ['RELEASE_COMPONENT'] == 'backend':
    if r['metadata']['annotations'].get('run.googleapis.com/cloudsql-instances') != os.environ['RELEASE_EXPECTED_SQL_INSTANCE']:
        sys.exit('Candidate lost its reviewed Cloud SQL attachment')
    if os.environ['RELEASE_PROJECT'] == 'parkpal-474417':
        bindings = [e.get('valueFrom', {}).get('secretKeyRef', {})
                    for e in r['spec']['containers'][0].get('env', [])
                    if e.get('name') == 'REDIS_URL']
        if len(bindings) != 1 or bindings[0].get('name') != 'parkpal-dev-upstash-redis-url' or bindings[0].get('key') != os.environ['RELEASE_REDIS_SECRET_VERSION']:
            sys.exit('Candidate Redis secret binding differs from reviewed numbered version')
PY
health_path=/health/ready
[[ "$RELEASE_COMPONENT" == web ]] && health_path=/
for attempt in {1..12}; do
  if curl --fail --silent --show-error --max-time 10 "$candidate_url$health_path" >/dev/null; then
    break
  fi
  if (( attempt == 12 )); then echo 'Candidate health failed; stable traffic is unchanged.' >&2; exit 1; fi
  sleep 5
done

if [[ "$RELEASE_COMPONENT" == backend ]]; then
  # Readiness checks SQL only. Require the candidate's Redis connection before
  # it can receive stable traffic.
  health_json=$(curl --fail --silent --show-error --max-time 10 "$candidate_url/health") || {
    echo 'Candidate dependency health failed; stable traffic is unchanged.' >&2
    exit 1
  }
  HEALTH_JSON="$health_json" python3 - <<'PY'
import json, os, sys
try:
    health = json.loads(os.environ['HEALTH_JSON'])
    if health['checks']['redis']['status'] != 'up':
        raise ValueError('Redis is not connected')
except (KeyError, TypeError, ValueError) as exc:
    sys.exit(f'Candidate Redis health failed; stable traffic is unchanged: {exc}')
PY
fi

if [[ "$RELEASE_STAGE_ONLY" == true ]]; then
  [[ -n "${GITHUB_OUTPUT:-}" ]] || exit 1
  printf 'revision=%s\ntag=%s\nurl=%s\nprior_revision=%s\nredis_secret_version=%s\n' "$revision" "$tag" "$candidate_url" "$prior_revision" "$RELEASE_REDIS_SECRET_VERSION" >> "$GITHUB_OUTPUT"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf 'Candidate %s at %s passed health. Review booking, signup, rollback, and budget before approving promotion.\n' "$revision" "$candidate_url" >> "$GITHUB_STEP_SUMMARY"
  fi
  release_ok=true
  exit 0
fi

# Traffic can move before the CLI reports an error. Always attempt rollback.
promoted=true
gcloud run services update-traffic "$RELEASE_SERVICE" --to-revisions "$revision=100" \
  --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --quiet
stable_url=$(gcloud run services describe "$RELEASE_SERVICE" --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --format='value(status.url)')
curl --fail --silent --show-error --max-time 10 "$stable_url$health_path" >/dev/null
gcloud run services update-traffic "$RELEASE_SERVICE" --remove-tags "$tag" \
  --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --quiet
service_json=$(gcloud run services describe "$RELEASE_SERVICE" --project "$RELEASE_PROJECT" --region "$RELEASE_REGION" --format=json)
export RELEASE_SERVICE_JSON="$service_json" RELEASE_PROMOTED_REVISION="$revision"
python3 - <<'PY'
import json, os, sys
s = json.loads(os.environ['RELEASE_SERVICE_JSON'])
if s['metadata']['annotations'].get('run.googleapis.com/maxScale') != '2':
    sys.exit('Service maximum is not two')
if s['metadata']['annotations'].get('run.googleapis.com/minScale', '0') != '0':
    sys.exit('Service minimum is not zero')
if not any(t.get('revisionName') == os.environ['RELEASE_PROMOTED_REVISION'] and t.get('percent') == 100
           for t in s['status']['traffic']):
    sys.exit('Candidate does not serve all stable traffic')
if any(t.get('tag') == os.environ['RELEASE_TAG'] for t in s['status']['traffic']):
    sys.exit('Candidate tag remains reachable')
PY
release_ok=true
printf 'Released %s from %s to %s (%s)\n' "$RELEASE_SERVICE" "$RELEASE_SHA" "$revision" "$stable_url"
