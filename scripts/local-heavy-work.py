#!/usr/bin/env python3
"""Serialize Estio's heavyweight local commands across macOS checkouts."""
import errno
import fcntl
import json
import os
from pathlib import Path
import pwd
import re
import signal
import stat
import subprocess
import sys
import time


LOCK_FD = 198  # Inherited across exec, including the deploy script's direct children.
KINDS = {"build", "typecheck", "deploy"}
REENTRY = "ESTIO_LOCAL_DEPLOY_REENTRY"
METADATA_LIMIT = 8192


def lock_directory():
    # The account home is stable across worktrees and terminal sessions with different HOME/TMPDIR.
    return Path(pwd.getpwuid(os.getuid()).pw_dir) / ".estio-local-heavy-work"


def open_lock(create=False):
    directory = lock_directory()
    if create:
        directory.mkdir(mode=0o700, exist_ok=True)
    dir_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(dir_fd)
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise RuntimeError("Gate directory must be private and owned by this user.")
        flags = os.O_RDWR | os.O_CREAT if create else os.O_RDONLY
        fd = os.open("gate.lock", flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=dir_fd)
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1):
            os.close(fd)
            raise RuntimeError("Gate file must be a private regular file owned by this user.")
        return fd
    finally:
        os.close(dir_fd)


def try_lock(fd, mode=fcntl.LOCK_EX):
    try:
        fcntl.flock(fd, mode | fcntl.LOCK_NB)
        return True
    except OSError as error:
        if error.errno not in (errno.EACCES, errno.EAGAIN):
            raise
        return False


def lock_owner(fd):
    if try_lock(fd, fcntl.LOCK_SH):
        fcntl.flock(fd, fcntl.LOCK_UN)
        return None
    try:
        owner = json.loads(os.pread(fd, METADATA_LIMIT, 0))
        if (owner["kind"] in KINDS and type(owner["pid"]) is int and owner["pid"] > 0
                and isinstance(owner["checkout"], str) and owner["checkout"].startswith("/")
                and type(owner["started"]) in (int, float) and 0 <= owner["started"] <= time.monotonic()):
            return owner
    except (ValueError, KeyError, TypeError):
        pass
    return {}  # The lock is busy even if its owner record is between writes.


def same_lock(fd):
    try:
        return os.path.samestat(os.fstat(fd), os.fstat(LOCK_FD))
    except OSError as error:
        if error.errno != errno.EBADF:
            raise
        return False


def deploy_owner(owner, checkout, pid=None):
    return (owner and owner["kind"] == "deploy" and owner["checkout"] == str(checkout)
            and (pid is None or owner["pid"] == pid))


def verify_deploy(checkout):
    fd = open_lock()
    try:
        owner = lock_owner(fd)
        if not (deploy_owner(owner, checkout, os.getppid()) and same_lock(fd) and try_lock(LOCK_FD)):
            raise RuntimeError("Deploy did not inherit ownership of the local gate.")
    finally:
        os.close(fd)


def capture(command):
    return subprocess.run(command, capture_output=True, timeout=10, check=False)


def process_table():
    result = capture(["/bin/ps", "-axww", "-o", "uid=,pid=,ppid=,etime=,ucomm=,args="])
    if result.returncode or not result.stdout:
        raise RuntimeError("Local process inventory is unavailable.")
    table = {}
    for line in os.fsdecode(result.stdout).splitlines():
        fields = line.split(maxsplit=5)
        if (len(fields) >= 5 and fields[0] == str(os.getuid()) and fields[1].isdigit()
                and fields[2].isdigit() and re.fullmatch(r"(?:\d+-)?(?:\d+:)?\d{2}:\d{2}", fields[3])):
            _, pid, parent, elapsed, executable, *args = fields
            table[int(pid)] = (int(parent), elapsed, Path(executable).name, args[0] if args else "")
    if os.getpid() not in table:
        raise RuntimeError("Local process inventory did not include this command.")
    return table


def ancestors(pid, table):
    seen = set()
    while pid in table:
        pid = table[pid][0]
        if pid in seen or pid <= 1:
            break
        seen.add(pid)
    return seen


def legacy_kind(executable, args):
    # Match the actual CLI, never arbitrary mentions in npm, shells with -c, or other tools.
    if (executable in {"bash", "sh"} or executable.startswith("deploy-local-bu")) and re.match(
            r"^(?:(?:\S*/)?(?:ba)?sh\s+(?:--\s+)?)?(?:(?!-)\S*/)?"
            r"deploy-local-build\.sh(?:\s|$)", args):
        return "deploy"
    if executable not in {"node", "next", "tsc"}:
        return None
    cli = re.match(r"^(?:(?:\S*/)?node\s+(?:--\S+\s+)*)?"
                   r"(?:\S*/)?(next|tsc)(?=\s|$)\s*(.*)$", args)
    if not cli:
        return None
    program, options = cli.groups()
    if program == "next" and (options == "build" or options.startswith("build ")):
        return "build"
    if program == "tsc" and not re.search(
            r"(?:^|\s)(?:-w|--watch|-h|--help|-v|--version|--showConfig|--listFilesOnly)(?:[=\s]|$)"
            r"|\.(?:[cm]?[jt]sx?)(?:\s|$)", options, re.IGNORECASE):
        # A project path other than the root config can describe a small, targeted check.
        project = re.search(r"(?:^|\s)(?:--project|-p)(?:=|\s+)(\S+)", options)
        if not project or project[1] in {".", "./", "tsconfig.json", "./tsconfig.json"}:
            return "typecheck"
    return None


