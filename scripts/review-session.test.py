"""Offline checks for the private Review operator. Use an ordinary local account."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import socket
import subprocess
import sys
import time
import unittest
import unittest.mock

here = Path(__file__).resolve().parent
load = lambda name: runpy.run_path(str(here / name))
session = load("review-session.py")
operator = load("deploy-review-admission.py")
route_fixture = load("deploy-review-route.test.py")
private_lease = load("review-operator.py")["independent_lease"]


class Supervision(unittest.TestCase):
    def test_operator_retains_exclusive_lease_through_drain(self):
        guard = self.fixture.guard
        guard.ttl = 0.9
        with private_lease(guard, self.revision) as token:
            owner = guard.lease(token)
            self.assertNotEqual(token, guard.manifest()["token"])
            with guard.drain_lock():
                time.sleep(1.2)
                self.assertGreater(guard.lease(token)["heartbeatAt"], owner["heartbeatAt"])
                with self.assertRaises(RuntimeError), guard.lock():
                    self.fail("A deployment acquired the operator lock")
        self.assertFalse((guard.state / "lease.json").exists())
        with guard.lock(), guard.drain_lock():
            self.assertEqual(guard.verify_release(self.revision)["revision"], self.revision)

    def test_operator_refuses_stale_release_or_existing_deployment(self):
        guard = self.fixture.guard
        with self.assertRaises(RuntimeError), private_lease(guard, route_fixture["OLD"]):
            self.fail("Stale revision admitted")
        with self.fixture.hold("other-deployment", self.revision):
            with self.assertRaises(RuntimeError), private_lease(guard, self.revision):
                self.fail("Deployment displaced")
            guard.check("other-deployment", self.revision)

    def test_operator_releases_after_failure_and_checks_revision_at_exit(self):
        guard = self.fixture.guard
        with self.assertRaises(ValueError), private_lease(guard, self.revision):
            raise ValueError("Simulated interruption")
        with self.assertRaises(RuntimeError), private_lease(guard, self.revision):
            (self.fixture.build / "BUILD_ID").write_text("replacement")
        self.assertFalse((guard.state / "lease.json").exists())

    def setUp(self):
        fixture = route_fixture["Route"]()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.fixture = fixture
        self.root = fixture.root
        self.revision = fixture.serving["revision"]
        self.files = [self.root / name for name in ("cert", "key", "signer")]
        for path in self.files:
            path.write_bytes(path.name.encode())
            path.chmod(0o600)
        self.listener = self.root / "probe.py"
        self.listener.write_text("""
import fcntl, json, os, resource, socket, sys
assert resource.getrlimit(resource.RLIMIT_CORE) == (0,0)
assert sys.argv[1:] == ['3002']
assert not any(key in os.environ for key in ('NODE_OPTIONS','DEARBUILD_TEST_OPERATOR','HOME','PGSERVICEFILE'))
assert all('independent-review' not in arg for arg in sys.argv)
for fd in range(8,128):
    try: os.fstat(fd)
    except OSError: continue
    raise AssertionError('unexpected descriptor')
with socket.socket(fileno=3) as control, socket.socket(fileno=4) as server:
    assert not control.getpeername() and not control.getsockname()
    assert server.getsockname()[0]=='127.0.0.1'
    with socket.socket() as test:
        test.settimeout(1)
        assert test.connect_ex(server.getsockname()) != 0
    for fd, value in enumerate((b'cert',b'key',b'signer'),5):
        assert fcntl.fcntl(fd,fcntl.F_GETFL) & os.O_ACCMODE == os.O_RDONLY
        assert os.read(fd,256)==value
    control.settimeout(4)
    control.sendall(b'a'*32+b'\\n')
    response=control.makefile('rb').readline()
    assert response[:33]==b'a'*32+b' ' and b'independent-review' not in response
    route=json.loads(response[33:])
    assert route['routed']['slot']=='green' and route['generation']=='d'*32
""")
        self.digest = hashlib.sha256(self.listener.read_bytes()).hexdigest()

    def launch(self, *, slot="3002", query=None, digest=None, stop=None):
        listener = session["bind_local"](0)
        self.addCleanup(listener.close)
        token = "independent-review"
        with self.fixture.hold(token, self.revision):
            session["supervise"](operator, self.root, self.revision, slot,
                lambda: self.fixture.guard.check(token, self.revision), query or self.fixture.query,
                listener, self.files, Path(sys.executable), self.listener, digest or self.digest,
                os.getuid(), os.getgid(), on_start=stop)

    def test_isolated_credentials_and_guarded_observation(self):
        fd = os.open(self.root / "private", os.O_CREAT | os.O_WRONLY, 0o600)
        self.addCleanup(os.close, fd)
        os.set_inheritable(fd, True)
        with unittest.mock.patch.dict(os.environ, {"DEARBUILD_TEST_OPERATOR":"private","NODE_OPTIONS":"unexpected"}):
            self.launch()

    def test_wrong_slot_unapproved_bundle_and_closed_admission_start_no_child(self):
        with unittest.mock.patch.object(subprocess, "Popen", side_effect=AssertionError("unexpected child")):
            for opts in (dict(slot="3001"),dict(digest="0"*64),dict(query=lambda *_: "")):
                with self.assertRaises((ValueError,RuntimeError)):
                    self.launch(**opts)

    def test_credentials_cannot_be_substituted(self):
        key = self.files[1]
        key.rename(self.root/"saved")
        for kind in ("link","hardlink","pipe","empty","large","readable"):
            if kind=="link": key.symlink_to(self.root/"saved")
            elif kind=="hardlink": os.link(self.root/"saved",key)
            elif kind=="pipe": os.mkfifo(key,0o600)
            else:
                key.write_bytes(b"" if kind=="empty" else b"x"*65537 if kind=="large" else b"key")
                key.chmod(0o644 if kind=="readable" else 0o600)
            with self.subTest(kind=kind), unittest.mock.patch.object(subprocess, "Popen", side_effect=AssertionError()), self.assertRaises((OSError,ValueError,RuntimeError)):
                self.launch()
            key.unlink()

    def test_changed_opening_after_start_ends_the_process(self):
        samples = []
        def observe(*args):
            samples.append(self.fixture.gate["generation"])
            return self.fixture.query(*args)
        def replace(_):
            self.fixture.gate["generation"]="e"*32
        with self.assertRaises(RuntimeError):
            self.launch(stop=replace, query=observe)
        self.assertEqual(samples, ["d"*32, "e"*32])

    def test_loss_of_lease_holder_after_first_response_closes_control(self):
        closed = self.root / "withdrawn"
        with self.listener.open("a") as output:
            output.write(f"""
    import time
    time.sleep(1.1)
    control.sendall(b'b'*32+b'\\n')
    assert control.recv(1)==b''
    open({str(closed)!r},'x').close()
