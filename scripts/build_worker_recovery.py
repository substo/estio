"""Offline by default. Never start, stop, enable or dispatch a Build worker."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import plistlib
import pwd
import re
import stat
import subprocess
import sys
import tempfile
import time

LABEL = "co.estio.build-worker"
SCRIPT = "scripts/build-worker.ts"
NODE = Path("/opt/homebrew/bin/node")
LAUNCHCTL = "/bin/launchctl"
ORIGIN = r"(?:git@github\.com:|ssh://git@github\.com/|https://github\.com/)substo/estio(?:\.git)?"
LOCAL = {"PATH": "/usr/bin:/bin", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1",
         "GIT_NO_LAZY_FETCH": "1", "GIT_ALLOW_PROTOCOL": "", "GIT_TERMINAL_PROMPT": "0",
         "GIT_NO_REPLACE_OBJECTS": "1"}


class Blocked(Exception):
    """Only fixed messages may cross the command boundary."""


def require(condition, message):
    if not condition:
        raise Blocked(message)


def owned(path, *, directory=False, private=False):
    info = path.lstat()
    correct_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    require(correct_type and path.is_absolute() and path.resolve(strict=True) == path
            and info.st_uid == os.getuid() and not info.st_mode & (0o077 if private else 0o022),
            "Check ownership, permissions and links.")
    return info


def mac_home():
    home = Path(pwd.getpwuid(os.getuid()).pw_dir)
    require(home.parent == Path("/Users"), "Use the persistent Mac release checkout.")
    owned(home, directory=True)
    return home


def validate_source(root, revision):
    owned(root, directory=True)
    owned(root / SCRIPT)

    def git(*args):
        return subprocess.check_output(
            ["/usr/bin/git", "--no-optional-locks", "-c", "core.fsmonitor=false",
             "-c", "core.hooksPath=/dev/null", *args], cwd=root, env=LOCAL, timeout=30,
            stdin=subprocess.DEVNULL, stderr=subprocess.PIPE)

    require(git("rev-parse", "--show-toplevel").decode().rstrip("\n") == str(root)
            and git("symbolic-ref", "HEAD") == b"refs/heads/release/studio-go-live\n"
            and re.fullmatch(ORIGIN, git("remote", "get-url", "--all", "origin").decode().rstrip("\n"), re.I),
            "Check the release root, branch and Estio origin.")
    require(git("rev-parse", "--verify", "HEAD^{commit}").decode().strip() == revision,
            "Release HEAD differs from the reviewed revision.")
    require(not git("status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none")
            and all(row.startswith(b"H ") for row in git("ls-files", "-v", "-z").split(b"\0") if row),
            "Check for local or hidden index changes.")
    blob = git("cat-file", "blob", f"{revision}:{SCRIPT}")
    require(blob.strip() and (root / SCRIPT).read_bytes() == blob
            and git("rev-parse", "HEAD").decode().strip() == revision,
            "Worker script or revision changed.")
    require(NODE.is_file() and os.access(NODE, os.X_OK) and NODE.stat().st_uid in (0, os.getuid())
            and not NODE.stat().st_mode & 0o022, "Check the trusted Node installation.")


def settings(path, home, root):
    require(path.is_relative_to(home) and not any(path.is_relative_to(home / transient)
            for transient in (".t3/worktrees", ".codex/worktrees", ".t3/scratch", "Library/Caches", ".Trash")),
            "Use a persistent private worker file under the Mac home.")
    require(stat.S_IMODE(owned(path, private=True).st_mode) in (0o400, 0o600),
            "Use a private read-only or read-write worker file.")
    # Strict subset of Node dotenv. Never source the file or accept runtime/preload overrides.
    values = {}
    allowed = {"BUILD_ORIGIN", "BUILD_WORKER_ID", "BUILD_WORKER_SECRET", "BUILD_CHECKOUT", "BUILD_EXECUTOR",
               "BUILD_CLI_REVIEW", "BUILD_CLI_IMPLEMENTATION", "BUILD_CHECKPOINT_DIR", "BUILD_DELIVERY_ROOT",
               "BUILD_CANONICAL_CHECKOUT", "BUILD_T3_CLI", "T3CODE_HOME"}
    contents = path.read_bytes()
    for line in contents.decode().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        key, sep, value = line.partition("=")
        require(sep and key in allowed and key not in values and re.fullmatch(r"""[^\s#'"\\`]+""", value),
                "Check the private worker file format.")
        values[key] = value
    require(values.get("BUILD_CHECKOUT") == str(root) and values.get("BUILD_ORIGIN") == "https://estio.co"
            and re.fullmatch(r"[!-~]{32,}", values.get("BUILD_WORKER_SECRET", ""))
            and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}", values.get("BUILD_WORKER_ID", "mac-build"))
            and values.get("BUILD_EXECUTOR", "t3") in ("t3", "cli")
            and all(values.get(k, "0") in ("0", "1") for k in ("BUILD_CLI_REVIEW", "BUILD_CLI_IMPLEMENTATION"))
            and all(Path(values[k]).is_absolute() for k in ("BUILD_T3_CLI", "T3CODE_HOME", "BUILD_CHECKPOINT_DIR",
                    "BUILD_DELIVERY_ROOT", "BUILD_CANONICAL_CHECKOUT") if k in values),
            "Check the private worker target, checkout, credential and settings.")
    return values, digest(contents)


