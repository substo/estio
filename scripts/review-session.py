"""One private Library TLS session under an existing release lease. No enrollment or gate writes."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import resource
import runpy
import signal
import socket
import stat
import subprocess
import sys

INSTALL = Path("/usr/local/lib/estio")
BUNDLE = Path("/usr/local/lib/dearbuild-review/session.cjs")
MATERIAL = Path("/etc/estio/dearbuild-review")
# Only the private TLS tunnel terminates here. Public HTTPS remains on 443.
PRIVATE_REVIEW_PORT = 18443
SLOTS = {"3001": "blue", "3002": "green"}


def require(ok):
    if not ok:
        raise RuntimeError("Review startup refused")


def bind_local(port):
    # No port sharing, wildcard address, fallback port or change to Caddy.
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        # Permit a restart after a closed connection enters TIME_WAIT.
        # Never use SO_REUSEPORT to share an active listener.
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", port))
        return listener
    except BaseException:
        listener.close()
        raise


def trusted(path, directory=False):
    for part in (path, *path.parents):
        st = part.lstat()
        check = stat.S_ISDIR if part != path or directory else stat.S_ISREG
        require(check(st.st_mode) and not st.st_uid and not st.st_mode & 0o022)
        if stat.S_ISREG(st.st_mode):
            require(not st.st_mode & (stat.S_ISUID | stat.S_ISGID))


def private_pipe(fd, direction):
    info = os.fstat(fd)
    require(stat.S_ISFIFO(info.st_mode) and
            fcntl.fcntl(fd, fcntl.F_GETFL) & os.O_ACCMODE == direction and
            os.readlink(f"/proc/self/fd/{fd}") == f"pipe:[{info.st_ino}]")
    return info.st_ino


def material(stack, path, uid):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    stack.callback(os.close, fd)
    st = os.fstat(fd)
    require(stat.S_ISREG(st.st_mode) and st.st_uid == uid and st.st_nlink == 1
            and not st.st_mode & 0o077 and 0 < st.st_size <= 65536)
    return fd


# Popen closes all other descriptors and drops privileges before this code runs.
# The short-lived child maps high-numbered duplicates to the listener contract.
BOOT = """
import os,resource,sys
if not os.getuid() or os.getuid()!=os.geteuid() or not os.getegid():
    sys.exit(1)
resource.setrlimit(resource.RLIMIT_CORE,(0,0))
for dst,arg in enumerate(sys.argv[1:6],3):
    src=int(arg)
    os.dup2(src,dst,inheritable=True)
    os.close(src)
