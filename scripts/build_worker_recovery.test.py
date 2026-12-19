"""Disposable recovery rehearsal. No live home, service, network or worker."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import build_worker_recovery as recovery

SECRET = "fixture-only-secret-do-not-print-" * 2
PG = Path("/opt/homebrew/opt/postgresql@17/bin")


class Rehearsal(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(recovery, "mac_home", return_value=self.home))
        self.https = self.enterContext(patch.object(recovery.http.client, "HTTPSConnection"))
        self.node = self.executable("node", "exit 99")
        self.enterContext(patch.object(recovery, "NODE", self.node))
        self.log = self.home / "launchctl.log"
        fake = self.executable("launchctl", f"""
echo "$*" >> '{self.log}'
case "$1" in
  print-disabled) echo '"{recovery.LABEL}" => disabled';;
  print) echo 'Could not find service "{recovery.LABEL}" in domain for user gui: {os.getuid()}' >&2; exit 113;;
  *) exit 99;;
esac""")
        self.enterContext(patch.object(recovery, "LAUNCHCTL", str(fake)))
        self.root = self.home / "Projects/Estio-release"
        self.worker = self.root / recovery.SCRIPT
        self.worker.parent.mkdir(parents=True)
        self.worker.write_text("// synthetic worker, never invoked")
        self.git("init", "-q", "-b", "release/studio-go-live")
        self.git("remote", "add", "origin", "git@github.com:substo/estio.git")
        self.git("add", recovery.SCRIPT)
        self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "test")
        self.rev = self.git("rev-parse", "HEAD").strip()
        self.folder = self.home / (".estio-build-worker-recovery-" + self.rev)
        self.env = self.home / ".worker.env"
        self.env.write_text(f"BUILD_ORIGIN=https://estio.co\nBUILD_CHECKOUT={self.root}\nBUILD_WORKER_SECRET={SECRET}\n"
                            "BUILD_CLI_REVIEW=1\nBUILD_CLI_IMPLEMENTATION=1\n")
        self.env.chmod(0o600)
        self.options = ["--revision", self.rev, "--env-file", str(self.env)]
        self.target = self.home / "Library/LaunchAgents" / (recovery.LABEL + ".plist")
        self.target.parent.mkdir(parents=True)
        self.original = plistlib.dumps({
            "Label": recovery.LABEL, "ProgramArguments": ["node", "/private/tmp/gone/scripts/build-worker.ts"],
            "RunAtLoad": True, "KeepAlive": True, "StartInterval": 42, "WatchPaths": ["/private/tmp/gone"],
            "EnvironmentVariables": {"BUILD_WORKER_SECRET": SECRET}}, fmt=plistlib.FMT_BINARY)
        self.target.write_bytes(self.original)
        self.target.chmod(0o644)

    def executable(self, name, script):
        path = self.home / name
        path.write_text("#!/bin/sh\n" + script + "\n")
        path.chmod(0o700)
        return path

    def git(self, *args):
        return subprocess.check_output(["/usr/bin/git", *args], env=recovery.LOCAL, cwd=self.root, text=True)

    def command(self, *args, status=0, stdin=""):
        output = io.StringIO()
        with patch.object(sys, "argv", ["recovery", *args]), patch.object(sys, "stdin", io.StringIO(stdin)), \
                redirect_stdout(output), redirect_stderr(output):
            code = recovery.main()
        text = output.getvalue()
        self.assertNotIn(SECRET, text)
        self.assertNotIn(str(self.home), text)
        self.assertEqual(code, status, text)
        return text

    def test_prepare_contact_install_and_restore(self):
        self.command(*self.options)
        self.assertFalse(self.folder.exists())
        self.command("prepare", *self.options)
        self.command("prepare", *self.options, status=1)
        self.assertEqual(self.target.read_bytes(), self.original)
        self.assertEqual((self.folder / "original.plist").read_bytes(), self.original)
        self.assertEqual(self.folder.stat().st_mode & 0o777, 0o700)
        for file in self.folder.iterdir():
            self.assertEqual(file.stat().st_mode & 0o777, 0o600)
        self.command("contact", *self.options, status=1)
        self.https.assert_not_called()
        self.assertFalse(self.log.exists())

        client = self.https.return_value
        response = client.getresponse.return_value
        response.status = 200
        response.headers.get_content_type.return_value = "application/json"
        response.read.return_value = b'{"talks":[]}'
        self.command("contact", "--allow-contact", *self.options)
        self.https.assert_called_once_with("estio.co", timeout=10)
        method, route, body, headers = client.request.call_args.args
        self.assertEqual((method, route), ("POST", "/api/build/worker"))
        self.assertEqual(json.loads(body), {"action": "talk-poll", "workerId": "mac-build"})
        self.assertEqual(headers["Authorization"], "Bearer " + SECRET)
        self.assertEqual(client.request.call_count, 1)
        self.assertFalse(self.log.exists())

        self.command("install-disabled", *self.options)
        staged = plistlib.loads(self.target.read_bytes())
        self.assertEqual(staged, {
            "Label": recovery.LABEL, "Disabled": True, "KeepAlive": False, "RunAtLoad": False,
            "WorkingDirectory": str(self.root),
            "ProgramArguments": [str(self.node), f"--env-file={self.env}", "--import", "tsx",
                                 str(self.worker), "--preflight"]})
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(SECRET.encode(), self.target.read_bytes())
        self.assertFalse((self.home / ".estio-build").exists())
        self.env.unlink()
        self.worker.unlink()
        self.command("restore", "--revision", self.rev)
        self.assertEqual(self.target.read_bytes(), self.original)
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o644)
        self.assertEqual([line.split()[0] for line in self.log.read_text().splitlines()],
                         ["print-disabled", "print"] * 4)

    def test_contact_fails_closed_and_never_relays(self):
        client = self.https.return_value
        response = client.getresponse.return_value
        response.headers.get_content_type.return_value = "application/json"
        for status, data, expected in [(302, {}, 1), (403, {}, 1), (200, {"job": SECRET}, 1),
                                       (200, {"talks": [{"unsent": [SECRET]}]}, 0)]:
            response.status = status
            response.read.return_value = json.dumps(data).encode()
            self.command("contact", "--allow-contact", *self.options, status=expected)
        client.request.side_effect = RuntimeError(SECRET)
        self.command("contact", "--allow-contact", *self.options, status=1)
        self.assertEqual([json.loads(call.args[2])["action"] for call in client.request.call_args_list],
                         ["talk-poll"] * 5)
        self.assertFalse(self.log.exists())

    def test_source_and_environment_fences(self):
        self.command("--revision", "0" * 40, "--env-file", str(self.env), status=1)
        self.env.chmod(0o644)
        self.command(*self.options, status=1)
        self.env.chmod(0o600)
        link = self.home / "link"
        link.symlink_to(self.env)
        self.command("--revision", self.rev, "--env-file", str(link), status=1)
        original = self.env.read_text()
        for change in ["NODE_OPTIONS=--import=other\n", "BUILD_CLI_REVIEW=0\n", "BUILD_CHECKOUT=/tmp/gone\n"]:
            self.env.write_text(original + change)
            self.command(*self.options, status=1)
        self.env.write_text(original.replace(str(self.root), "/private/tmp/old"))
        self.command(*self.options, status=1)
        self.env.write_text(original)
        self.git("remote", "set-url", "origin", "https://github.com/other/estio.git")
        self.command(*self.options, status=1)
        self.git("remote", "set-url", "origin", "https://github.com/substo/estio")
        self.git("update-index", "--skip-worktree", recovery.SCRIPT)
        self.command(*self.options, status=1)
        self.git("update-index", "--no-skip-worktree", recovery.SCRIPT)
        self.worker.write_text(SECRET)
        self.command(*self.options, status=1)
        self.worker.unlink()
        self.worker.symlink_to(self.env)
        self.command(*self.options, status=1)
        self.assertFalse(self.log.exists())
        self.https.assert_not_called()

    def test_ambiguous_service_state_or_drift_prevents_replacement(self):
        self.command("prepare", *self.options)
        for result in ["exit 1", "echo enabled", f"""echo '"{recovery.LABEL}" => disabled'"""]:
            self.executable("launchctl", f"echo \"$*\" >> '{self.log}'\n" + result)
            self.command("install-disabled", *self.options, status=1)
            self.assertEqual(self.target.read_bytes(), self.original)
        self.assertEqual(len(self.log.read_text().splitlines()), 4)
        self.log.unlink()
        self.env.write_text(self.env.read_text().replace("REVIEW=1", "REVIEW=0"))
        self.command("install-disabled", *self.options, status=1)
        self.assertFalse(self.log.exists())

    def test_changed_install_and_backup_are_preserved(self):
        self.command("prepare", *self.options)
        self.command("install-disabled", *self.options)
        staged = self.target.read_bytes()
        self.target.write_bytes(staged + b"\n")
        self.command("restore", "--revision", self.rev, status=1)
        self.assertEqual(self.target.read_bytes(), staged + b"\n")
        self.target.write_bytes(staged)
        (self.folder / "original.plist").write_bytes(b"corrupt")
        self.command("restore", "--revision", self.rev, status=1)
        self.assertEqual(self.target.read_bytes(), staged)

    def test_activation_never_inferred_from_ledger(self):
        clean = dict.fromkeys(recovery.COUNTS, 0)
        clean.update(source="build-ledger-v1", at=int(time.time()), controls=1, paused=True, retained=1)
        self.command("readiness", stdin=json.dumps(clean))
        self.assertIn("Activation blocked", self.command("activate", stdin=json.dumps(clean), status=1))
        for key in recovery.COUNTS:
            self.assertIn(key, self.command("activate", stdin=json.dumps({**clean, key: 1}), status=1))
        for change in [{"paused": False}, {"leases": None}, {"expired": False}, {"talks": -1},
                       {"at": clean["at"] - 61}, {"at": clean["at"] + 60}, {"controls": 0}, {"partial": True}]:
            self.command("readiness", stdin=json.dumps({**clean, **change}), status=1)
        for raw in ["", SECRET, '{"jobs":[]}', '{"jobs":1,' + json.dumps(clean)[1:], json.dumps(clean)[:-1]]:
            self.command("activate", stdin=raw, status=1)
        self.assertFalse(self.log.exists())
        self.https.assert_not_called()


@unittest.skipUnless((PG / "postgres").exists(), "requires local PostgreSQL 17 single-user binary")
class Ledger(unittest.TestCase):
    def test_whole_ledger_in_disposable_single_user_backend(self):
        # No daemon, sockets, real DB settings, Prisma or account. Only the four fake tables below.
        query = Path(__file__).with_name("build-worker-readiness.sql").read_text()
        sql = """
