#!/usr/bin/env python3
import copy
import importlib.util
from pathlib import Path
import unittest
import sys

sys.dont_write_bytecode = True

spec = importlib.util.spec_from_file_location("guard", Path(__file__).with_name("check-seed-plan.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class PlanGuardTests(unittest.TestCase):
    def setUp(self):
        self.api = {
            "address": 'google_cloud_run_v2_service.seed["api"]',
            "type": "google_cloud_run_v2_service", "mode": "managed",
            "change": {"actions": ["update"], "before": {"name": "parkpal-backend-dev"},
                       "after": {"project": "parkpal-474417", "location": "asia-southeast1"}},
        }

    def check(self, *resources):
        return guard.check({"resource_changes": list(resources)})

    def test_existing_api_update(self):
        self.assertEqual(self.check(self.api), [])

    def test_existing_api_import(self):
        self.api["change"].update(before=None, importing={"id": "existing"})
        self.assertEqual(self.check(self.api), [])

    def test_new_api_rejected(self):
        self.api["change"].update(before=None, actions=["create"])
        self.assertTrue(self.check(self.api))

    def test_replace_rejected(self):
        self.api["change"]["actions"] = ["delete", "create"]
        self.assertTrue(self.check(self.api))

    def test_missing_api_rejected(self):
        self.assertTrue(self.check())

    def test_wrong_scope_rejected(self):
        for key, value in [("project", "other-project"), ("location", "us-central1")]:
            resource = copy.deepcopy(self.api)
            resource["change"]["after"][key] = value
            self.assertTrue(self.check(resource))

    def test_existing_worker_requires_revision(self):
        worker = copy.deepcopy(self.api)
        worker["address"] = 'google_cloud_run_v2_service.seed["worker"]'
        self.assertTrue(self.check(self.api, worker))
        worker["change"]["after"]["traffic"] = [{"type": "TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION", "revision": "parkpal-backend-dev-worker-00001-abc"}]
        self.assertEqual(self.check(self.api, worker), [])

    def test_secret_payload_resource_rejected(self):
        secret = {"address": "google_secret_manager_secret_version.value", "type": "google_secret_manager_secret_version", "change": {"actions": ["create"], "after": {}}}
        self.assertTrue(self.check(self.api, secret))

    def test_secret_data_read_rejected(self):
        self.assertTrue(self.check(self.api, {"address": "data.secret", "mode": "data"}))


if __name__ == "__main__":
    unittest.main()
