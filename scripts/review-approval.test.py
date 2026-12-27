"""Private approval tests. All keys and journals are disposable."""
from concurrent.futures import ThreadPoolExecutor
import base64
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch


HERE = Path(__file__).resolve().parent
approval = runpy.run_path(str(HERE / "review-approval.py"))
opening = runpy.run_path(str(HERE / "review-opening.py"))
Approval = approval["Approval"]
RELEASE = dict(at="2026-12-23T12:00:00+00:00", slot="blue", buildId="build",
               revision="a"*40, fingerprint="b"*64)
SCOPE = opening["request"](RELEASE, "c"*64)


def keygen(*args, data=None):
    return subprocess.check_output(["/usr/bin/ssh-keygen", "-q", *args], input=data, timeout=5,
                                   stderr=subprocess.DEVNULL, env={})


class Decision(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.directory = Path(scratch.name)
        self.key = self.directory / "fixture"
        self.pin = self.directory / "allowed-signers"
        self.make_key(self.key)
        self.start = "initial"
        self.wall = 1700000000
        self.ticks = 100
        clock = types.SimpleNamespace(time=lambda: self.wall, monotonic=lambda: self.ticks)
        change = patch.dict(Approval.consume.__globals__, time=clock)
        change.start()
        self.addCleanup(change.stop)

    def lease(self, token):
        self.assertEqual(token, "hidden-lease")
        return {"pid": 42, "start": self.start, "expectedRevision": RELEASE["revision"]}

    def make_key(self, path):
        keygen("-t", "ed25519", "-N", "", "-f", str(path))
        fields = Path(str(path) + ".pub").read_text().split()
        self.pin.write_text("estio-review-operator " + " ".join(fields[:2]) + "\n")
        self.pin.chmod(0o600)

    def sign(self, data, namespace=approval["NAMESPACE"]):
        return keygen("-Y", "sign", "-n", namespace, "-f", str(self.key), data=data)

    def decision(self, answer=None):
        return Approval(self.directory, self, "hidden-lease", RELEASE["revision"], answer or self.sign)

    def receipts(self):
        return list(self.directory.glob("*.json"))

    def test_control_lost_after_consent_prevents_next_write(self):
        connected = True
        decision = Approval(self.directory, self, "hidden-lease", RELEASE["revision"],
                            self.sign, connected=lambda: connected)
        self.assertTrue(decision.consume(SCOPE))
        decision.before_write()
        connected = False
        with self.assertRaises(RuntimeError):
            decision.before_write()
        self.assertEqual(len(self.receipts()), 1)

    def test_receipt_is_private_and_contains_no_lease_or_private_key(self):
        received = []
        def answer(data):
            received.append(data)
            return self.sign(data)
        decision = self.decision(answer)
        self.assertTrue(decision.consume(SCOPE))
        decision.before_write()
        path, = self.receipts()
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        raw = path.read_bytes()
        self.assertNotIn(b"hidden-lease", raw)
        self.assertNotIn(b"PRIVATE KEY", raw)
        saved = json.loads(raw)
        self.assertEqual(approval["canonical"](saved["decision"]), received[0])
        self.assertEqual(saved["decision"]["request"], json.loads(SCOPE))
        self.assertEqual(saved["decision"]["expires"] - self.wall, 120)
        approval["verify"](self.directory, self.pin.read_bytes(), received[0],
                           base64.b64decode(saved["signature"]))
        with self.assertRaises(RuntimeError):
            decision.consume(SCOPE)

    def test_other_release_and_other_namespace_do_not_authorize(self):
        for answer in (lambda data: self.sign(data.replace(b"blue", b"green")),
                       lambda data: self.sign(data, "other-purpose")):
            with self.assertRaises(RuntimeError):
                self.decision(answer).consume(SCOPE)
        self.assertFalse(self.receipts())

    def test_different_signer_does_not_authorize(self):
        self.make_key(self.directory / "new")
        with self.assertRaises(RuntimeError):
            self.decision().consume(SCOPE)
        self.assertFalse(self.receipts())

    def test_pin_rotation_before_mutation_stops_opening(self):
        decision = self.decision()
        decision.consume(SCOPE)
        self.make_key(self.directory / "replacement")
        with self.assertRaises(RuntimeError):
            decision.before_write()

    def test_replaced_lease_owner_even_with_same_token(self):
        def answer(data):
            self.start = "replacement"
            return self.sign(data)
        with self.assertRaises(RuntimeError):
            self.decision(answer).consume(SCOPE)
        self.assertFalse(self.receipts())

    def test_timeout_and_clock_rollback(self):
        for field, drift in (("ticks", 120), ("wall", 120), ("wall", -1)):
            def late(data):
                setattr(self, field, getattr(self, field) + drift)
                return self.sign(data)
            with self.assertRaises(RuntimeError):
                self.decision(late).consume(SCOPE)
        self.assertFalse(self.receipts())

    def test_expired_after_record_stays_spent(self):
        decision = self.decision()
        decision.consume(SCOPE)
        self.ticks += 120
        with self.assertRaises(RuntimeError):
            decision.before_write()
        self.assertEqual(len(self.receipts()), 1)

    def test_missing_approval_and_malformed_reply(self):
        with self.assertRaises(RuntimeError):
            self.decision().before_write()
        for value in (b"", b"decline", b"x"*2049):
            with self.assertRaises(RuntimeError):
                self.decision(lambda _: value).consume(SCOPE)
        self.assertFalse(self.receipts())

    def test_fail_closed_on_uncertain_fsync(self):
        with patch.object(os, "fsync", side_effect=OSError):
            with self.assertRaises(OSError):
                self.decision().consume(SCOPE)
        self.assertEqual(len(self.receipts()), 1)

    def test_directory_and_pin_must_be_private(self):
        self.directory.chmod(0o755)
        with self.assertRaises(RuntimeError):
            self.decision()
        self.directory.chmod(0o700)
        self.pin.chmod(0o640)
        with self.assertRaises(RuntimeError):
            self.decision()
        destination = self.directory / "other"
        self.pin.rename(destination)
        destination.chmod(0o600)
        self.pin.symlink_to(destination)
        with self.assertRaises(RuntimeError):
            self.decision()

    def test_one_winner_across_processes_even_for_identical_challenge(self):
        # Fix both the nonce and the clock. A new process then has the same
        # exact signed bytes. Only the durable exclusive claim can stop it.
        nonce = "e"*64
        packet = []
        def capture(data):
            packet.append(data)
            raise RuntimeError
        with patch.object(approval["secrets"], "token_hex", return_value=nonce):
            with self.assertRaises(RuntimeError):
                self.decision(capture).consume(SCOPE)
        signature = self.sign(packet[0])
        code = """
import runpy,sys,types
from pathlib import Path
item = runpy.run_path(sys.argv[1])["Approval"]
item.consume.__globals__.update(time=types.SimpleNamespace(time=lambda:1700000000,
    monotonic=lambda:100), secrets=types.SimpleNamespace(token_hex=lambda n:'e'*64))
guard=types.SimpleNamespace(lease=lambda token:dict(expectedRevision='a'*40,pid=42,start='initial'))
decision=item(Path(sys.argv[2]),guard,'hidden-lease','a'*40,lambda _:sys.stdin.buffer.read())
try:
    decision.consume(sys.argv[3])
except FileExistsError:
    sys.exit(3)
"""
        def attempt(_):
            return subprocess.run([sys.executable, "-IBS", "-c", code, str(HERE / "review-approval.py"),
                                   str(self.directory), SCOPE], input=signature, timeout=10).returncode
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(attempt, range(2))), [0, 3])
        self.assertEqual(attempt(3), 3)
        self.assertEqual(len(self.receipts()), 1)

    def test_pipe_rejects_extra_frames_and_short_reads(self):
        for data in (b"partial", b"a\nb\n", b"a"*25):
            reader, writer = os.pipe()
            try:
                os.write(writer, data)
                os.close(writer)
                with self.assertRaises(RuntimeError):
                    approval["read_line"](reader, 20, 1)
            finally:
                os.close(reader)


if __name__ == "__main__":
    unittest.main()
