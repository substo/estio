import importlib.util
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location('lease', Path(__file__).with_name('deploy-lease-client.py'))
lease = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lease)
REV = 'a' * 40


class Holder:
    def __init__(self, lifetime=1):
        self.start = time.monotonic()
        self.lifetime = lifetime
        self.beats = []
        self.stdin = self

    def poll(self):
        return 0 if time.monotonic() - self.start >= self.lifetime else None

    def write(self, value):
        self.beats.append(time.monotonic() - self.start)

    def flush(self):
        pass


class LeaseTests(unittest.TestCase):
    def run_watch(self, source, holder=None, local_check=lambda: REV, timeout=.5, max_age=1, heartbeat=.03):
        holder = holder or Holder()
        with tempfile.TemporaryDirectory() as directory:
            ready = Path(directory) / 'ready'
            with self.assertRaises(RuntimeError) as failure:
                lease.supervise(holder, os.getpid(), REV, ready,
                    command=[sys.executable, '-c', source], heartbeat=heartbeat,
                    timeout=timeout, max_age=max_age, poll=.005, local_check=local_check)
            return str(failure.exception), holder, ready.exists()

    def test_slow_remote_does_not_starve_heartbeat(self):
        message, holder, ready = self.run_watch(f'import time; time.sleep(.2); print({REV!r})', Holder(.6))
        self.assertTrue(ready)
        self.assertGreaterEqual(sum(t < .2 for t in holder.beats), 4)
        self.assertIn('lease lost', message)

    def test_changed_remote_or_local_identity_stops_immediately(self):
        message, _, ready = self.run_watch("print('" + 'b' * 40 + "')")
        self.assertIn('tip changed', message)
        self.assertFalse(ready)
        message, _, ready = self.run_watch('import time; time.sleep(5)', local_check=lambda: 'b' * 40)
        self.assertIn('Candidate changed', message)
        self.assertFalse(ready)

    def test_unverifiable_remote_has_bounded_retry_and_fails_closed(self):
        message, holder, ready = self.run_watch('import time; time.sleep(5)', timeout=.05)
        self.assertIn('failed twice', message)
        self.assertGreaterEqual(len(holder.beats), 3)
        self.assertFalse(ready)

    def test_timed_out_probe_retries_within_remaining_freshness_budget(self):
        with tempfile.TemporaryDirectory() as directory:
            counter = Path(directory) / 'count'
            source = f"""
from pathlib import Path
import time
counter = Path({str(counter)!r})
count = int(counter.read_text()) + 1 if counter.exists() else 1
counter.write_text(str(count))
if count == 2:
    time.sleep(5)
elif count == 3:
    time.sleep(.08)
print({REV!r})
"""
            message, _, ready = self.run_watch(source, Holder(1.25),
                timeout=.35, max_age=.75, heartbeat=.22)
            self.assertTrue(ready)
            self.assertIn('lease lost', message)
            self.assertGreaterEqual(int(counter.read_text()), 3)

    def test_stale_verification_stops_even_before_probe_timeout(self):
        message, _, ready = self.run_watch('import time; time.sleep(5)', timeout=.5, max_age=.08)
        self.assertIn('verification expired', message)
        self.assertFalse(ready)

    def test_head_read_retries_after_a_slow_git_call(self):
        calls = []
        def run(*args, **kwargs):
            calls.append(kwargs['timeout'])
            if len(calls) < 3:
                raise subprocess.TimeoutExpired('git', kwargs['timeout'])
            return REV + '\n'
        self.assertEqual(lease.read_head(run=run, pause=0), REV)
        self.assertEqual(calls, [10, 10, 10])

    def test_head_read_fails_closed_when_git_never_answers(self):
        def run(*args, **kwargs):
            raise subprocess.TimeoutExpired('git', kwargs['timeout'])
        with self.assertRaisesRegex(RuntimeError, 'could not be verified'):
            lease.read_head(run=run, pause=0)

    def test_local_check_never_blocks_and_detects_a_changed_head(self):
        watcher = lease.LocalCheck(REV, check=lambda: 'b' * 40, max_age=5)
        watcher.poll()
        watcher.thread.join(1)
        with self.assertRaisesRegex(RuntimeError, 'Candidate changed'):
            watcher.poll()

    def test_local_check_expires_when_git_stays_unverifiable(self):
        def check():
            raise RuntimeError('slow')
        watcher = lease.LocalCheck(REV, check=check, max_age=.05)
        watcher.poll()
        watcher.thread.join(1)
        time.sleep(.06)
        with self.assertRaisesRegex(RuntimeError, 'verification expired'):
            watcher.poll()

    def test_stop_probe_never_raises_when_the_probe_will_not_exit(self):
        class Stuck:
            pid = 2 ** 22 + 1
            captured = ()
            def wait(self, timeout=None):
                raise subprocess.TimeoutExpired('git', timeout)
            def communicate(self, timeout=None):
                raise subprocess.TimeoutExpired('git', timeout)
        with mock.patch.object(lease.os, 'killpg', side_effect=ProcessLookupError):
            lease.stop_probe(Stuck())
            lease.stop_probe(None)

    def test_slow_probe_then_good_probe_continues_the_deploy(self):
        with tempfile.TemporaryDirectory() as directory:
            counter = Path(directory) / 'count'
            source = f"""
from pathlib import Path
import time
counter = Path({str(counter)!r})
count = int(counter.read_text()) + 1 if counter.exists() else 1
counter.write_text(str(count))
if count == 1:
    time.sleep(5)
print({REV!r})
"""
            message, _, ready = self.run_watch(source, Holder(1.0), timeout=.1,
                max_age=.8, heartbeat=.1)
            self.assertTrue(ready)
            self.assertIn('lease lost', message)
            self.assertGreaterEqual(int(counter.read_text()), 2)

    def test_unreapable_probe_after_kill_is_one_failed_probe_not_an_exception(self):
        def never_exits(self, timeout=None):
            raise subprocess.TimeoutExpired('git', timeout)
        with mock.patch.object(lease.subprocess.Popen, 'wait', never_exits):
            message, _, ready = self.run_watch('import time; time.sleep(5)', timeout=.05)
        self.assertIn('failed twice', message)
        self.assertFalse(ready)

    def test_grandchild_holding_output_open_does_not_hang_or_raise(self):
        source = ("import subprocess, sys; "
                  "subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(4)'], "
                  "start_new_session=True); import time; time.sleep(5)")
        started = time.monotonic()
        message, _, ready = self.run_watch(source, timeout=.1, max_age=.4)
        self.assertLess(time.monotonic() - started, 3)
        self.assertIn('failed twice', message)
        self.assertFalse(ready)

    def test_finished_probe_with_detached_grandchild_still_verifies(self):
        source = (f"import subprocess, sys; "
                  "subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(3)'], "
                  f"start_new_session=True); print({REV!r})")
        started = time.monotonic()
        _, _, ready = self.run_watch(source, Holder(.5), timeout=.3, max_age=.4)
        self.assertTrue(ready)
        self.assertLess(time.monotonic() - started, 2.5)

    def test_probe_environment_disables_ssh_multiplexing_and_keeps_options(self):
        with mock.patch.dict(os.environ, {'GIT_SSH_COMMAND': 'ssh -i /key'}):
            env = lease.probe_env()
        self.assertEqual(env['GIT_SSH_COMMAND'], 'ssh -i /key -o ControlMaster=no -o ControlPath=none')
        self.assertEqual(env['GIT_TERMINAL_PROMPT'], '0')
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop('GIT_SSH_COMMAND', None)
            os.environ.pop('GIT_SSH', None)
            self.assertTrue(lease.probe_env()['GIT_SSH_COMMAND'].startswith('ssh -o ControlMaster=no'))


if __name__ == '__main__':
    unittest.main()