""")
        # After preflight the first observation checks the lease twice.
        identity = unittest.mock.Mock(side_effect=[str(os.getpid())]*2 + ["other"])
        def swap(_):
            self.fixture.guard.process_identity = identity
        with self.assertRaisesRegex(RuntimeError, "lease owner has exited"):
            self.launch(stop=swap, digest=hashlib.sha256(self.listener.read_bytes()).hexdigest())
        self.assertTrue(closed.exists())
        self.assertEqual(identity.call_count, 3)

    def test_lease_and_readiness_channels_require_private_pipes(self):
        read, write = os.pipe()
        self.addCleanup(os.close, read)
        self.addCleanup(os.close, write)
        for fd, mode in ((read, os.O_RDONLY), (write, os.O_WRONLY)):
            inode = os.fstat(fd).st_ino
            with unittest.mock.patch.object(os, "readlink", return_value=f"pipe:[{inode}]"):
                self.assertEqual(session["private_pipe"](fd, mode), inode)
                with self.assertRaises(RuntimeError):
                    session["private_pipe"](fd, os.O_WRONLY if mode == os.O_RDONLY else os.O_RDONLY)
            with unittest.mock.patch.object(os, "readlink", return_value="/tmp/named"):
                with self.assertRaises(RuntimeError):
                    session["private_pipe"](fd, mode)

    def test_rebind_after_server_closes_an_accepted_connection(self):
        with session["bind_local"](0) as active:
            address = active.getsockname()
            active.listen()
            active.settimeout(1)
            with socket.create_connection(address, timeout=1) as client:
                with active.accept()[0] as peer:
                    peer.shutdown(socket.SHUT_WR)
                    self.assertEqual(client.recv(1), b"")
                    client.shutdown(socket.SHUT_WR)
                    self.assertEqual(peer.recv(1), b"")
        with session["bind_local"](address[1]) as replacement:
            self.assertEqual(replacement.getsockname(), address)
            replacement.listen()

    def check_closed(self, *, output="checked", change=None, samples=("t","t")):
        self.listener.write_text("""
import json, socket, sys
assert sys.argv[1:] == ['3002','--check-closed']
with socket.socket(fileno=3) as control, socket.socket(fileno=4) as unused:
    assert unused.family == socket.AF_UNIX and not unused.getsockname()
    envelope = control.makefile("rb").read()
    assert b"independent-review" not in envelope
    route = json.loads(envelope)
    assert set(route) == {"revision", "slot", "buildId", "at", "fingerprint"}
    assert route["slot"] == "green"
print(%r)
""" % output)
        digest = hashlib.sha256(self.listener.read_bytes()).hexdigest()
        replies = list(samples)
        def query(role, statement):
            self.assertEqual((role, statement), (operator["READER"], operator["CHECK"]))
            result = replies.pop(0)
            if change and not replies:
                change()
            return result
        token = "independent-review"
        with self.fixture.hold(token, self.revision), session["bind_local"](session["PRIVATE_REVIEW_PORT"]) as bound:
            session["check_closed"](operator, self.root, self.revision, "3002",
                lambda: self.fixture.guard.check(token, self.revision), query, bound, self.files,
                Path(sys.executable), self.listener, digest, os.getuid(), os.getgid())
            with socket.socket() as test:
                test.settimeout(1)
                self.assertNotEqual(test.connect_ex(bound.getsockname()), 0)
            self.assertEqual(replies, [])

    def test_check_closed_requires_an_exact_acknowledgement_and_no_listener(self):
        self.check_closed()
        for output in ("", "ready", "checked\nextra"):
            with self.assertRaises(RuntimeError):
                self.check_closed(output=output)

    def test_check_closed_requires_continuous_closure_and_the_original_release(self):
        for samples in (("f",), ("t","f")):
            with self.assertRaises(RuntimeError):
                self.check_closed(samples=samples)
        marker = self.fixture.build / "estio-published"
        with self.assertRaises(RuntimeError):
            self.check_closed(change=lambda: marker.write_text("0"*40 + "\n"))

    def test_bind_conflict_leaves_other_service_intact(self):
        with session["bind_local"](0) as active:
            active.listen()
            with self.assertRaises(OSError):
                session["bind_local"](active.getsockname()[1])
            with socket.create_connection(active.getsockname(), timeout=1) as client:
                active.settimeout(1)
                with active.accept()[0] as peer:
                    peer.sendall(b"ok")
                    self.assertEqual(client.recv(2), b"ok")


if __name__=="__main__":
    unittest.main()
