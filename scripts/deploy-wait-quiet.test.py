import importlib.util
import os
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('quiet', Path(__file__).with_name('deploy-wait-quiet.py'))
quiet = importlib.util.module_from_spec(spec)
spec.loader.exec_module(quiet)


class QuietTests(unittest.TestCase):
    def run_wait(self, samples, **env):
        now = [0.0]
        logs = []
        feed = iter(samples)
        last = [samples[-1]]
        def sample():
            last[0] = next(feed, last[0])
            return last[0]
        def sleep(seconds):
            now[0] += seconds
        old = {k: os.environ.get(k) for k in env}
        os.environ.update({k: str(v) for k, v in env.items()})
        try:
            result = quiet.wait_quiet(sample=sample, sleep=sleep, clock=lambda: now[0], log=logs.append)
        finally:
            for k, v in old.items():
                os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)
        return result, now[0], logs

    def test_waits_until_load_drops_for_consecutive_samples(self):
        busy, calm = (9.0, 8, 40), (1.0, 8, 40)
        result, elapsed, logs = self.run_wait([busy, busy, calm, busy, calm, calm, calm])
        self.assertTrue(result)
        self.assertEqual(elapsed, 60)
        self.assertTrue(any('Waiting for a quiet Mac' in line for line in logs))

    def test_memory_pressure_counts_as_busy(self):
        result, _, logs = self.run_wait([(0.1, 8, 5)], DEPLOY_QUIET_MAX_WAIT_SECONDS=30)
        self.assertFalse(result)
        self.assertTrue(any('free memory' in line for line in logs))

    def test_gives_up_with_warning_after_maximum_wait(self):
        result, elapsed, logs = self.run_wait([(20.0, 8, 40)], DEPLOY_QUIET_MAX_WAIT_SECONDS=45)
        self.assertFalse(result)
        self.assertGreaterEqual(elapsed, 45)
        self.assertIn('WARNING', logs[-1])

    def test_unknown_memory_does_not_block(self):
        result, elapsed, _ = self.run_wait([(0.1, 8, None)])
        self.assertTrue(result)
        self.assertEqual(elapsed, 20)

    def test_can_be_disabled(self):
        self.assertTrue(self.run_wait([(99.0, 8, 1)], DEPLOY_QUIET_MAX_WAIT_SECONDS=0)[0])


if __name__ == '__main__':
    unittest.main()
