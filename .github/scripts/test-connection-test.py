#!/usr/bin/env python3
"""Check the connection test's zero-traffic and binding guards."""
import importlib.util
import json
from pathlib import Path
import subprocess
import unittest

spec = importlib.util.spec_from_file_location("connection_test", Path(__file__).with_name("connection-test.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
ROOT = Path(__file__).resolve().parents[2]


def workflow(name):
    path = ROOT / ".github/workflows" / (name + ".yml")
    data = json.loads(subprocess.check_output([
        "ruby", "-ryaml", "-rjson", "-e", "puts JSON.generate(YAML.safe_load_file(ARGV[0]))", path
    ]))
    data["on"] = data.pop("true", data.get("on"))
    return data


def service(tagged=False):
    traffic = [{"revisionName": "stable", "percent": 100},
               {"revisionName": "old", "tag": module.OLD_TAG,
                "url": "https://candidate-9b4658afd1d3---parkpal-backend-dev-hash.a.run.app"}]
    if tagged:
        traffic.append({"revisionName": "new", "tag": "connection-123456789abc",
                        "url": "https://connection-123456789abc---parkpal-backend-dev-hash.a.run.app"})
    return {"metadata": {"annotations": {"run.googleapis.com/maxScale": "2"}},
            "status": {"url": "https://parkpal-backend-dev-242395665565.asia-southeast1.run.app", "traffic": traffic}}


class ConnectionTestGuards(unittest.TestCase):
    def test_manual_option_routes_only_to_isolated_workflow(self):
        deploy = workflow("deploy-web")
        connection = workflow("connection-test")
        self.assertIn("workflow_dispatch", deploy["on"])
        self.assertIn("connection_test", deploy["on"]["workflow_dispatch"]["inputs"])
        self.assertIn("workflow_call", connection["on"])
        self.assertEqual(deploy["jobs"]["connection"]["uses"], "./.github/workflows/connection-test.yml")
        self.assertIn("refs/heads/dev", deploy["jobs"]["connection"]["if"])
        self.assertIn("!inputs.connection_test", deploy["jobs"]["setup"]["if"])
        self.assertNotIn("promotion", connection["jobs"])

    def test_new_tag_preserves_old_tag_and_stable_traffic(self):
        result = module.assert_unchanged(service(), service(True), "connection-123456789abc")
        self.assertEqual(result["revisionName"], "new")

    def test_rejects_traffic_or_existing_tag_change(self):
        before, after = service(), service(True)
        after["status"]["traffic"][-1]["percent"] = 1
        with self.assertRaisesRegex(ValueError, "zero traffic"):
            module.assert_unchanged(before, after, "connection-123456789abc")
        after = service(True)
        after["status"]["traffic"][1]["revisionName"] = "replaced"
        with self.assertRaisesRegex(ValueError, "Existing candidate"):
            module.assert_unchanged(before, after, "connection-123456789abc")

    def test_derives_tag_url_from_service_metadata(self):
        self.assertEqual(module.tag_url(service(), "connection-123456789abc"),
                         "https://connection-123456789abc---parkpal-backend-dev-hash.a.run.app")

    def test_rejects_missing_or_unexpected_existing_tag_url(self):
        missing = service()
        missing["status"]["traffic"].pop(1)
        with self.assertRaisesRegex(ValueError, "Expected one URL"):
            module.tag_url(missing, "connection-123456789abc")
        malformed = service()
        malformed["status"]["traffic"][1]["url"] = "https://unexpected-host.a.run.app"
        with self.assertRaisesRegex(ValueError, "Invalid Cloud Run tag URL"):
            module.tag_url(malformed, "connection-123456789abc")

    def test_checks_backend_digest_sql_redis_cors_and_limit(self):
        image = "gcr.io/parkpal-474417/parkpal-backend@sha256:" + "a" * 64
        origins = "https://stable.example,https://connection.example"
        revision = {"metadata": {"annotations": {
            "run.googleapis.com/cloudsql-instances": module.SQL,
            "autoscaling.knative.dev/maxScale": "1"}},
            "spec": {"containers": [{"image": image, "env": [
                {"name": "DATABASE_URL", "valueFrom": {"secretKeyRef": {"name": "db", "key": "1"}}},
                {"name": "REDIS_URL", "valueFrom": {"secretKeyRef": {"name": module.REDIS_SECRET, "key": "1"}}},
                {"name": "CORS_ALLOWED_ORIGINS", "value": origins}]}]}}
        module.assert_backend(revision, image, "1", origins)
        revision["spec"]["containers"][0]["env"][-1]["value"] = "https://stable.example"
        with self.assertRaisesRegex(ValueError, "CORS"):
            module.assert_backend(revision, image, "1", origins)


if __name__ == "__main__":
    unittest.main()
