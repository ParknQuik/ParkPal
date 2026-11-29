#!/usr/bin/env bash
set -euo pipefail
scenario=${1:?expected load, stress, spike, or soak}
node .github/scripts/check-performance-fixture.js
mkdir -p performance-testing/reports
case "$scenario" in
  load|soak)
    file=performance-testing/artillery/api-load-test.yml
    [[ "$scenario" != soak ]] || file=performance-testing/artillery/soak-test.yml
    args=()
    if [[ -n "${BASE_URL:-}" ]]; then args+=(--target "$BASE_URL"); fi
    # Hosted jobs cannot run the default 24-hour soak. CI uses one hour at
    # the same arrival rate; local runs retain the full scenario by default.
    if [[ "${PERFORMANCE_SMOKE:-false}" == true ]]; then
      args+=(--overrides '{"config":{"phases":[{"duration":2,"arrivalRate":1}]}}')
    elif [[ "${CI:-false}" == true && "$scenario" == soak ]]; then
      args+=(--overrides '{"config":{"phases":[{"duration":3600,"arrivalRate":50}]}}')
    fi
    artillery run "$file" "${args[@]}" --output "performance-testing/reports/artillery-$scenario-report.json"
    ;;
  stress|spike)
    args=()
    if [[ "${PERFORMANCE_SMOKE:-false}" == true ]]; then args+=(--stage 2s:1); fi
    k6 run "performance-testing/k6/$scenario-test.js" "${args[@]}" \
      --out "json=performance-testing/reports/k6-$scenario-report.json"
    ;;
  *) echo "Unknown performance scenario: $scenario" >&2; exit 2 ;;
esac
