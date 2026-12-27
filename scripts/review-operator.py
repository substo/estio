"""Private, separately installed operator. Never deploys or grants permissions."""
import contextlib
import os
from pathlib import Path
import pwd
import re
import resource
import runpy
import secrets
import select
import signal
import stat
import sys
import threading


INSTALL = Path("/usr/local/lib/estio")
JOURNAL = Path("/var/lib/estio/review-approvals")
SERVICES = Path("/root/.config/estio/postgres/services")


@contextlib.contextmanager
def independent_lease(guard, revision):
    """Keep the server's own lock through approval, Save draining and final closure."""
    token = secrets.token_hex(32)
    reader, writer = os.pipe()
    started, stop = threading.Event(), threading.Event()
    failures = []

    def hold():
        try:
            guard.hold(token, revision, reader, started.set)
        except Exception as error:
            failures.append(error)
        finally:
            started.set()
            stop.set()

    def refresh():
        while not stop.wait(guard.ttl / 3):
            os.write(writer, b"\n")

    holder = threading.Thread(target=hold)
    heartbeat = threading.Thread(target=refresh)
    holder.start()
    try:
        if not started.wait(10) or stop.is_set() or failures:
            raise RuntimeError("Review lease unavailable")
        guard.check(token, revision)
        heartbeat.start()
        yield token
        guard.check(token, revision)
    finally:
        stop.set()
        if heartbeat.ident is not None:
            heartbeat.join()
        os.close(writer)
        holder.join()
        os.close(reader)
    if failures:
        raise RuntimeError("Review lease interrupted")


@contextlib.contextmanager
def monitor_control(fd):
    """After approval, EOF or any further input requests withdrawal."""
    done = threading.Event()
    watcher = None

    def watch(withdraw):
        while not done.is_set():
            if select.select([fd], [], [], 0.25)[0]:
                withdraw()
                return

    def start(withdraw):
        nonlocal watcher
        watcher = threading.Thread(target=watch, args=(withdraw,))
        watcher.start()

    try:
        yield start
    finally:
        done.set()
        if watcher is not None:
            watcher.join()


def run(session, operator, opening, approvals, journal, root, revision, slot, guard, token,
        query, listener, files, node, bundle, digest, uid, gid, connect, on_start, *, control=None):
    connected = None if control is None else lambda: not select.select([control], [], [], 0)[0]
    approval = approvals["Approval"](journal, guard, token, revision, connected=connected)
    opening["run"](session, operator, root, revision, slot, guard, token, query, listener,
                   files, node, bundle, digest, uid, gid, approval=approval,
                   connect=connect, on_start=on_start)


def main():
    mode = sys.argv[4:]
    if (sys.platform != "linux" or os.getuid() != 0 or os.geteuid() != 0 or
            not sys.flags.isolated or not sys.flags.no_site or len(sys.argv) < 4 or
            mode not in ([], ["--check-closed"], ["--private-session"]) or
            Path(__file__) != INSTALL / "review-operator.py"):
        raise RuntimeError
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    revision, slot, digest = sys.argv[1:4]
    # Check the installer boundary before importing the session helpers.
    source = INSTALL / "review-session.py"
    for path in (source, *source.parents):
        st = path.lstat()
        expected = stat.S_ISREG if path == source else stat.S_ISDIR
        if not expected(st.st_mode) or st.st_uid or st.st_mode & 0o022:
            raise RuntimeError
    session = runpy.run_path(str(source))
    require = session["require"]
    require(re.fullmatch("[0-9a-f]{40}", revision) and slot in session["SLOTS"]
            and re.fullmatch("[0-9a-f]{64}", digest))
    pipe = session["private_pipe"]
    require(pipe(0, os.O_RDONLY) != pipe(1, os.O_WRONLY))
    trusted = session["trusted"]
    node = Path("/usr/bin/node")
    material, bundle = session["MATERIAL"], session["BUNDLE"]
    for folder in (material, JOURNAL):
        trusted(folder, directory=True)
    # Debian's /usr/bin/psql can be the packaged pg_wrapper symlink.
    # Check its root-owned directory and the actual target separately.
    trusted(Path("/usr/bin"), directory=True)
    for path in (node, bundle, SERVICES, Path("/usr/bin/psql").resolve(strict=True),
                 Path("/usr/bin/ssh-keygen")):
        trusted(path)
    require(not SERVICES.stat().st_mode & 0o077)
    for name in ("review-operator", "review-session", "review-approval", "review-opening",
                 "deploy-guard", "deploy-review-admission"):
        trusted(INSTALL / (name + ".py"))
    account = pwd.getpwnam("estio_review_listener")
    require(account.pw_uid and account.pw_gid and account.pw_shell in
            ("/usr/sbin/nologin", "/sbin/nologin", "/bin/false"))
    files = [material / name for name in ("chain.pem", "tls.key", "signer.der")]
    operator = runpy.run_path(str(INSTALL / "deploy-review-admission.py"))
    guard = runpy.run_path(str(INSTALL / "deploy-guard.py"))["Guard"]()
    opening = runpy.run_path(str(INSTALL / "review-opening.py"))
    approvals = runpy.run_path(str(INSTALL / "review-approval.py"))

    def connect():
        return opening["transactions"]("/usr/bin/psql",
            "service=estio_estio_review_operator dbname=estio user=estio_review_operator "
            "host=127.0.0.1 hostaddr=127.0.0.1 port=5432 connect_timeout=5",
            {"PGSERVICEFILE": str(SERVICES), "LC_ALL": "C", "HOME": "/root"})

    def stop_with_operator(withdraw):
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            signal.signal(sig, withdraw)

    root = Path("/home/martin")
    with contextlib.ExitStack() as stack:
        if mode:
            token = stack.enter_context(independent_lease(guard, revision))
        else:
            token = approvals["read_line"](0, 130, 10).decode("ascii")
            require(re.fullmatch("[A-Za-z0-9_-]{8,128}", token))
        listener = stack.enter_context(session["bind_local"](session["PRIVATE_REVIEW_PORT"]))
        inputs = (operator["production_query"], listener, files, node, bundle,
                  digest, account.pw_uid, account.pw_gid)
        if mode == ["--check-closed"]:
            with guard.drain_lock():
                session["check_closed"](operator, root, revision, slot,
                                        lambda: guard.check(token, revision), *inputs)
        else:
            monitor = stack.enter_context(monitor_control(0)) if mode else None

            def start(withdraw):
                stop_with_operator(withdraw)
                if monitor:
                    monitor(withdraw)

            run(session, operator, opening, approvals, JOURNAL, root, revision,
                slot, guard, token, *inputs, connect, start, control=0 if mode else None)
    print("checked" if mode == ["--check-closed"] else "closed", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Private session failed. Keep entry stopped and verify admission under the correct lease.")