os.execv(sys.argv[6],sys.argv[6:])
"""


def start_listener(wire, listener, files, node, bundle, slot, uid, gid, *, check_only=False):
    require(uid > 0 and gid > 0 and len(files) == 3)
    credentials = {}
    if os.geteuid() == 0:
        credentials = dict(user=uid, group=gid, extra_groups=[])
    else:
        require(uid == os.getuid() and gid == os.getgid())
    with contextlib.ExitStack() as stack:
        inputs = [wire.fileno(), listener.fileno(), *(material(stack, path, uid) for path in files)]
        sources = []
        for fd in inputs:
            high = fcntl.fcntl(fd, fcntl.F_DUPFD_CLOEXEC, 10)
            stack.callback(os.close, high)
            sources.append(high)
        mode = ["--check-closed"] if check_only else []
        return subprocess.Popen([sys.executable, "-IBS", "-c", BOOT, *map(str,sources), node, bundle, slot, *mode],
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE if check_only else None,
                                stderr=subprocess.DEVNULL, cwd="/", env={},
                                start_new_session=True, pass_fds=sources, umask=0o077, **credentials)


def supervise(operator, root, revision, slot, lease, query, listener, files,
              node, bundle, digest, uid, gid, on_start=None):
    with listener, contextlib.ExitStack() as stack:
        require(slot in SLOTS and re.fullmatch("[0-9a-f]{40}", revision))
        require(node.is_absolute() and bundle.is_absolute() and not bundle.is_symlink())
        require(re.fullmatch("[0-9a-f]{64}", digest) and hashlib.sha256(bundle.read_bytes()).hexdigest() == digest)
        opening = json.loads(operator["route_snapshot"](root, revision, lease, query))
        require(opening["routed"]["slot"] == SLOTS[slot])

        def same_opening(login, statement):
            raw = query(login, statement)
            current = json.loads(raw)
            require(current["generation"] == opening["generation"] and current["serving"] == opening["routed"])
            return raw

        peer, wire = socket.socketpair()
        stack.callback(peer.close)
        with wire:
            child = start_listener(wire, listener, files, node, bundle, slot, uid, gid)
        listener.close()

        def withdraw(*_):
            with contextlib.suppress(OSError):
                peer.shutdown(socket.SHUT_RDWR)

        try:
            if on_start:
                on_start(withdraw)
            operator["watch_route"](os.dup(peer.fileno()), root, revision, lease, same_opening)
        finally:
            withdraw()
            try:
                # The listener allows up to 70 seconds to finish submitted Saves.
                child.wait(timeout=75)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise RuntimeError("Review shutdown timed out")
        require(child.returncode == 0)


def check_closed(operator, root, revision, slot, lease, query, listener, files,
                 node, bundle, digest, uid, gid):
    """Observe the private destination under the lease without accepting a connection."""
    require(slot in SLOTS and listener.getsockname() == ("127.0.0.1", PRIVATE_REVIEW_PORT))
    # Darwin exposes the constant but rejects this option. The installed
    # supervisor is Linux-only. The Mac fixture checks connection refusal.
    if sys.platform != "darwin":
        require(listener.getsockopt(socket.SOL_SOCKET, socket.SO_ACCEPTCONN) == 0)
    require(node.is_absolute() and bundle.is_absolute() and not bundle.is_symlink())
    require(re.fullmatch("[0-9a-f]{64}", digest) and hashlib.sha256(bundle.read_bytes()).hexdigest() == digest)

    def sample():
        lease()
        result = operator["_destination"](root, revision)
        require(result[0]["slot"] == SLOTS[slot])
        require(query(operator["READER"], operator["CHECK"]) == "t")
        require(operator["_destination"](root, revision) == result)
        lease()
        return result

    before = sample()
    peer, wire = socket.socketpair()
    # Keep the actual bound descriptor in the operator. Supply a disconnected
    # socket in its place so even a mismatched bundle cannot use the port.
    with peer, wire, socket.socket(socket.AF_UNIX) as unused:
        child = start_listener(wire, unused, files, node, bundle, slot, uid, gid, check_only=True)
        try:
            wire.close()
            peer.settimeout(3)
            peer.sendall((json.dumps(before[0], separators=(",", ":"), sort_keys=True) + "\n").encode("ascii"))
            peer.shutdown(socket.SHUT_WR)
            output, _ = child.communicate(timeout=15)
            require(child.returncode == 0 and output == b"checked\n")
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
            child.stdout.close()
    require(sample() == before)


def main():
    check_only = len(sys.argv) == 5 and sys.argv[4] == "--check-closed"
    require(sys.platform == "linux" and os.getuid() == os.geteuid() == 0 and
            sys.flags.isolated and sys.flags.no_site and (len(sys.argv) == 4 or check_only))
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0,0))
    revision, slot, digest = sys.argv[1:4]
    # Keep the lease and the listener's readiness line on separate anonymous pipes.
    require(private_pipe(0, os.O_RDONLY) != private_pipe(1, os.O_WRONLY))
    line = sys.stdin.buffer.readline(130)
    require(re.fullmatch(rb"[A-Za-z0-9_-]{8,128}\n", line))
    token = line[:-1].decode("ascii")
    sys.stdin.close()
    guard = INSTALL / "deploy-guard.py"
    admission = INSTALL / "deploy-review-admission.py"
    node = Path("/usr/bin/node")
    for path in (guard, admission, node, BUNDLE):
        trusted(path)
    trusted(MATERIAL, directory=True)
    account = pwd.getpwnam("estio_review_listener")
    require(account.pw_uid and account.pw_gid and account.pw_shell in ("/usr/sbin/nologin","/sbin/nologin","/bin/false"))
    files = [MATERIAL / name for name in ("chain.pem","tls.key","signer.der")]
    operator = runpy.run_path(str(admission))
    installed_guard = runpy.run_path(str(guard))["Guard"]()

    def stop_with_operator(withdraw):
        for sig in (signal.SIGTERM,signal.SIGINT,signal.SIGHUP):
            signal.signal(sig, withdraw)

    with bind_local(PRIVATE_REVIEW_PORT) as listener:
        args = (operator, Path("/home/martin"), revision, slot,
                lambda: installed_guard.check(token, revision), operator["production_query"],
                listener, files, node, BUNDLE, digest, account.pw_uid, account.pw_gid)
        if check_only:
            check_closed(*args)
            print("checked", flush=True)
        else:
            supervise(*args, stop_with_operator)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Review session unavailable. Check admission and the operator lease.")