def contact(values):
    # The reviewed talk-poll branch only reads. Discard its bounded, potentially private response.
    connection = http.client.HTTPSConnection("estio.co", timeout=10)
    try:
        body = json.dumps({"action": "talk-poll", "workerId": values.get("BUILD_WORKER_ID", "mac-build")})
        connection.request("POST", "/api/build/worker", body, {
            "Content-Type": "application/json", "Authorization": "Bearer " + values["BUILD_WORKER_SECRET"]})
        response = connection.getresponse()
        require(response.status == 200 and response.headers.get_content_type() == "application/json",
                "Contact unconfirmed.")
        raw = response.read(4 * 1024 * 1024 + 1)
        require(len(raw) <= 4 * 1024 * 1024, "Contact unconfirmed.")
        data = json.loads(raw)
        require(isinstance(data, dict) and isinstance(data.get("talks"), list), "Contact unconfirmed.")
        return "Authenticated read returned. No heartbeat or queue conclusion."
    finally:
        connection.close()


def require_disabled():
    domain = f"gui/{os.getuid()}"

    def inspect(*args):
        return subprocess.run([LAUNCHCTL, *args], stdin=subprocess.DEVNULL, capture_output=True,
                              timeout=10, env=LOCAL, text=True)

    disabled = inspect("print-disabled", domain)
    lines = [s.strip() for s in disabled.stdout.splitlines() if LABEL in s]
    require(disabled.returncode == 0 and not disabled.stderr and lines == [f'"{LABEL}" => disabled'],
            "A persistent disabled override is required.")
    service = inspect("print", f"{domain}/{LABEL}")
    require(service.returncode == 113 and not service.stdout and
            re.fullmatch(r'(?:Bad request\.\n)?Could not find service "' + re.escape(LABEL)
                         + r'" in domain for user gui: ' + str(os.getuid()), service.stderr.strip()),
            "Service is loaded or its state is unknown.")


def save(path, content):
    with path.open("xb") as file:
        os.fchmod(file.fileno(), 0o600)
        file.write(content)
        file.flush()
        os.fsync(file.fileno())


def digest(data):
    return hashlib.sha256(data).hexdigest()


def replace_disabled(target, expected, replacement, mode):
    require_disabled()
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as file:
        temp = Path(file.name)
        try:
            file.write(replacement)
            file.flush()
            os.fchmod(file.fileno(), mode)
            os.fsync(file.fileno())
            require_disabled()
            owned(target)
            require(target.read_bytes() == expected, "LaunchAgent changed. Preserve both versions.")
            os.replace(temp, target)
        finally:
            temp.unlink(missing_ok=True)


