#!/usr/bin/env python3
"""Exercise the live guard with fake gcloud responses, without cloud access."""
import copy
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

GUARD = Path(__file__).with_name('check-seed-staging.sh').resolve()
TRAFFIC = [{"revisionName": "api-old", "percent": 90},
           {"revisionName": "api-canary", "percent": 10, "tag": "canary"}]
JOBS = [{"name": "projects/test/locations/test/jobs/parkpal-seed-" + name, "state": "PAUSED"}
        for name in ("booking", "hourly", "maintenance")]


class StagingTests(unittest.TestCase):
    def check(self, phase='after', traffic=None, spec=None, jobs=None, expected=None, scheduler_error=None):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'seed-staging.json').write_text(json.dumps(expected or {
                'api_traffic': [{'revision': t['revisionName'], 'percent': t['percent'],
                                 'tag': t.get('tag', '')} for t in TRAFFIC],
                'scheduler_paused': True,
            }))
            (root / 'service.json').write_text(json.dumps({
                'status': {'traffic': TRAFFIC if traffic is None else traffic},
                'spec': {'traffic': TRAFFIC if spec is None else spec},
            }))
            (root / 'jobs.json').write_text(json.dumps(JOBS if jobs is None else jobs))
            fake = root / 'gcloud'
            fake.write_text('#!/bin/sh\ncase "$1 $2" in\n"run services") cat service.json;;\n"scheduler jobs") if [ -n "$SCHEDULER_ERROR" ]; then echo "$SCHEDULER_ERROR" >&2; exit 1; fi; cat jobs.json;;\n*) exit 99;;\nesac\n')
            fake.chmod(0o755)
            return subprocess.run(['bash', str(GUARD), phase], cwd=root,
                                  env=dict(os.environ, PATH=directory + ':' + os.environ['PATH'],
                                           SCHEDULER_ERROR=scheduler_error or ''),
                                  capture_output=True).returncode

    def test_matching_before_and_after(self):
        for phase in ('before', 'after'):
            self.assertEqual(self.check(phase), 0)

    def test_traffic_drift(self):
        for field, value in [('revisionName', 'new'), ('percent', 80), ('tag', 'changed')]:
            for phase in ('before', 'after'):
                traffic = copy.deepcopy(TRAFFIC)
                traffic[0][field] = value
                with self.subTest(field=field, phase=phase):
                    self.assertNotEqual(self.check(phase, traffic=traffic), 0)

    def test_explicit_pins_after_apply(self):
        spec = copy.deepcopy(TRAFFIC)
        spec[0]['latestRevision'] = True
        self.assertNotEqual(self.check(spec=spec), 0)
        del spec[0]['revisionName']
        self.assertNotEqual(self.check(spec=spec), 0)
        self.assertNotEqual(self.check(spec=[]), 0)

    def test_scheduler_missing_only_allowed_before_apply(self):
        self.assertEqual(self.check('before', jobs=[]), 0)
        self.assertNotEqual(self.check(jobs=[]), 0)
        self.assertNotEqual(self.check(jobs=JOBS[:2]), 0)

    def test_disabled_scheduler_only_allowed_before_apply(self):
        error = 'SERVICE_DISABLED: Cloud Scheduler API has not been used in project'
        self.assertEqual(self.check('before', scheduler_error=error), 0)
        self.assertNotEqual(self.check('after', scheduler_error=error), 0)
        self.assertNotEqual(self.check('before', scheduler_error='PERMISSION_DENIED'), 0)

    def test_enabled_and_unexpected_jobs(self):
        for phase in ('before', 'after'):
            jobs = copy.deepcopy(JOBS)
            jobs[0]['state'] = 'ENABLED'
            self.assertNotEqual(self.check(phase, jobs=jobs), 0)
            self.assertNotEqual(self.check(phase, jobs=JOBS + [{
                'name': 'parkpal-seed-unexpected', 'state': 'PAUSED'}]), 0)

    def test_expected_scheduler_must_be_paused(self):
        self.assertNotEqual(self.check(expected={'api_traffic': [], 'scheduler_paused': False}), 0)


if __name__ == '__main__':
    unittest.main()
