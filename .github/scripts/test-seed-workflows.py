#!/usr/bin/env python3
"""Check release routing and the disabled seed apply contract."""
import json
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


def workflow(name):
    # Ruby's bundled YAML parser treats the plain key "on" as boolean true.
    source = ROOT / ".github/workflows" / f"{name}.yml"
    data = json.loads(subprocess.check_output([
        "ruby", "-ryaml", "-rjson", "-e", "puts JSON.generate(YAML.safe_load_file(ARGV[0]))", source
    ]))
    data["on"] = data.pop("true", data.get("on"))
    return data


deploy = workflow("deploy-backend")
seed = workflow("seed-infrastructure")
jobs = deploy["jobs"]
plan = seed["jobs"]["plan"]
apply = seed["jobs"]["apply"]


class DeploymentTests(unittest.TestCase):
    def test_web_publisher_secret_crosses_reusable_workflow_boundary(self):
        web = workflow("deploy-web")
        release = workflow("release-candidate")
        self.assertEqual(web["jobs"]["release"]["secrets"], {
            "GCP_SA_KEY": "${{ secrets.GCP_SA_KEY }}"})
        self.assertFalse(release["on"]["workflow_call"]["secrets"]["GCP_SA_KEY"]["required"])
        self.assertNotIn("secrets", jobs["release"])

    def test_both_publishers_resolve_the_platform_digest(self):
        backend = (ROOT / ".github/scripts/deploy-seed-backend.sh").read_text()
        web = workflow("deploy-web")["jobs"]["deploy"]["steps"]
        web_build = next(step for step in web if step.get("id") == "image")["run"]
        for script in (backend, web_build):
            self.assertIn("docker manifest inspect", script)
            self.assertIn("resolve-run-image.py", script)
        for name in ("deploy-backend", "deploy-web"):
            self.assertIn(".github/scripts/resolve-run-image.py", workflow(name)["on"]["push"]["paths"])

    def test_dev_push_and_promotion_routes(self):
        web = workflow("deploy-web")
        release = workflow("release-candidate")
        self.assertEqual(deploy["on"]["push"]["branches"], ["dev"])
        self.assertEqual(web["on"]["push"]["branches"], ["dev"])
        self.assertEqual(jobs["release"]["uses"], "./.github/workflows/release-candidate.yml")
        self.assertEqual(web["jobs"]["release"]["uses"], "./.github/workflows/release-candidate.yml")
        self.assertEqual(release["jobs"]["release"]["environment"], "${{ inputs.environment }}")
        self.assertIn("vars.SEED_INFRA_APPLY_ENABLED == 'true'", apply["if"])

    def test_release_is_immutable_and_fail_closed(self):
        release = workflow("release-candidate")
        steps = release["jobs"]["release"]["steps"]
        checkout = next(step for step in steps if step.get("uses") == "actions/checkout@v4")
        self.assertEqual(checkout["with"]["ref"], "${{ inputs.source_sha }}")
        validation = next(step for step in steps if step.get("name") == "Validate release target and prerequisites")
        self.assertIn('"$SOURCE_SHA" == "$GITHUB_SHA"', validation["run"])
        self.assertIn("Environment and ref mismatch", validation["run"])
        auth = next(step for step in steps if step.get("name") == "Authenticate scoped Run deployer")
        self.assertEqual(auth["uses"], "google-github-actions/auth@v2")
        self.assertNotIn("GCP_SA_KEY", str(auth))
        script = (ROOT / ".github/scripts/release-candidate.sh").read_text()
        for token in ("--no-traffic", "--max-instances 1", "--max 2",
                      "/health/ready", "--to-revisions", "prior_revision=100",
                      "parkpal-demo-db"):
            if token == "parkpal-demo-db":
                self.assertIn(token, str(release))
            else:
                self.assertIn(token, script)

    def test_seed_apply_is_disabled(self):
        self.assertIn("vars.SEED_INFRA_APPLY_ENABLED == 'true'", apply["if"])
        self.assertNotIn("seed-infrastructure", jobs)
        self.assertEqual(jobs["image"]["steps"][-1]["run"], "bash .github/scripts/deploy-seed-backend.sh")