def recover(home, command, revision, env_file):
    require(re.fullmatch("[0-9a-f]{40}", revision), "Supply the reviewed full Git revision.")
    target = home / "Library/LaunchAgents" / (LABEL + ".plist")
    folder = home / (".estio-build-worker-recovery-" + revision)
    backup, candidate, record = folder / "original.plist", folder / "disabled.plist", folder / "record.json"
    owned(target.parent, directory=True)
    mode = stat.S_IMODE(owned(target).st_mode)
    current = target.read_bytes()
    require(plistlib.loads(current).get("Label") == LABEL, "Wrong LaunchAgent label.")

    if command in ("restore", "install-disabled"):
        owned(folder, directory=True, private=True)
        for file in (backup, candidate, record):
            owned(file, private=True)
        saved, staged = backup.read_bytes(), candidate.read_bytes()
        meta = json.loads(record.read_bytes())
        require(meta["original"] == digest(saved) and meta["disabled"] == digest(staged)
                and meta["mode"] in (0o600, 0o644), "Backup or candidate changed.")
        if command == "restore":
            require(current == staged and mode == 0o600, "Installed file changed. Preserve both versions.")
            replace_disabled(target, staged, saved, meta["mode"])
            return "Original bytes and mode restored. Keep the service disabled."

    root = home / "Projects/Estio-release"
    require(env_file is not None, "Supply the private worker file path.")
    validate_source(root, revision)
    values, fingerprint = settings(env_file, home, root)
    if command == "contact":
        return contact(values)

    # Even an accidental start of this configuration can only run the local diagnostic.
    proposed = plistlib.dumps({
        "Label": LABEL, "Disabled": True, "RunAtLoad": False, "KeepAlive": False,
        "WorkingDirectory": str(root),
        "ProgramArguments": [str(NODE), f"--env-file={env_file}", "--import", "tsx", str(root / SCRIPT), "--preflight"],
    })
    require(mode in (0o600, 0o644), "Unexpected LaunchAgent mode.")
    if command == "dry-run":
        return "Plan only. Back up the existing agent and stage a disabled preflight."
    if command == "prepare":
        folder.mkdir(mode=0o700)
        save(backup, current)
        save(candidate, proposed)
        save(record, json.dumps({"original": digest(current), "disabled": digest(proposed), "mode": mode,
                                 "environment": fingerprint}).encode())
        return "Private backup and disabled preflight prepared. LaunchAgent unchanged."
    require(command == "install-disabled" and current == saved and mode == meta["mode"]
            and staged == proposed and meta["environment"] == fingerprint,
            "Prepared inputs changed. Preserve the backup.")
    replace_disabled(target, saved, proposed, 0o600)
    return "Disabled diagnostic installed. No service started."


COUNTS = ("jobs", "approvals", "leases", "expired", "actions", "talks", "unsent", "grants", "watches")


def readiness(stream, activate):
    raw = stream.read(8193)
    require(len(raw) <= 8192, "Oversized ledger report.")
    pairs = json.loads(raw, object_pairs_hook=list)
    report = dict(pairs)
    require(raw.lstrip().startswith("{") and len(report) == len(pairs)
            and set(report) == {*COUNTS, "source", "at", "paused", "controls", "retained"}
            and report["source"] == "build-ledger-v1" and type(report["controls"]) is int and report["controls"] == 1
            and type(report["at"]) is int and 0 <= time.time() - report["at"] <= 60
            and type(report["paused"]) is bool
            and all(type(report[k]) is int and report[k] >= 0 for k in (*COUNTS, "retained")),
            "Incomplete or stale ledger evidence.")
    issues = [key for key in COUNTS if report[key]]
    if not report["paused"]:
        issues.append("queue enabled")
    require(not issues, "Review required for " + ", ".join(issues) + ".")
    require(not activate, "Activation blocked. No atomic admission gate for all worker loops.")
    return f"No reported ledger blockers. Retained terminal approvals {report['retained']}. Activation remains blocked."


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("command", nargs="?", default="dry-run",
                        choices=["dry-run", "prepare", "install-disabled", "restore", "contact", "readiness", "activate"])
    parser.add_argument("--revision", default="")
    parser.add_argument("--env-file", type=Path)
    parser.add_argument("--allow-contact", action="store_true")
    args = parser.parse_args()
    try:
        require(args.allow_contact == (args.command == "contact"), "Contact requires explicit authorization.")
        if args.command in ("readiness", "activate"):
            require(not sys.stdin.isatty(), "Supply the full ledger report on stdin.")
            print(readiness(sys.stdin, args.command == "activate"))
        else:
            print(recover(mac_home(), args.command, args.revision, args.env_file))
        return 0
    except Blocked as error:
        print(error, file=sys.stderr)
    except Exception:
        print("Recovery unconfirmed. Check private inputs and retained files before retrying.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
