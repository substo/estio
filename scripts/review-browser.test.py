"""Offline Mac checks. No real profile, credentials, Chrome launch or remote host."""
import io
import os
from pathlib import Path
import runpy
import ssl
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

script = Path(__file__).with_name("review-browser.py")
mac = runpy.run_path(str(script))


class Window(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.profile = self.root / "Chrome"
        self.profile.mkdir(mode=0o700)
        self.identity = self.root / "id_ed25519"
        self.identity.write_text("test-only")
        self.identity.chmod(0o600)
        self.pin = self.root / "known_hosts"
        self.pin.write_bytes(b"estio-library ssh-ed25519 " + b"A"*68 + b"\n")
        self.pin.chmod(0o600)

    def args(self):
        return mac["ssh_args"](self.root, self.root / "control", 55123)

    def test_exact_origin(self):
        public = mac["chrome"](self.profile)
        private = mac["chrome"](self.profile, 55123)
        self.assertEqual(public[-1], "https://estio.co/dearbuild")
        self.assertEqual(private, public[:-1] + [
            "--host-resolver-rules=MAP estio.co:443 127.0.0.1:55123", "--disable-quic", public[-1]])
        for arg in private:
            self.assertNotRegex(arg, "ignore-certificate|proxy-server|id_ed25519|known_hosts|remote-debugging")

    def test_profile_in_use_or_stale(self):
        (self.profile / "SingletonLock").symlink_to("missing")
        with self.assertRaises(RuntimeError):
            mac["chrome"](self.profile, 55123)

    def test_no_override(self):
        for arg in ("--review", "--sign-in"):
            result = subprocess.run([sys.executable, "-IBS", script, arg, "--host=other"],
                                    capture_output=True, timeout=4)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(result.stdout)

    def test_only_local_forward_with_fixed_target(self):
        args = self.args()
        self.assertEqual(args[1:5], ["-F", "/dev/null", "-N", "-T"])
        self.assertEqual(args[args.index("-L")+1], "127.0.0.1:55123:127.0.0.1:18443")
        for rule in ("BatchMode=yes", "StrictHostKeyChecking=yes", "IdentitiesOnly=yes",
                     "ForwardAgent=no", "ExitOnForwardFailure=yes", "HostKeyAlias=estio-library"):
            self.assertIn(rule, args)
        self.assertEqual(args[-1], "estio_review_tunnel@" + mac["HOST"])
        for port in (None, True, 443, 65536, "55555"):
            with self.assertRaises(RuntimeError):
                mac["resolver"](port)

    def test_pin_must_be_single_and_private(self):
        self.pin.chmod(0o644)
        with self.assertRaises(RuntimeError):
            self.args()
        self.pin.chmod(0o600)
        self.pin.write_bytes(self.pin.read_bytes()*2)
        with self.assertRaises(RuntimeError):
            self.args()

    def test_linked_key_or_profile_rejected(self):
        os.link(self.identity, self.root / "other")
        with self.assertRaises(RuntimeError):
            self.args()
        linked = self.root / "linked"
        linked.symlink_to(self.profile)
        with self.assertRaises(RuntimeError):
            mac["chrome"](linked, 55123)

    def test_tls_verification_required_before_ssh(self):
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        with patch.object(subprocess, "Popen") as process:
            with self.assertRaises(RuntimeError):
                with mac["route"](self.root, ctx):
                    self.fail("unexpected connection")
            process.assert_not_called()

    def test_cookie_free_route_check(self):
        stream = Mock()
        response = (b"HTTP/1.1 204 No Content\r\nCache-Control: private, no-store\r\n"
                    b"X-Estio-Review-Route: 1\r\n")
        stream.makefile.return_value = io.BytesIO(response + b"\r\n")
        mac["pulse"](stream)
        stream.sendall.assert_called_once_with(
            b"HEAD /.well-known/estio-review HTTP/1.1\r\nHost: estio.co\r\n"
            b"Connection: keep-alive\r\nCache-Control: no-store\r\n\r\n")
        for extra in (b"Set-Cookie: id=test", b"Location: /", b"Connection: close",
                      b"X-Estio-Review-Route: 1", b"Cache-Control: public"):
            stream.makefile.return_value = io.BytesIO(response + extra + b"\r\n\r\n")
            with self.assertRaises(RuntimeError):
                mac["pulse"](stream)

    def test_disconnected_operator_stops_only_the_child(self):
        stream = Mock()
        stream.sendall.side_effect = BrokenPipeError()
        with patch.object(subprocess, "Popen") as popen:
            browser = popen.return_value.__enter__.return_value
            browser.poll.return_value = None
            with self.assertRaises(BrokenPipeError):
                mac["window"](self.profile, 55123, stream)
            browser.terminate.assert_called_once()
            browser.wait.assert_called_once_with(timeout=6)
            browser.kill.assert_not_called()
            self.assertEqual(stream.sendall.call_count, 1)


if __name__ == "__main__":
    unittest.main()
