"""Offline tests. Never call T3, the installed relay or a real consent dialog."""
import hashlib
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch


setup = runpy.run_path(str(Path(__file__).with_name("dearbuild-relay-setup.py")))["setup"]
ui = setup.__globals__


class SetupTests(unittest.TestCase):
    def setUp(self):
        private = tempfile.TemporaryDirectory()
        self.addCleanup(private.cleanup)
        self.directory = Path(private.name).resolve()
        self.revision = "abc123456"
        self.helper = self.directory / f"Enable-DearBuild-{self.revision}.command"
        self.marker = self.directory / "fixture-started"
        self.install('print("Full access is online for new tasks. Fixture only.")')

    def install(self, body):
        self.helper.write_text('from pathlib import Path\nPath("fixture-started").touch()\n' + body)
        self.helper.chmod(0o700)
        self.digest = hashlib.sha256(self.helper.read_bytes()).hexdigest()

    def run_setup(self, answer):
        def respond(message, *, start):
            self.assertTrue(start)
            self.assertEqual(message, ui["READY"])
            self.assertFalse(self.marker.exists())
            return answer() if callable(answer) else answer
        with patch.dict(ui, dialog=respond):
            return setup(self.directory, self.revision, self.digest)

    def test_explicit_open(self):
        self.assertEqual(self.run_setup(True), ui["SUCCESS"])
        self.assertTrue(self.marker.exists())

    def test_later_does_nothing(self):
        self.assertEqual(self.run_setup(False), "cancelled")
        self.assertFalse(self.marker.exists())

    def test_t3_timeout(self):
        self.install('print("T3 Code consent timed out.")\n'
                     'raise SystemExit("No grant confirmed. The current relay stays online.")')
        self.assertEqual(self.run_setup(True), ui["EXPIRED"])

    def test_denial_and_private_output(self):
        self.install('print("private fixture")\n'
                     'raise SystemExit("No grant confirmed. The current relay stays online.")')
        self.assertEqual(self.run_setup(True), ui["DECLINED"])

    def test_unknown_diagnostic_stays_private(self):
        self.install('raise SystemExit("unknown private diagnostic")')
        self.assertEqual(self.run_setup(True), ui["STOPPED"])

    def test_unknown_success_is_inconclusive(self):
        self.install('print("The live build matches. The queue is idle.")')
        self.assertEqual(self.run_setup(True), ui["STOPPED"])

    def test_concurrent_setup(self):
        def second_attempt():
            with self.assertRaises(BlockingIOError):
                setup(self.directory, self.revision, self.digest)
            return False
        self.assertEqual(self.run_setup(second_attempt), "cancelled")
        self.assertFalse(self.marker.exists())

    def test_replaced_while_waiting(self):
        def replace():
            self.helper.rename(self.directory / "previous")
            self.install('print("new installer")')
            return True
        with self.assertRaises(ValueError):
            self.run_setup(replace)
        self.assertFalse(self.marker.exists())

    def test_private_files_and_digest(self):
        self.helper.chmod(0o755)
        with self.assertRaises(ValueError):
            self.run_setup(True)
        self.helper.chmod(0o700)
        self.digest = "0" * 64
        with self.assertRaises(ValueError):
            self.run_setup(True)
        target = self.directory / "other"
        self.helper.rename(target)
        self.helper.symlink_to(target)
        with self.assertRaises(OSError):
            self.run_setup(True)
        self.assertFalse(self.marker.exists())

    def test_only_explicit_open_without_error_starts_setup(self):
        for answer, status in [("Later", 0), ("closed", 0), ("Open T3", 1), ("Open T3", 0)]:
            with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess(
                    [], status, stdout=answer+"\n")) as run:
                self.assertEqual(ui["dialog"](ui["READY"], start=True), answer == "Open T3" and not status)
                self.assertIn('default button "Later"', run.call_args.args[0][2])


if __name__ == "__main__":
    unittest.main()
