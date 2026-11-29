#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
container="parkpal-lighthouse-${PPID}"
cleanup() { docker stop "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM
docker run --rm -d --name "$container" -p 127.0.0.1:4173:80 \
  -v "$root/frontend/web/dist:/usr/share/nginx/html:ro" \
  -v "$root/frontend/web/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$root/frontend/web/security-headers.conf:/etc/nginx/security-headers.conf:ro" \
  nginx:alpine >/dev/null
for attempt in {1..30}; do
  if curl --fail --silent http://127.0.0.1:4173/health >/dev/null; then
    node "$root/.github/scripts/test-web-headers.js"
    echo "Lighthouse nginx ready at http://localhost:4173"
    while docker inspect "$container" >/dev/null 2>&1; do sleep 1; done
    exit 1
  fi
  sleep 1
done
echo 'Lighthouse nginx did not become ready' >&2
exit 1
