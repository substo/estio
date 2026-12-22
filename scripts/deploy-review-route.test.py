"""Private release observation. Run with python3 -B scripts/deploy-review-route.test.py."""
import contextlib
import json
import os
from pathlib import Path
import runpy
import socket
import tempfile
import threading
import time
import unittest

here = Path(__file__).parent
Guard = runpy.run_path(str(here / "deploy-server-guard.py"))["Guard"]
operator = runpy.run_path(str(here / "deploy-review-admission.py"))
observe = operator["route_snapshot"]
OLD, CURRENT, FP = "a" * 40, "b" * 40, "c" * 64


class Route(unittest.TestCase):
    @contextlib.contextmanager
    def hold(self, token, revision):
        ready = threading.Event()
        reader, writer = os.pipe()
        holder = threading.Thread(target=self.guard.hold, args=(token, revision, reader, ready.set))
        holder.start()
        try:
            self.assertTrue(ready.wait(3))
            yield
        finally:
            os.close(writer)
            holder.join(3)
            os.close(reader)
            self.assertFalse(holder.is_alive())

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.state = self.root / ".deploy-state"
        self.live = self.root / "estio-app"
        self.caddy = self.root / "Caddyfile"
        self.guard = Guard(self.state, self.live, self.caddy, process_identity=str)

        def switch(slot, port):
            folder = self.root / ("estio-app-" + slot)
            self.live.unlink(missing_ok=True)
            self.live.symlink_to(folder)
            self.caddy.write_text(f"reverse_proxy localhost:{port}\n")
            self.build = folder / ".next"
            self.build.mkdir(parents=True)
            (self.build / "BUILD_ID").write_text(slot)
            (self.build / "estio-source.sha256").write_text(FP+"\n")

        switch("blue", 3001)
        self.guard.bootstrap(OLD, "blue", "blue")
        with self.hold("release-example", OLD):
            switch("green", 3002)
            result = self.guard.publish("release-example", CURRENT, "green", FP, "green")
            (self.build / "estio-published").write_text(CURRENT+"\n")
        self.serving = {k: v for k, v in result.items() if k not in ("token", "previous")}
        self.gate = {"open": True, "generation": "d"*32, "serving": self.serving}

    def query(self, login, statement):
        self.assertEqual(login, "estio_review_app")
        self.assertEqual(statement, "SELECT review_admission.sample(false)")
        return json.dumps(self.gate)

    def read(self, query=None):
        def lease():
            self.guard.check("independent-review", CURRENT)
        return observe(self.root, CURRENT, lease, query or self.query)

    def test_release_and_opening_match_without_disclosing_lease_or_history(self):
        before = (self.state / "current-release.json").read_bytes()
        with self.hold("independent-review", CURRENT):
            observation = self.read()
            self.assertEqual(json.loads(observation), {"generation": "d"*32, "routed": self.serving})
            self.assertNotIn("release-example", observation)
            self.assertNotIn("independent-review", observation)
            self.assertNotIn(OLD, observation)
        self.assertEqual(before, (self.state / "current-release.json").read_bytes())
        with self.assertRaises((FileNotFoundError, RuntimeError)):
            self.read()

    def test_prebuilt_and_inline_fingerprint_bytes(self):
        source = self.build / "estio-source.sha256"
        with self.hold("independent-review", CURRENT):
            for value in (FP, FP + "\n"):
                source.write_bytes(value.encode())
                self.assertEqual(json.loads(self.read())["routed"], self.serving)
            for value in (OLD, FP[:-1], FP + "\r", FP + " ", FP + "\n\n", "\n" + FP):
                source.write_bytes(value.encode())
                with self.assertRaises(RuntimeError):
                    self.read()

    def test_watch_requires_a_private_pair_and_fixed_challenges(self):
        def unexpected(*args):
            self.fail("An invalid peer must not query admission")
        for invalid in [b"\n", b"a"*31+b"\n", b"b"*33, b"z"*32+b"\n"]:
            client, peer = socket.socketpair()
            with client:
                client.sendall(invalid)
                with self.assertRaises(RuntimeError):
                    operator["watch_route"](peer.detach(), self.root, CURRENT, unexpected, unexpected)
                self.assertEqual(client.recv(1), b"")
        with socket.socket(socket.AF_INET) as tcp:
            with self.assertRaises(RuntimeError):
                operator["watch_route"](tcp.detach(), self.root, CURRENT, unexpected, unexpected)

    def test_supervisor_rechecks_lease_and_generation_and_does_not_replace_a_route(self):
        for failure in ("generation", "lease", "drain", "gate", "renew"):
            with self.hold("independent-review", CURRENT):
                def lease():
                    self.guard.check("independent-review", CURRENT)
                client, peer = socket.socketpair()
                errors = []
                def watch():
                    try:
                        operator["watch_route"](peer.detach(), self.root, CURRENT, lease, self.query)
                    except Exception as error:
                        errors.append(error)
                worker = threading.Thread(target=watch)
                with client:
                    client.settimeout(4)
                    worker.start()
                    request = b"a"*32
                    client.sendall(request[:4])
                    client.sendall(request[4:]+b"\n")
                    expected = request+b" "+self.read().encode("ascii")+b"\n"
                    reply = b""
                    while len(reply) < len(expected):
                        part = client.recv(1024)
                        self.assertTrue(part)
                        reply += part
                    self.assertEqual(reply,expected)
                    if failure == "renew":
                        time.sleep(1.05)
                        client.sendall(b"b"*32+b"\n")
                        self.assertEqual(client.recv(len(expected), socket.MSG_WAITALL), b"b"*32+expected[32:])
                    else:
                        time.sleep(1.05)
                        if failure == "generation":
                            self.gate["generation"] = "e"*32
                        elif failure == "lease":
                            (self.state / "lease.json").unlink()
                        elif failure == "drain":
                            (self.build / "estio-draining").touch()
                        else:
                            self.gate["open"] = False
                        client.sendall(b"b"*32+b"\n")
                        self.assertEqual(client.recv(1024),b"")
                worker.join(4)
                self.assertFalse(worker.is_alive())
                self.assertEqual(len(errors), int(failure != "renew"))
                self.gate.update(generation="d"*32, open=True)
                (self.build / "estio-draining").unlink(missing_ok=True)

    def test_control_pipe_only(self):
        def lease():
            self.guard.check("independent-review", CURRENT)
        with self.hold("independent-review", CURRENT):
            with tempfile.TemporaryFile() as output:
                with self.assertRaises(RuntimeError):
                    operator["send_route"](output.fileno(), self.root, CURRENT, lease, self.query)
                self.assertEqual(output.tell(), 0)
            reader, writer = os.pipe()
            with os.fdopen(reader) as pipe:
                operator["send_route"](writer, self.root, CURRENT, lease, self.query)
                self.assertEqual(pipe.read(), self.read()+"\n")

    def test_missing_ambiguous_stale_or_closed_gate(self):
        with self.hold("independent-review", CURRENT):
            for bad in ["null", "", '{"open":true,"open":true}', json.dumps({**self.gate, "open": False}),
                        json.dumps({**self.gate, "generation":"bad"}),
                        json.dumps({**self.gate, "serving":{**self.serving, "revision":OLD}}),
                        json.dumps(self.gate).replace('"open": true', '"open": false, "open": true')]:
                with self.assertRaises((RuntimeError, ValueError)):
                    self.read(lambda *args: bad)

    def test_release_change_during_query(self):
        with self.hold("independent-review", CURRENT):
            for path, value in [(self.caddy, "reverse_proxy localhost:3001"), (self.build / "BUILD_ID", "blue"),
                                (self.build / "estio-source.sha256", OLD+"\n"),
                                (self.build / "estio-published", OLD+"\n")]:
                original = path.read_bytes()

                def changed(*args):
                    path.write_text(value)
                    return self.query(*args)

                with self.assertRaises(RuntimeError):
                    self.read(changed)
                path.write_bytes(original)
            (self.build / "estio-draining").symlink_to("missing")
            with self.assertRaises(RuntimeError):
                self.read()

    def test_lease_ends_inside_gate_read(self):
        with self.hold("independent-review", CURRENT):
            def lose(*args):
                (self.state / "lease.json").unlink()
                return self.query(*args)
            with self.assertRaises(FileNotFoundError):
                self.read(lose)

    def test_replaced_manifest_and_linked_marker_do_not_authorize(self):
        with self.hold("independent-review", CURRENT):
            manifest = self.state / "current-release.json"

            def replace(*args):
                other = self.root / "replacement"
                other.write_bytes(manifest.read_bytes())
                other.replace(manifest)
                return self.query(*args)

            with self.assertRaises(RuntimeError):
                self.read(replace)
            marker = self.build / "estio-published"
            copy = self.root / "copy"
            marker.rename(copy)
            marker.symlink_to(copy)
            with self.assertRaises(OSError):
                self.read()


if __name__ == "__main__":
    unittest.main()
