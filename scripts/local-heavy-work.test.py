import importlib.util
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock


GATE = Path(__file__).with_name("local-heavy-work.py").resolve()
SPEC = importlib.util.spec_from_file_location("gate", GATE)
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)

# Exercise real exec and flock with a private fixture lock. Limit ps to the test process tree.
RUNNER = r"""
import importlib.util, json, os, pathlib, subprocess, sys
spec = importlib.util.spec_from_file_location('gate', sys.argv[1])
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)
gate.lock_directory = lambda: pathlib.Path(os.environ['TEST_GATE_DIR'])
fixture = pathlib.Path(os.environ['TEST_GATE_PROCESSES'])
legacy = {}
def capture(command):
    global legacy
    try:
        legacy = json.loads(fixture.read_text())
    except FileNotFoundError:
        legacy = {}
    result = []
    pid = os.getpid()
    while pid > 1:
        row = subprocess.check_output(['/bin/ps', '-ww', '-p', str(pid), '-o', command[-1]])
        result.append(row.strip())
        if pid == int(os.environ['TEST_GATE_ROOT_PID']):
            break
        pid = int(row.split(maxsplit=3)[2])
    result.extend(item[0].encode() for item in legacy.values())
    return subprocess.CompletedProcess(command, 0, stdout=b'\n'.join(result))
gate.capture = capture
gate.process_directories = lambda pids: {pid: pathlib.Path(legacy[str(pid)][1]) for pid in pids if str(pid) in legacy}
sys.exit(gate.main(sys.argv[2:]))
"""


class LocalGateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.lock = self.root / "lock"
        self.legacy = self.root / "legacy.json"
        self.env = {**os.environ, "TEST_GATE_DIR": str(self.lock), "TEST_GATE_PROCESSES": str(self.legacy),
                    "TEST_GATE_ROOT_PID": str(os.getpid()), "PYTHONDONTWRITEBYTECODE": "1"}
        self.runner = self.root / "runner.py"
        self.runner.write_text(RUNNER)
        self.cli = [sys.executable, str(self.runner), str(GATE)]
        self.first = self.checkout("first")
        self.second = self.checkout("second worktree")

    def checkout(self, name, package="estio-app"):
        path = self.root / name
        path.mkdir()
        (path / "package.json").write_text(json.dumps({"name": package}))
        (path / "deploy-local-build.sh").touch()
        return path.resolve()

    def start(self, cwd, *args):
        child = subprocess.Popen([*self.cli, *args], cwd=cwd, env=self.env, stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT, text=True, start_new_session=True)
        self.addCleanup(self.reap, child)
        return child

    @staticmethod
    def reap(child):
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.communicate(timeout=10)

    def completed(self, child, code=0):
        output, _ = child.communicate(timeout=10)
        self.assertEqual(child.returncode, code, output)
        return output

    def await_file(self, file):
        end = time.monotonic() + 8
        while time.monotonic() < end and not file.exists():
            time.sleep(0.02)
        self.assertTrue(file.exists(), file.name)

    def wait_message(self, child):
        self.assertTrue(select.select([child.stdout], [], [], 5)[0], "No gate wait message")
        return child.stdout.readline()

    def test_idle_status_does_not_create_gate_files(self):
        self.assertIn("No active Estio", self.completed(self.start(self.first, "status")))
        self.assertFalse(self.lock.exists())

    def test_contenders_across_worktrees_status_and_error_release(self):
        holder = self.start(self.first, "run", "build", "/bin/bash", "-c",
                            'touch running; while [ ! -f release ]; do sleep 0.05; done; exit 23')
        self.await_file(self.first / "running")
        contender = self.start(self.second, "run", "typecheck", "/usr/bin/touch", "started")
        self.assertIn("waiting for the local gate", self.wait_message(contender))
        self.assertFalse((self.second / "started").exists())
        status = self.completed(self.start(self.second, "status"))
        self.assertRegex(status, rf"build PID {holder.pid} elapsed \d+s")
        self.assertIn(str(self.first), status)
        self.assertNotIn(str(self.second), status)
        inode = (self.lock / "gate.lock").stat().st_ino
        (self.first / "release").touch()
        self.completed(holder, 23)
        self.completed(contender)
        self.assertTrue((self.second / "started").exists())
        self.assertEqual((self.lock / "gate.lock").stat().st_ino, inode)
        self.assertIn("No active Estio", self.completed(self.start(self.first, "status")))

    def test_child_keeps_gate_after_parent_cancellation(self):
        code = ('(touch child; while [ ! -f release ]; do sleep 0.05; done) & '
                'wait "$!"')
        holder = self.start(self.first, "run", "deploy", "/bin/bash", "-c", code)
        self.await_file(self.first / "child")
        holder.terminate()
        self.assertEqual(holder.wait(timeout=5), -signal.SIGTERM)
        contender = self.start(self.second, "run", "build", "/usr/bin/touch", "started")
        self.assertIn("waiting for the local gate", self.wait_message(contender))
        self.assertFalse((self.second / "started").exists())
        self.assertIn("recorded owner exited", self.completed(self.start(self.second, "status")))
        (self.first / "release").touch()
        self.completed(holder, -signal.SIGTERM)
        self.completed(contender)
        self.assertTrue((self.second / "started").exists())

    def test_unmanaged_jobs_block_without_reporting_wrappers_or_secrets(self):
        unrelated = self.checkout("unrelated", "another-app")
        uid = os.getuid()
        rows = [
            (1000001, 1, "node", "npm run build", self.first),
            (1000002, 1, "bash", "bash ./deploy-local-build.sh raw-secret", self.first),
            (1000003, 1000002, "node", "node node_modules/.bin/next build", self.first),
            (1000004, 1, "node", "node /dependencies/.bin/tsc --noEmit raw-secret", self.second),
            (1000005, 1, "node", "node /dependencies/.bin/next build", unrelated),
            (1000006, 1, "node", "node tool.js /dependencies/.bin/next build", self.first),
            (1000007, 1, "node", "node /dependencies/.bin/tsc --noEmit src/fixture.ts", self.first),
            (1000008, 1, "node", "node /dependencies/.bin/next build", self.second),
            (1000009, 1, "bash", "bash -c ./deploy-local-build.sh", self.first),
        ]
        self.legacy.write_text(json.dumps({pid: [f"{uid} {pid} {parent} 01:23 {exe} {args}", str(cwd)]
                                           for pid, parent, exe, args, cwd in rows}))
        status = self.completed(self.start(self.first, "status"))
        self.assertIn("deploy PID 1000002 elapsed 01:23", status)
        self.assertIn("typecheck PID 1000004 elapsed 01:23", status)
        self.assertIn("build PID 1000008 elapsed 01:23", status)
        self.assertEqual(status.count("(unmanaged)"), 3)
        self.assertNotIn("raw-secret", status)
        contender = self.start(self.second, "run", "build", "/usr/bin/touch", "started")
        self.assertIn("deploy PID 1000002", self.wait_message(contender))
        self.assertFalse((self.second / "started").exists())
        self.legacy.unlink()
        self.completed(contender)

    def test_deploy_pid_and_authorized_nested_build_with_fd_closed(self):
        shell = ('"$@" verify-deploy || exit; printf "%s" "$$" > owner; '
                 'while [ ! -f permit ]; do sleep 0.05; done; '
                 '"$@" run build /usr/bin/touch completed 198>&-')
        holder = self.start(self.first, "run", "deploy", "/bin/bash", "-c", shell, "fixture", *self.cli)
        self.await_file(self.first / "owner")
        contender = self.start(self.first, "run", "build", "/usr/bin/touch", "unrelated")
        self.assertIn("waiting for the local gate", self.wait_message(contender))
        self.assertFalse((self.first / "unrelated").exists())
        (self.first / "permit").touch()
        self.completed(holder)
        self.completed(contender)
        self.assertEqual((self.first / "owner").read_text(), str(holder.pid))
        self.assertTrue((self.first / "completed").exists())
        self.assertIn("did not inherit ownership", self.completed(self.start(self.first, "verify-deploy"), 1))

    def test_command_not_found_preserves_exit_code_and_releases_gate(self):
        self.completed(self.start(self.first, "run", "build", str(self.root / "missing")), 127)
        self.completed(self.start(self.second, "run", "typecheck", "/usr/bin/true"))

    def test_mac_cwd_fields_with_spaces(self):
        name = os.fsencode(self.second)
        fixture = subprocess.CompletedProcess([], 1, stdout=b"p10\0\nn" + name + b"\0\np11\0\n")
        with mock.patch.object(gate.sys, "platform", "darwin"), mock.patch.object(gate, "capture", return_value=fixture):
            self.assertEqual(gate.process_directories([10, 11]), {10: self.second})

    def test_rejects_symlink_gate_without_touching_target(self):
        self.lock.mkdir(mode=0o700)
        target = self.root / "sentinel"
        target.write_text("untouched")
        (self.lock / "gate.lock").symlink_to(target)
        self.completed(self.start(self.first, "run", "build", "/usr/bin/touch", "started"), 1)
        self.assertEqual(target.read_text(), "untouched")
        self.assertFalse((self.first / "started").exists())


if __name__ == "__main__":
    unittest.main()
