"""One private Estio window on the owner's Mac. No system proxy or DNS edits."""
import contextlib
import fcntl
import http.client
import os
from pathlib import Path
import pwd
import re
import signal
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import time

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
HOME = "https://estio.co/dearbuild"
ACCOUNT = "estio_review_tunnel"
HOST = "138.199.214.117"
ALIAS = "estio-library"
ENV = {"PATH": "/usr/bin:/bin", "LC_ALL": "C"}


def require(ok):
    if not ok:
        raise RuntimeError("Private route unavailable")


def private(path, directory=False):
    st = path.lstat()
    require(st.st_uid == os.getuid() and not st.st_mode & 0o077)
    if directory:
        require(stat.S_ISDIR(st.st_mode))
    else:
        require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and 0 < st.st_size <= 16384)


def resolver(port):
    require(type(port) is int and 1024 < port <= 65535)
    return f"--host-resolver-rules=MAP estio.co:443 127.0.0.1:{port}"


def ssh_args(config, control, port, host=HOST, account=ACCOUNT, server_port=22):
    private(config, True)
    identity, known = config / "id_ed25519", config / "known_hosts"
    private(identity)
    private(known)
    require(re.fullmatch(rb"estio-library ssh-ed25519 [A-Za-z0-9+/]{68}\n", known.read_bytes()))
    require(re.fullmatch("[a-z_][a-z0-9_-]*", account) and host in (HOST, "127.0.0.1"))
    resolver(port)
    return ["/usr/bin/ssh", "-F", "/dev/null", "-N", "-T", "-M", "-S", str(control),
            "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes",
            "-o", "ConnectTimeout=8", "-o", "IdentitiesOnly=yes", "-o", "ForwardAgent=no",
            "-o", "StrictHostKeyChecking=yes", "-o", "GlobalKnownHostsFile=/dev/null",
            "-o", "UpdateHostKeys=no", "-o", "HostKeyAlias=" + ALIAS,
            "-o", f'UserKnownHostsFile="{known}"', "-o", "ServerAliveInterval=5",
            "-o", "ServerAliveCountMax=2", "-i", str(identity),
            "-L", f"127.0.0.1:{port}:127.0.0.1:18443", "-p", str(server_port), account + "@" + host]


def pulse(stream):
    # No automatic reconnect. A replacement listener needs a new owner window.
    stream.sendall(b"HEAD /.well-known/estio-review HTTP/1.1\r\nHost: estio.co\r\n"
                   b"Connection: keep-alive\r\nCache-Control: no-store\r\n\r\n")
    with http.client.HTTPResponse(stream, method="HEAD") as reply:
        reply.begin()
        require(reply.status == 204 and not reply.will_close and
                reply.getheader("X-Estio-Review-Route") == "1" and
                reply.getheader("Cache-Control") == "private, no-store" and
                not reply.getheader("Set-Cookie") and not reply.getheader("Location"))
        require(not reply.read(1))


def stop(child):
    if child.poll() is None:
        child.terminate()
        try:
            child.wait(timeout=6)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


@contextlib.contextmanager
def route(config, context, **endpoint):
    require(context.check_hostname and context.verify_mode == ssl.CERT_REQUIRED)
    context.set_alpn_protocols(["http/1.1"])
    with tempfile.TemporaryDirectory(prefix="estio-route-", dir="/private/tmp") as tmp:
        control = Path(tmp) / "control"
        with socket.socket() as available:
            available.bind(("127.0.0.1", 0))
            port = available.getsockname()[1]
        args = ssh_args(config, control, port, **endpoint)
        with subprocess.Popen(args, env=ENV, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, start_new_session=True) as ssh:
            try:
                end = time.monotonic() + 12
                while not control.exists():
                    require(ssh.poll() is None and time.monotonic() < end)
                    time.sleep(0.05)
                require(stat.S_ISSOCK(control.lstat().st_mode))
                with socket.create_connection(("127.0.0.1", port), timeout=5) as raw:
                    with context.wrap_socket(raw, server_hostname="estio.co") as stream:
                        require(stream.selected_alpn_protocol() == "http/1.1")
                        pulse(stream)
                        require(ssh.poll() is None)
                        yield port, stream
            finally:
                stop(ssh)


def chrome(profile, port=None):
    private(profile, True)
    require(not os.path.lexists(profile / "SingletonLock"))
    flags = ["--user-data-dir=" + str(profile), "--no-first-run", "--no-default-browser-check",
             "--disable-background-mode", "--disable-extensions", "--new-window"]
    if port is not None:
        flags += [resolver(port), "--disable-quic"]
    return [CHROME, *flags, HOME]


def window(profile, port=None, stream=None):
    with subprocess.Popen(chrome(profile, port), start_new_session=True) as browser:
        try:
            while browser.poll() is None:
                if stream is not None:
                    pulse(stream)
                try:
                    browser.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    continue
            require(browser.returncode == 0)
        finally:
            stop(browser)


def main():
    require(sys.platform == "darwin" and os.getuid() == os.geteuid() and os.getuid() > 0
            and sys.flags.isolated and sys.flags.no_site)
    if sys.argv[1:] not in (["--sign-in"], ["--review"]):
        sys.exit("Use --sign-in for the dedicated profile or --review for an authorized window.")
    os.umask(0o077)
    home = Path(pwd.getpwuid(os.getuid()).pw_dir)
    config = home / ".estio-library"
    profile = config / "Chrome"
    if sys.argv[1] == "--sign-in":
        config.mkdir(mode=0o700, exist_ok=True)
    private(config, True)
    fd = os.open(config, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if sys.argv[1] == "--sign-in":
            profile.mkdir(mode=0o700, exist_ok=True)
            window(profile)
            return
        private(profile, True)
        require(not os.path.lexists(profile / "SingletonLock"))
        require(not any(os.environ.get(k) for k in ("SSLKEYLOGFILE","SSL_CERT_DIR","SSL_CERT_FILE")))
        with route(config, ssl.create_default_context()) as (port, stream):
            window(profile, port, stream)
    finally:
        os.close(fd)


def interrupted(*_):
    raise SystemExit(1)


if __name__ == "__main__":
    for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(sig, interrupted)
    try:
        main()
    except Exception:
        sys.exit("Library window unavailable or closed. Check the dedicated profile and authorized private route.")
