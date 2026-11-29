#!/usr/bin/env python3
"""Check the parsed deployment contract and exercise the migration shell step."""
import json
import os
from pathlib import Path
import re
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
manual_dev = "github.event_name == 'workflow_dispatch' && inputs.environment == 'development' && github.ref == 'refs/heads/dev'"
called_dev = manual_dev.replace("inputs.environment", "github.event.inputs.environment")


class DeploymentTests(unittest.TestCase):
    def test_routes(self):
        self.assertEqual(set(deploy["on"]), {"workflow_dispatch", "push"})
        self.assertEqual(set(deploy["on"]["push"]["branches"]), {"qa", "main"})
        self.assertEqual(jobs["stage-seed"]["if"], manual_dev)
        self.assertEqual(jobs["seed-infrastructure"]["if"], manual_dev)
        self.assertEqual(plan["if"], called_dev)
        self.assertEqual(jobs["deploy"]["if"], "github.event_name != 'workflow_dispatch' || inputs.environment != 'development'")
        steps = [step.get("name") for step in jobs["deploy"]["steps"]]
        self.assertLess(steps.index("Run database migrations"), steps.index("Deploy to Cloud Run"))
        self.assertEqual(seed["jobs"]["validate-pr"]["if"], "github.event_name == 'pull_request'")

    def test_route_matrix(self):
        def enabled(expression, event, ref, environment, approved=False):
            values = {
                "github.event_name": event, "github.ref": ref,
                "github.event.inputs.environment": environment, "inputs.environment": environment,
                "inputs.apply": approved, "inputs.release_evidence": "https://example.test/review" if approved else "",
            }
            for name, value in values.items():
                expression = expression.replace(name, repr(value))
            return bool(eval(expression.replace("&&", " and ").replace("||", " or "), {"__builtins__": {}}))

        for event, ref, environment, approved, expected in [
            ("workflow_dispatch", "refs/heads/dev", "development", False, (True, True, False, False)),
            ("workflow_dispatch", "refs/heads/dev", "development", True, (True, True, True, False)),
            ("push", "refs/heads/dev", "", False, (False, False, False, False)),
            ("push", "refs/heads/qa", "", False, (False, False, False, True)),
            ("push", "refs/heads/main", "", False, (False, False, False, True)),
            ("workflow_dispatch", "refs/heads/dev", "staging", False, (False, False, False, True)),
            ("workflow_dispatch", "refs/heads/main", "production", False, (False, False, False, True)),
        ]:
            triggered = event != "push" or ref.split("/")[-1] in deploy["on"]["push"]["branches"]
            actual = tuple(triggered and enabled(job["if"], event, ref, environment, approved)
                           for job in (jobs["stage-seed"], plan, apply, jobs["deploy"]))
            with self.subTest(event=event, ref=ref, environment=environment, approved=approved):
                self.assertEqual(actual, expected)

    def test_digest_and_permissions(self):
        caller = jobs["seed-infrastructure"]
        self.assertEqual(caller["needs"], "stage-seed")
        self.assertEqual(caller["uses"], "./.github/workflows/seed-infrastructure.yml")
        self.assertEqual(jobs["stage-seed"]["outputs"]["image"], "${{ steps.image.outputs.image }}")
        publisher = next(s for s in jobs["stage-seed"]["steps"] if s.get("id") == "image")
        self.assertEqual(publisher["run"], "bash .github/scripts/deploy-seed-backend.sh")
        self.assertEqual(caller["with"], dict(image="${{ needs.stage-seed.outputs.image }}",
                         apply="${{ inputs.apply }}", release_evidence="${{ inputs.release_evidence }}"))
        for job in (caller, plan, apply):
            self.assertEqual(job["permissions"], {"actions": "read", "contents": "read", "id-token": "write"})

    def test_preview_and_protected_apply(self):
        for trigger in (deploy["on"]["workflow_dispatch"], seed["on"]["workflow_call"]):
            self.assertIs(trigger["inputs"]["apply"]["default"], False)
        self.assertEqual(apply["if"], "inputs.apply && inputs.release_evidence != '' && " + called_dev)
        self.assertEqual(apply["needs"], "plan")
        self.assertEqual(apply["environment"], "development-infrastructure")
        upload = plan["steps"][-1]
        self.assertEqual(upload["uses"], "actions/upload-artifact@v4")
        download = next(s for s in apply["steps"] if s.get("uses") == "actions/download-artifact@v4")
        artifact = "seed-plan-${{ github.run_id }}-${{ github.run_attempt }}"
        self.assertEqual(upload["with"]["name"], artifact)
        self.assertEqual(download["with"]["name"], artifact)
        self.assertIn("infra/dev-seed/seed.tfplan", upload["with"]["path"].splitlines())
        names = [s.get("name") for s in apply["steps"]]
        self.assertLess(names.index("Apply the reviewed saved plan"), names.index("Execute managed seed migration"))
        self.assertIn("tofu apply -input=false -lock-timeout=5m seed.tfplan",
                      apply["steps"][names.index("Apply the reviewed saved plan")]["run"])

    def test_preview_skips_missing_apply_prerequisites(self):
        protection = next(s for s in plan["steps"] if s.get("name") == "Verify apply environment protection")
        self.assertEqual(protection["if"], "inputs.apply")
        initialize = next(s for s in plan["steps"] if s.get("name") == "Initialize and validate")
        script = initialize["run"]
        self.assertIn('if [[ "$APPLY_REQUESTED" == true ]]; then', script)
        self.assertEqual(script.count('gcloud secrets versions describe'), 2)
        self.assertIn('[[ "$version" =~ ^[1-9][0-9]*$ ]]', script)
        self.assertEqual(initialize["env"]["APPLY_REQUESTED"], "${{ inputs.apply }}")
        save = next(s for s in plan["steps"] if s.get("name") == "Save plan and enforce seed boundaries")
        self.assertIn("DESIGN-REVIEW PREVIEW ONLY: NOT APPLICABLE", save["run"])

        # Run the actual pre-plan shell gate with an existing bucket but no seed secrets.
        preplan = script.split('jq --arg image', 1)[0]
        names = re.search(r'required_secrets=\(([^)]+)\)', preplan).group(1).split()
        inputs = json.dumps({"secret_versions": {name: "1" for name in names}})
        with tempfile.TemporaryDirectory() as directory:
            fake = Path(directory, "gcloud")
            fake.write_text('#!/bin/sh\ncase "$1 $2 $3" in\n"storage buckets describe") exit 0;;\n"secrets versions describe") exit 1;;\n*) exit 99;;\nesac\n')
            fake.chmod(0o755)
            for requested, expected in (("false", 0), ("true", 1)):
                result = subprocess.run(["bash", "-e", "-c", preplan], cwd=directory,
                                        env=dict(os.environ, PATH=directory + ':' + os.environ['PATH'],
                                                 WIF_PROVIDER='projects/1/locations/global/workloadIdentityPools/p/providers/p',
                                                 PLAN_SERVICE_ACCOUNT='plan@example.test', STATE_BUCKET='state',
                                                 SEED_INPUTS=inputs,
                                                 IMAGE_DIGEST='gcr.io/parkpal-474417/parkpal-backend@sha256:' + 'a' * 64,
                                                 APPLY_REQUESTED=requested), capture_output=True)
                self.assertEqual(result.returncode, expected, result.stderr.decode())

    def test_migration_outcome(self):
        step = next(s for s in apply["steps"] if s.get("name") == "Execute managed seed migration")
        self.assertFalse(step.get("continue-on-error"))
        with tempfile.TemporaryDirectory() as directory:
            summary = Path(directory, "summary")
            for status, message in [(0, "successfully"), (1, "failed")]:
                summary.write_text("")
                fake = 'gcloud() { [[ "$*" == "run jobs execute parkpal-seed-migrate --wait --region=asia-southeast1 --project=parkpal-474417" ]] || return 2; return "$STATUS"; }'
                result = subprocess.run(["bash", "-ec", fake + "\n" + step["run"]],
                                        env=dict(os.environ, STATUS=str(status), GITHUB_STEP_SUMMARY=str(summary)))
                self.assertEqual(result.returncode, status)
                self.assertIn(message, summary.read_text())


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
        for job in (jobs["stage-seed"], plan):
            scripts = "\n".join(s.get("run", "") for s in job["steps"])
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
        deploy_step = next(s for s in steps if s.get("name") == "Deploy to Cloud Run")
        self.assertIn("--image ${{ steps.image.outputs.image }}", deploy_step["run"])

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


if __name__ == "__main__":
    unittest.main()