class WorkflowMaintenanceTests(unittest.TestCase):
    def test_all_workflows_are_linted(self):
        validation = workflow("workflow-validation")
        for event in ("push", "pull_request"):
            self.assertIn(".github/workflows/**", validation["on"][event]["paths"])
            self.assertIn(".github/scripts/**", validation["on"][event]["paths"])
        lint = next(s for s in validation["jobs"]["validate"]["steps"] if "actionlint" in s.get("uses", ""))
        self.assertNotIn(".github/workflows/", lint["with"]["args"])
        self.assertEqual(validation["permissions"], {"contents": "read"})

    def test_tests_fail_jobs(self):
        pr = workflow("pr-checks")
        for name in ("backend-tests", "frontend-web-tests", "frontend-mobile-checks"):
            job = pr["jobs"][name]
            self.assertFalse(job.get("continue-on-error"))
            for step in job["steps"]:
                if step.get("name") in ("Run tests", "Type check"):
                    self.assertFalse(step.get("continue-on-error"))
                    self.assertNotIn("||", step["run"])
                    # Execute the real shell with test commands replaced by failures.
                    fake = "npm() { return 23; }; npx() { return 23; }; cd() { return 0; };"
                    result = subprocess.run(["bash", "-eo", "pipefail", "-c", fake + step["run"]])
                    self.assertEqual(result.returncode, 23)
        web = pr["jobs"]["frontend-web-tests"]["steps"][-1]
        self.assertIn("--run", web["run"])

    def test_preview_has_no_apply_or_migration(self):
        self.assertIn("vars.SEED_INFRA_APPLY_ENABLED == 'true'", apply["if"])
        scripts = "\n".join(s.get("run", "") for s in plan["steps"])
        self.assertNotIn("tofu apply", scripts)
        self.assertNotIn("gcloud run jobs execute", scripts)
        upload = plan["steps"][-1]["with"]
        self.assertEqual(set(upload["path"].splitlines()), {
            "infra/dev-seed/seed.tfplan", "infra/dev-seed/seed-plan.txt", "infra/dev-seed/seed-staging.json"})
        download = next(s for s in apply["steps"] if "download-artifact" in s.get("uses", ""))
        self.assertEqual(download["with"]["path"], "infra/dev-seed")
        self.assertFalse(seed["concurrency"]["cancel-in-progress"])

    def test_web_digest_environment_and_serialization(self):
        web = workflow("deploy-web")["jobs"]
        self.assertEqual(web["build-and-test"]["environment"], "${{ needs.setup.outputs.environment }}")
        self.assertEqual(web["deploy"]["environment"]["name"], web["build-and-test"]["environment"])
        self.assertFalse(web["deploy"]["concurrency"]["cancel-in-progress"])
        steps = web["deploy"]["steps"]
        push = next(s for s in steps if s.get("id") == "image")
        self.assertIn("sha256:", push["run"])
        self.assertEqual(web["deploy"]["outputs"]["image"], "${{ steps.image.outputs.image }}")
        self.assertEqual(web["release"]["with"]["image"], "${{ needs.deploy.outputs.image }}")

    def test_mobile_and_browser_routing(self):
        mobile = workflow("mobile-eas-build")
        self.assertEqual(set(mobile["on"]["push"]["branches"]), {"qa", "main"})
        job = mobile["jobs"]["build"]
        self.assertEqual(job["timeout-minutes"], 120)
        self.assertFalse(job["concurrency"]["cancel-in-progress"])
        build = next(s for s in job["steps"] if s.get("name") == "Build app")
        self.assertIn("--wait", build["run"])
        self.assertNotIn("--no-wait", build["run"])
        config = next(s for s in job["steps"] if s.get("id") == "build-config")["run"]
        with tempfile.TemporaryDirectory() as directory:
            for event, ref, profile, expected in [
                ("push", "refs/heads/qa", "", "staging"),
                ("push", "refs/heads/main", "", "production"),
                ("workflow_dispatch", "refs/heads/dev", "staging", "staging"),
                ("workflow_dispatch", "refs/heads/dev", "production", "production"),
                ("workflow_dispatch", "refs/heads/dev", "preview", "preview"),
            ]:
                script = config
                for key, value in {"github.event_name": event, "github.ref": ref,
                                   "github.event.inputs.profile": profile,
                                   "github.event.inputs.platform": "android"}.items():
                    script = script.replace("${{ " + key + " }}", value)
                output = Path(directory, "output")
                output.write_text("")
                subprocess.run(["bash", "-ec", script], env=dict(os.environ, GITHUB_OUTPUT=str(output)), check=True)
                self.assertIn("profile=" + expected, output.read_text())
        browser = workflow("playwright")
        for event in ("push", "pull_request"):
            self.assertEqual(set(browser["on"][event]["branches"]), {"dev", "qa", "main"})
        self.assertNotIn("--pass-with-no-tests", json.dumps(browser))

    def test_manual_coverage_and_performance_contracts(self):
        coverage = workflow("test-coverage")
        self.assertEqual(set(coverage["on"]), {"workflow_dispatch"})
        for name in ("backend-tests", "mobile-tests", "web-tests"):
            step = next(s for s in coverage["jobs"][name]["steps"] if s.get("name") == "Run tests with coverage")
            for reporter in ("json-summary", "lcov", "html"):
                self.assertIn(reporter, step["run"])
        performance = workflow("performance-testing")
        self.assertNotIn("performance-comparison", performance["jobs"])
        for job in ("artillery-load-test", "k6-stress-test"):
            scripts = "\n".join(s.get("run", "") for s in performance["jobs"][job]["steps"])
            self.assertIn("run-performance.sh", scripts)
            self.assertIn("wait-for-http.sh", scripts)
            self.assertNotIn("npm run seed ||", scripts)
        self.assertIn("soak", performance["jobs"]["artillery-load-test"]["if"])
        self.assertIn("spike", performance["jobs"]["k6-stress-test"]["if"])


class RunImageTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("run_image", ROOT / ".github/scripts/resolve-run-image.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.resolve = module.resolve
        self.image = "gcr.io/parkpal-474417/parkpal-backend@sha256:" + "a" * 64
        self.child = {"digest": "sha256:" + "b" * 64,
                      "platform": {"os": "linux", "architecture": "amd64"}}
        self.index = {"mediaType": "application/vnd.oci.image.index.v1+json",
                      "manifests": [self.child, {"digest": "sha256:" + "c" * 64,
                          "platform": {"os": "unknown", "architecture": "unknown"}}]}

    def test_index_resolves_child_while_preserving_repository(self):
        self.assertEqual(self.resolve(self.image, self.index), self.image.split("@")[0] + "@" + self.child["digest"])

    def test_single_manifest_retains_original_digest(self):
        for media in ("application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json"):
            self.assertEqual(self.resolve(self.image, {"mediaType": media}), self.image)

    def test_docker_manifest_list_resolves_child(self):
        self.index["mediaType"] = "application/vnd.docker.distribution.manifest.list.v2+json"
        self.assertTrue(self.resolve(self.image, self.index).endswith(self.child["digest"]))

    def test_missing_ambiguous_or_invalid_platform_fails_closed(self):
        for children in ([], [self.child, self.child], [dict(self.child, digest="latest")]):
            with self.subTest(children=children), self.assertRaises(ValueError):
                self.resolve(self.image, dict(self.index, manifests=children))

    def test_mutable_input_and_unknown_manifest_fail_closed(self):
        with self.assertRaises(ValueError):
            self.resolve("gcr.io/parkpal-474417/parkpal-backend:latest", self.index)
        with self.assertRaises(ValueError):
            self.resolve(self.image, {"mediaType": "unknown"})


if __name__ == "__main__":
    unittest.main()
