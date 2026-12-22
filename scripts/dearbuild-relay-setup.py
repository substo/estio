"""Offer a reviewed, release-specific DearBuild relay upgrade on the owner's Mac."""
import fcntl
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import sys


# The readiness dialog is local. Only T3 can grant command access.
READY = """New DearBuild tasks can run Mac commands outside the project, even during planning. Existing tasks keep their permissions.

Keep DearBuild idle. When you are ready, open T3. If prompted, choose Full access for “DearBuild tasks (Full access)” within three minutes.

The relay will switch only after it verifies permission and checks for active work."""
SUCCESS = "Full access is online for new tasks. In DearBuild Settings, select Check connection."
ALREADY = "The new launcher is already installed. Check the connection in DearBuild Settings."
EXPIRED = "The T3 request expired. The relay did not switch. Start setup again when you are ready."
DECLINED = "T3 did not confirm Full access. The relay did not switch."
STOPPED = "Setup could not verify the switch. Check the Mac relay and DearBuild Settings before starting work."


def dialog(message, *, start=False):
    # Never insert command output, URLs or file paths into the dialog.
    buttons = ('buttons {"Later", "Open T3"} default button "Later" cancel button "Later"'
               if start else 'buttons {"OK"} default button "OK"')
    script = f'''on run argv
        activate
        set answer to display dialog (item 1 of argv) with title "DearBuild · Mac relay" {buttons} giving up after {3600 if start else 120}
        if gave up of answer then return "closed"
        return button returned of answer
    end run'''
    result = subprocess.run(["/usr/bin/osascript", "-e", script, message],
                            capture_output=True, text=True, timeout=3610 if start else 130)
    return result.returncode == 0 and result.stdout.strip() == "Open T3"


def outcome(result):
    lines = result.stdout.splitlines() + result.stderr.splitlines()
    if result.returncode == 0:
        if any(line.startswith(b"Full access is online for new tasks.") for line in lines):
            return SUCCESS
        if any(line.startswith(b"The Full access launcher is already installed.") for line in lines):
            return ALREADY
    elif b"No grant confirmed. The current relay stays online." in lines:
        return EXPIRED if b"T3 Code consent timed out." in lines else DECLINED
    return STOPPED


def setup(directory, revision, digest):
    if not re.fullmatch(r"[a-f0-9]{9,40}", revision) or not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError("Invalid release identifiers")
    helper = directory / f"Enable-DearBuild-{revision}.command"
    if directory.resolve() != directory or directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077:
        raise ValueError("Expected the private Mac relay directory")
    with os.fdopen(os.open(helper, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as source:
        info = os.fstat(source.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1
                or info.st_mode & 0o077 or info.st_size > 65536):
            raise ValueError("Expected a private relay installer")
        fcntl.flock(source, fcntl.LOCK_EX | fcntl.LOCK_NB)
        reviewed = source.read()
        if hashlib.sha256(reviewed).hexdigest() != digest:
            raise ValueError("The installer differs from the reviewed release")
        if not dialog(READY, start=True):
            return "cancelled"
        # A long wait can span another release. Require the exact helper again.
        if (directory.resolve() != directory or not os.path.samestat(info, helper.lstat())
                or helper.lstat().st_mode != info.st_mode or helper.read_bytes() != reviewed):
            raise ValueError("The installer changed during setup")
        # Execute only the pinned bytes. The installer does fresh release, idle,
        # consent and heartbeat checks. It never submits a task.
        result = subprocess.run([sys.executable, "-I", "-"], input=reviewed,
                                capture_output=True, cwd=directory, timeout=720)
        return outcome(result)


if __name__ == "__main__":
    if sys.platform != "darwin" or sys.version_info < (3, 11) or len(sys.argv) != 3:
        sys.exit("Use Python 3.11 or later on the Mac with the reviewed revision and installer SHA-256.")
    try:
        message = setup(Path.home() / ".config/estio/dearbuild-chat", *sys.argv[1:])
    except BlockingIOError:
        sys.exit("Setup is already open.")
    except (OSError, ValueError, subprocess.SubprocessError):
        message = STOPPED
    if message != "cancelled":
        print(message, flush=True)
        dialog(message)
    sys.exit(0 if message in (SUCCESS, ALREADY, "cancelled") else 1)
