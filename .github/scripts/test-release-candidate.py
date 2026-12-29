#!/usr/bin/env python3
"""Exercise candidate staging and promotion without cloud access."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
IMAGE = "gcr.io/parkpal-474417/parkpal-backend@sha256:" + "b" * 64
SHA = "a" * 40
SQL = "parkpal-474417:asia-southeast1:parkpal-demo-db"

FAKE_GCLOUD = """#!/usr/bin/env python3
import json, os, pathlib, sys
state_path = pathlib.Path(os.environ['FAKE_STATE'])
state = state_path.read_text()
args = sys.argv[1:]
if args[:3] == ['run', 'services', 'describe']:
    if '--format=value(status.url)' in args:
        print('https://stable.example')
    else:
        stable = {'revisionName': 'prior', 'percent': 100}
        candidate = {'revisionName': 'candidate-rev', 'tag': 'candidate-' + 'a' * 12, 'url': 'https://candidate.example'}
        if state == 'initial':
            traffic = [stable]
        elif state == 'staged':
            traffic = [stable, candidate]
        elif state == 'promoted':
            traffic = [dict(candidate, percent=100)]
        else:
            traffic = [{'revisionName': 'candidate-rev', 'percent': 100}]
        print(json.dumps({
            'metadata': {'annotations': {'run.googleapis.com/maxScale': '2'}},
            'spec': {'template': {'metadata': {'annotations': {'run.googleapis.com/cloudsql-instances': os.environ['RELEASE_EXPECTED_SQL_INSTANCE']}},
                    'spec': {'containers': [{'env': [{'name': 'DATABASE_URL'}, {'name': 'REDIS_URL'}]}]}}},
            'status': {'url': 'https://stable.example', 'traffic': traffic}
        }))
elif args[:3] == ['run', 'revisions', 'describe']:
    print(json.dumps({'metadata': {'annotations': {
        'autoscaling.knative.dev/maxScale': '1',
        'run.googleapis.com/cloudsql-instances': os.environ['RELEASE_EXPECTED_SQL_INSTANCE']
    }}, 'spec': {'containers': [{'image': os.environ['RELEASE_IMAGE'], 'env': [
        {'name': 'REDIS_URL', 'valueFrom': {'secretKeyRef': {
            'name': 'wrong-redis-secret' if os.environ.get('FAKE_WRONG_SECRET') == '1' else 'parkpal-dev-upstash-redis-url',
            'key': os.environ['RELEASE_REDIS_SECRET_VERSION']
        }}}
    ]}]}}))
elif args[:2] == ['run', 'deploy']:
    if '--update-secrets' not in args or (
            'REDIS_URL=parkpal-dev-upstash-redis-url:' + os.environ['RELEASE_REDIS_SECRET_VERSION']
            not in args):
        sys.exit('Numbered Redis binding missing from deployment')
    state_path.write_text('staged')
    if os.environ.get('FAKE_DEPLOY_FAIL') == '1':
        sys.exit(1)
elif args[:3] == ['run', 'services', 'update-traffic']:
    if '--remove-tags' in args:
        state_path.write_text('cleaned')
    elif '--to-revisions' in args:
        state_path.write_text('promoted')
    else:
        sys.exit(2)
else:
    print(args, file=sys.stderr)
    sys.exit(2)
"""


class ReleaseCandidateTests(unittest.TestCase):
    def run_release(self, stage_only, fail_deploy=False, redis_up=True,
                    wrong_secret=False, existing=False, stale_prior=False):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "gcloud").write_text(FAKE_GCLOUD)
            (root / "gcloud").chmod(0o755)
            (root / "curl").write_text(
                "#!/bin/sh\n"
                "case \"$*\" in\n"
                "  */health) printf '%s\\n' \"$FAKE_HEALTH_JSON\" ;;\n"
                "esac\n"
                "exit 0\n")
            (root / "curl").chmod(0o755)
            state = root / "state"
            state.write_text("staged" if existing else "initial")
            output = root / "output"
            output.write_text("")
            env = dict(os.environ, PATH=directory + ":" + os.environ["PATH"],
                       FAKE_STATE=str(state), GITHUB_OUTPUT=str(output),
                       RELEASE_COMPONENT="backend", RELEASE_PROJECT="parkpal-474417",
                       RELEASE_REGION="asia-southeast1", RELEASE_SERVICE="parkpal-backend-dev",
                       RELEASE_IMAGE=IMAGE, RELEASE_SHA=SHA,
                       RELEASE_EXPECTED_SQL_INSTANCE=SQL,
                       RELEASE_REDIS_SECRET_VERSION="1",
                       RELEASE_STAGE_ONLY=str(stage_only).lower(),
                       RELEASE_EXISTING_REVISION="candidate-rev" if existing else "",
                       RELEASE_EXISTING_TAG="candidate-" + "a" * 12 if existing else "",
                       RELEASE_EXPECTED_PRIOR_REVISION="other" if stale_prior else "prior" if existing else "",
                       FAKE_DEPLOY_FAIL='1' if fail_deploy else '0',
                       FAKE_HEALTH_JSON='{"checks":{"redis":{"status":"up"}}}' if redis_up
                       else '{"checks":{"redis":{"status":"down"}}}',
                       FAKE_WRONG_SECRET='1' if wrong_secret else '0')
            result = subprocess.run(["bash", str(ROOT / ".github/scripts/release-candidate.sh")],
                                    env=env, capture_output=True, text=True)
            if stale_prior:
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(state.read_text(), "staged")
                return
            if fail_deploy or wrong_secret:
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(state.read_text(), "cleaned")
                return
            if not redis_up:
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Candidate Redis health failed", result.stderr)
                self.assertEqual(state.read_text(), "cleaned")
                return
            self.assertEqual(result.returncode, 0, result.stderr)
            if stage_only:
                self.assertEqual(state.read_text(), "staged")
                self.assertIn("revision=candidate-rev", output.read_text())
                self.assertIn("prior_revision=prior", output.read_text())
            else:
                self.assertEqual(state.read_text(), "cleaned")

    def test_stages_without_moving_traffic(self):
        self.run_release(True)

    def test_promotes_only_after_candidate_health(self):
        self.run_release(False)

    def test_failed_deploy_removes_partial_candidate_tag(self):
        self.run_release(False, fail_deploy=True)

    def test_unavailable_redis_keeps_stable_traffic(self):
        self.run_release(False, redis_up=False)

    def test_redis_failure_preserves_stable_traffic(self):
        self.run_release(True, redis_up=False)

    def test_wrong_secret_binding_preserves_stable_traffic(self):
        self.run_release(True, wrong_secret=True)

    def test_reviewed_candidate_promotes(self):
        self.run_release(False, existing=True)

    def test_changed_stable_revision_blocks_promotion(self):
        self.run_release(False, existing=True, stale_prior=True)


if __name__ == "__main__":
    unittest.main()
