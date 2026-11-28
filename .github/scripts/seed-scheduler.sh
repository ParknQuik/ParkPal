#!/usr/bin/env bash
set -euo pipefail

project=parkpal-474417
region=asia-southeast1
cloud=(--project="$project" --location="$region" --quiet)
groups=(booking hourly maintenance)
action="${1:-}"

# OpenTofu owns configuration and normal resume. Pause remains an incident stop.
if [[ "$action" == pause ]]; then
  existing=$(gcloud scheduler jobs list "${cloud[@]}" --format=json)
  for group in "${groups[@]}"; do
    name="parkpal-seed-$group"
    state=$(jq -r --arg suffix "/jobs/$name" '.[] | select(.name | endswith($suffix)) | .state' <<< "$existing")
    if [[ "$state" == ENABLED ]]; then
      gcloud scheduler jobs pause "$name" "${cloud[@]}"
    elif [[ "$state" != PAUSED ]]; then
      echo "$name is missing or in an unexpected state; verify the incident stop manually." >&2
      exit 1
    fi
  done
else
  echo 'Usage: bash .github/scripts/seed-scheduler.sh pause; configure/resume through reviewed OpenTofu inputs' >&2
  exit 1
fi