def process_directories(pids):
    if sys.platform == "darwin":
        result = capture(["/usr/sbin/lsof", "-nP", "-a", "-p", ",".join(map(str, pids)),
                          "-d", "cwd", "-F0pn"])
        # lsof can return 1 when a candidate exits between the ps and cwd snapshots.
        if result.returncode not in (0, 1) or (result.stderr and not result.stdout):
            raise RuntimeError("Local process directories are unavailable.")
        directories = {}
        pid = None
        for field in result.stdout.split(b"\0"):
            field = field.lstrip(b"\n")
            if field.startswith(b"p") and field[1:].isdigit():
                pid = int(field[1:])
            elif pid is not None and field.startswith(b"n/"):
                directories[pid] = Path(os.fsdecode(field[1:]))
        return directories
    directories = {}
    for pid in pids:
        try:
            directories[pid] = Path(f"/proc/{pid}/cwd").resolve(strict=True)
        except (FileNotFoundError, PermissionError, ProcessLookupError):
            continue
    return directories


def estio_checkout(cwd):
    for root in (cwd, *cwd.parents):
        if (root / "package.json").is_file():
            if not (root / "deploy-local-build.sh").is_file():
                return None
            try:
                with (root / "package.json").open() as package:
                    if json.load(package).get("name") == "estio-app":
                        return root
            except (OSError, ValueError, AttributeError):
                return None
            return None
    return None


def legacy_jobs(table, managed_pid=None):
    ignored = ancestors(os.getpid(), table) | {os.getpid()}
    candidates = {}
    for pid, (_, elapsed, executable, args) in table.items():
        if pid in ignored or managed_pid in ancestors(pid, table) | {pid}:
            continue
        kind = legacy_kind(executable, args)
        if kind:
            candidates[pid] = (kind, elapsed)
    if not candidates:
        return []
    jobs = {}
    for pid, cwd in process_directories(candidates).items():
        checkout = estio_checkout(cwd)
        if checkout:
            kind, elapsed = candidates[pid]
            jobs[pid] = (kind, pid, elapsed, str(checkout))
    return [job for pid, job in sorted(jobs.items())
            if not any(jobs[parent][0] == "deploy" for parent in ancestors(pid, table) & jobs.keys())]


def display(job):
    kind, pid, elapsed, checkout = job
    return f"{kind} PID {pid} elapsed {elapsed} checkout {json.dumps(checkout)}"


def status():
    try:
        fd = open_lock()
    except FileNotFoundError:
        owner = None
    else:
        try:
            owner = lock_owner(fd)
        finally:
            os.close(fd)
    table = process_table()
    if owner:
        elapsed = f"{int(time.monotonic() - owner['started'])}s"
        suffix = " (recorded owner exited; a child may still hold the gate)" if owner["pid"] not in table else ""
        print(display((owner["kind"], owner["pid"], elapsed, owner["checkout"])) + suffix)
    elif owner == {}:
        print("Estio gate is held. Owner details are pending.")
    jobs = legacy_jobs(table, owner["pid"] if owner else None)
    for job in jobs:
        print(display(job) + " (unmanaged)")
    if owner is None and not jobs:
        print("No active Estio build, typecheck or deploy found.")


def run(kind, command, checkout):
    fd = open_lock(create=True)
    owner = lock_owner(fd)
    nested = False
    if kind == "build" and deploy_owner(owner, checkout):
        table = process_table()
        nested = owner["pid"] in table and owner["pid"] in ancestors(os.getpid(), table)
    if nested:
        # npm may close extra descriptors. The live, locked deploy ancestor still owns this build.
        os.close(fd)
    else:
        if fd != LOCK_FD and same_lock(fd):
            os.close(LOCK_FD)  # Do not wait on a descriptor inherited by an unauthorized child.
        report_at = 0
        while True:
            waiting_for = "the local gate"
            if try_lock(fd):
                os.ftruncate(fd, 0)
                jobs = legacy_jobs(process_table())
                if not jobs:
                    break
                fcntl.flock(fd, fcntl.LOCK_UN)
                waiting_for = ", ".join(display(job) for job in jobs)
            now = time.monotonic()
            if now >= report_at:
                print(f"Estio {kind} waiting for {waiting_for}.", file=sys.stderr, flush=True)
                report_at = now + 60
            time.sleep(2)
        owner = {"kind": kind, "pid": os.getpid(), "checkout": str(checkout), "started": time.monotonic()}
        record = json.dumps(owner).encode()
        if len(record) > METADATA_LIMIT or os.write(fd, record) != len(record):
            raise RuntimeError("Could not record local gate ownership.")
        if fd != LOCK_FD:
            os.dup2(fd, LOCK_FD, inheritable=True)
            os.close(fd)
        else:
            os.set_inheritable(fd, True)
        if kind == "deploy":
            os.environ[REENTRY] = str(os.getpid())
    # Match a direct shell exec. Python ignores these by default, even across exec.
    for name in ("SIGPIPE", "SIGXFZ", "SIGXFSZ"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), signal.SIG_DFL)
    try:
        os.execvp(command[0], command)
    except OSError as error:
        print("Estio local gate could not start the command.", file=sys.stderr)
        return 127 if error.errno == errno.ENOENT else 126


def main(args):
    try:
        if args == ["status"]:
            status()
        elif args == ["verify-deploy"]:
            verify_deploy(Path.cwd())
        elif len(args) >= 3 and args[0] == "run" and args[1] in KINDS:
            return run(args[1], args[2:], Path.cwd())
        else:
            print("Usage: python3 scripts/local-heavy-work.py status", file=sys.stderr)
            return 2
    except KeyboardInterrupt:
        return 130
    except RuntimeError as error:
        print(f"Estio local gate: {error}", file=sys.stderr)
        return 1
    except (OSError, subprocess.SubprocessError):
        print("Estio local gate could not inspect local work or start the command.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
