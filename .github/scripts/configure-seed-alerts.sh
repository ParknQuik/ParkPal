#!/usr/bin/env bash
set -euo pipefail

mode=${1:-}
if [[ "$mode" != --preview && "$mode" != --apply ]]; then
  echo 'Usage: configure-seed-alerts.sh --preview|--apply' >&2
  exit 1
fi

project=parkpal-474417
region=asia-southeast1
sql_instance=${SEED_SQL_INSTANCE:?Set the seed Cloud SQL instance name}
channel=${SEED_MONITORING_CHANNEL:?Set the full Cloud Monitoring notification channel name}
sql_connection_threshold=${SEED_SQL_CONNECTION_THRESHOLD:?Set the warning count using measured max_connections and operator reserve}
if [[ ! "$sql_instance" =~ ^[a-z][a-z0-9-]+$ ||
      ! "$channel" =~ ^projects/parkpal-474417/notificationChannels/[0-9]+$ ||
      ! "$sql_connection_threshold" =~ ^[1-9][0-9]*$ ]]; then
  echo 'Invalid seed instance, project notification channel, or connection threshold' >&2
  exit 1
fi

cloud=(--project="$project" --quiet)
api=parkpal-backend-dev
worker=parkpal-backend-dev-worker
run_filter="resource.type=\"cloud_run_revision\" AND resource.label.location=\"$region\""
sql_filter="resource.type=\"cloudsql_database\" AND resource.label.database_id=\"$project:$sql_instance\""

publish_policy() {
  local title="$1" condition="$2" policy existing
  policy=$(jq -cn --arg title "$title" --arg channel "$channel" --argjson condition "$condition" \
    '{displayName: $title, enabled: true, combiner: "OR", notificationChannels: [$channel], conditions: [{displayName: $title} + $condition]}')
  if [[ "$mode" == --preview ]]; then
    jq . <<< "$policy"
    return
  fi
  existing=$(gcloud monitoring policies list "${cloud[@]}" --format=json |
    jq -er --arg name "$title" '[.[] | select(.displayName == $name)] | if length > 1 then error("Duplicate policy name") else first.name // "" end')
  if [[ -n "$existing" ]]; then
    gcloud monitoring policies update "$existing" "${cloud[@]}" --policy="$policy"
  else
    gcloud monitoring policies create "${cloud[@]}" --policy="$policy"
  fi
}

run_errors() {
  local service="$1" threshold="$2" filter condition
  filter="metric.type=\"run.googleapis.com/request_count\" AND metric.label.response_code_class=\"5xx\" AND $run_filter AND resource.label.service_name=\"$service\""
  condition=$(jq -cn --arg filter "$filter" --argjson threshold "$threshold" '{conditionThreshold: {
    filter: $filter, duration: "0s", comparison: "COMPARISON_GT", thresholdValue: $threshold,
    aggregations: [{alignmentPeriod: "300s", perSeriesAligner: "ALIGN_SUM", crossSeriesReducer: "REDUCE_SUM"}]
  }}')
  publish_policy "ParkPal seed $service HTTP 5xx" "$condition"
}

job_heartbeat() {
  local group="$1" duration="$2" metric condition log_filter
  metric="parkpal_seed_${group}_success"
  log_filter="resource.type=\"cloud_run_revision\" AND resource.labels.location=\"$region\" AND resource.labels.service_name=\"$worker\" AND httpRequest.requestMethod=\"POST\" AND httpRequest.requestUrl =~ \"/jobs/$group$\" AND httpRequest.status=200"
  if [[ "$mode" == --apply ]]; then
    gcloud logging metrics update "$metric" "${cloud[@]}" --log-filter="$log_filter"
  else
    jq -cn --arg name "$metric" --arg filter "$log_filter" '{logMetric: $name, filter: $filter}'
  fi
  condition=$(jq -cn --arg duration "$duration" --arg filter "metric.type=\"logging.googleapis.com/user/$metric\" AND $run_filter" \
    '{conditionAbsent: {filter: $filter, duration: $duration,
      aggregations: [{alignmentPeriod: "60s", perSeriesAligner: "ALIGN_SUM", crossSeriesReducer: "REDUCE_SUM", groupByFields: ["resource.label.service_name"]}]
    }}')
  publish_policy "ParkPal seed missing $group job success" "$condition"
}

sql_pressure() {
  local name="$1" metric="$2" threshold="$3" reducer="$4" condition
  condition=$(jq -cn --arg filter "metric.type=\"cloudsql.googleapis.com/database/$metric\" AND $sql_filter" \
    --argjson threshold "$threshold" --arg reducer "$reducer" '{conditionThreshold: {
      filter: $filter, duration: "600s", comparison: "COMPARISON_GT", thresholdValue: $threshold,
      aggregations: [{alignmentPeriod: "60s", perSeriesAligner: "ALIGN_MEAN", crossSeriesReducer: $reducer}]
    }}')
  publish_policy "ParkPal seed Cloud SQL $name pressure" "$condition"
}

run_errors "$api" 2
run_errors "$worker" 0
job_heartbeat booking 900s
job_heartbeat hourly 5400s
job_heartbeat maintenance 82800s
sql_pressure CPU cpu/utilization 0.8 REDUCE_MAX
sql_pressure memory memory/utilization 0.8 REDUCE_MAX
sql_pressure connection postgresql/num_backends "$sql_connection_threshold" REDUCE_SUM