CREATE TABLE "BuildJob" (state text, approval jsonb, checkpoint jsonb, "leaseUntil" timestamp, "leaseToken" text);
CREATE TABLE "BuildTalk" (state text, messages jsonb);
CREATE TABLE "BuildNode" (spec jsonb);
CREATE TABLE "BuildControl" (id text, paused boolean, worker jsonb, profiles jsonb);
INSERT INTO "BuildControl" VALUES ('build',true,'{}','[]');
""" + query + """
INSERT INTO "BuildJob" VALUES ('approved','{}',NULL,NULL,NULL),
 ('working','{}',NULL,'yesterday','private'), ('blocked-lease-expired',NULL,NULL,NULL,NULL),
 ('done','{}','{"workflow":{"state":"queued"}}',NULL,NULL),
 ('done',NULL,'{"workflow":{"state":"running"}}',NULL,NULL),
 ('done',NULL,'{"workflow":{"state":"blocked","stopped":true}}',NULL,NULL),
 ('revoked',NULL,'{"merge":{"state":"merging"}}',NULL,NULL),
 ('done',NULL,'{"workflow":{"state":"done","stopped":true}}',NULL,NULL);
INSERT INTO "BuildJob" SELECT 'done',NULL,NULL,NULL,NULL FROM generate_series(1,201);
INSERT INTO "BuildTalk" VALUES ('queued','[{"role":"owner","sent":false,"text":"private"}]'),
 ('idle','[]'), ('thinking','[]'), ('execution','[]'), ('waiting','[]'), ('unknown','[]');
