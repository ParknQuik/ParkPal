#!/usr/bin/env bash
set -euo pipefail
phase=${1:?expected before or after}
[[ "$phase" == before || "$phase" == after ]]
service=$(gcloud run services describe parkpal-backend-dev --region=asia-southeast1 --project=parkpal-474417 --format=json)
jq -e --slurpfile expected seed-staging.json --arg phase "$phase" '
  def targets: map({revision: .revisionName, percent: (.percent // 0), tag: (.tag // "")}) | sort;
  ($expected[0].api_traffic | map({revision, percent, tag: (.tag // "")}) | sort) as $pins |
  $expected[0].scheduler_paused == true and
  ($pins | length > 0) and ([$pins[].percent] | add == 100) and
  (.status.traffic | targets) == $pins and
  ($phase == "before" or
    ((.spec.traffic | targets) == $pins and all(.spec.traffic[]; .latestRevision != true)))
' <<<"$service" >/dev/null || { echo 'API traffic or requested Scheduler state differs from staging expectations.' >&2; exit 1; }

scheduler_error=$(mktemp)
trap 'rm -f "$scheduler_error"' EXIT
if jobs=$(gcloud scheduler jobs list --location=asia-southeast1 --project=parkpal-474417 --format=json 2>"$scheduler_error"); then
  :
elif [[ "$phase" == before ]] && grep -Eq 'SERVICE_DISABLED|has not been used in project|is disabled' "$scheduler_error"; then
  jobs='[]'
else
  cat "$scheduler_error" >&2
  exit 1
fi
jq -e --arg phase "$phase" '
  ["parkpal-seed-booking","parkpal-seed-hourly","parkpal-seed-maintenance"] as $expected |
  map(.name |= split("/")[-1]) | map(select(.name | startswith("parkpal-seed-"))) |
  all(.[]; .state == "PAUSED") and
  ((map(.name) - $expected) == []) and
  ($phase == "before" or (map(.name) | sort) == $expected)
' <<<"$jobs" >/dev/null || { echo 'Unexpected seed Scheduler jobs or pause state.' >&2; exit 1; }
