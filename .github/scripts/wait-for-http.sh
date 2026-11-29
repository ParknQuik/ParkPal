#!/usr/bin/env bash
set -euo pipefail
url=${1:?expected health URL}
for attempt in {1..30}; do
  if curl --fail --silent --max-time 2 "$url" >/dev/null; then exit 0; fi
  sleep 2
done
echo "Service did not become healthy: $url" >&2
exit 1