INSERT INTO "BuildTalk" SELECT 'archived','[]' FROM generate_series(1,51);
INSERT INTO "BuildNode" VALUES ('{"watch":{"status":"watching"}}');
UPDATE "BuildControl" SET worker = '{"daily":{"enabled":true},"autoApprove":{"mode":"on"}}';
""" + query
        with tempfile.TemporaryDirectory() as home:
            data = home + "/fake"
            env = {"HOME": home, "PATH": "/usr/bin:/bin", "LC_ALL": "C"}
            subprocess.run([PG / "initdb", "-D", data, "--no-sync", "--no-locale", "--encoding=UTF8"],
                           capture_output=True, env=env, check=True)
            result = subprocess.run([PG / "postgres", "--single", "-D", data, "-j", "postgres"],
                                    input=sql.replace(";\n", ";\n\n"), text=True, capture_output=True, env=env, check=True)
        self.assertNotIn("ERROR", result.stderr)
        self.assertNotIn("private", result.stdout)
        clear, pending = re.findall(r'json_build_object = "(\{.*\})"', result.stdout)
        recovery.readiness(io.StringIO(clear), False)
        counts = json.loads(pending)
        self.assertEqual([counts[k] for k in (*recovery.COUNTS, "retained")], [3, 2, 2, 2, 4, 6, 1, 1, 1, 1])
        with self.assertRaises(recovery.Blocked):
            recovery.readiness(io.StringIO(pending), True)


if __name__ == "__main__":
    unittest.main()
