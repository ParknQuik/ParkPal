#!/usr/bin/env python3
"""Reject destructive or out-of-scope seed plans before artifact publication."""
import json
import sys

ALLOWED = {
    "google_project_service", "google_compute_network", "google_compute_subnetwork",
    "google_compute_address", "google_compute_router", "google_compute_router_nat",
    "google_sql_database_instance", "google_sql_database", "google_storage_bucket",
    "google_service_account", "google_project_iam_member", "google_storage_bucket_iam_member",
    "google_service_account_iam_member", "google_secret_manager_secret_iam_member",
    "google_cloud_run_v2_service", "google_cloud_run_v2_job",
    "google_cloud_run_v2_service_iam_member", "google_cloud_run_v2_service_iam_policy",
    "google_cloud_scheduler_job",
}


def check(plan):
    errors = []
    api_seen = False
    for resource in plan.get("resource_changes", []):
        if resource.get("mode") == "data":
            errors.append("Data reads require explicit review: " + resource["address"])
            continue
        address = resource["address"]
        change = resource["change"]
        after = change.get("after") or {}
        if resource["type"] not in ALLOWED:
            errors.append("Unexpected resource: " + address)
        if "delete" in change["actions"]:
            errors.append("Deletion/replacement forbidden: " + address)
        if after.get("project", "parkpal-474417") != "parkpal-474417":
            errors.append("Wrong project: " + address)
        for key in ("region", "location"):
            if key in after and str(after[key]).lower() != "asia-southeast1":
                errors.append("Wrong region: " + address)
        if address == 'google_cloud_run_v2_service.seed["worker"]' and change.get("before"):
            traffic = after.get("traffic") or []
            if not traffic or any(t.get("type") != "TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION" or not t.get("revision") for t in traffic):
                errors.append("Existing worker traffic must pin explicit revisions")
        if address == 'google_cloud_run_v2_service.seed["api"]':
            api_seen = True
            if "create" in change["actions"] or not (change.get("before") or change.get("importing")):
                errors.append("Existing API must be adopted, never created")
    if not api_seen:
        errors.append("Existing API absent from plan")
    return errors


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as source:
        errors = check(json.load(source))
    if errors:
        sys.exit("\n".join(errors))
    print("Seed plan boundaries passed; human review of settings and imports still required.")
