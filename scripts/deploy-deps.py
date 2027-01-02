"""Reuse only a complete production install from this exact slot and toolchain."""
import hashlib
import json
import os
from pathlib import Path
import platform
import stat
import subprocess
import sys

STAMP = Path(".estio-deps.json")
MODULES = Path("node_modules")
INSTALL = ["npm", "ci", "--omit=dev", "--legacy-peer-deps", "--no-audit", "--no-fund"]


def inputs(prisma):
    versions = [subprocess.check_output(cmd, text=True).strip() for cmd in
                (["node", "-p", "JSON.stringify(process.versions)"], ["npm", "--version"])]
    digest = hashlib.sha256(json.dumps([versions, platform.machine(), platform.libc_ver(),
                                       INSTALL, prisma, str(Path.cwd())]).encode())
    for name in ("package.json", "package-lock.json", "prisma/schema.prisma", "scripts/deploy-deps.py"):
        digest.update(hashlib.sha256(Path(name).read_bytes()).digest())
    return digest.hexdigest()


def installed_tree():
    # Hash contents and executable bits, including nested packages and npm links.
    # An edited file with its original size/mtime must still invalidate the install.
    digest = hashlib.sha256()
    def visit(path):
        mode = path.lstat().st_mode
        digest.update(os.fsencode(str(path)) + b"\0" + str(mode).encode() + b"\0")
        if stat.S_ISLNK(mode):
            if not path.resolve(strict=True).is_relative_to(MODULES.absolute()):
                raise ValueError("Dependency link escapes node_modules")
            digest.update(os.fsencode(os.readlink(path)) + b"\0")
        elif stat.S_ISDIR(mode):
            for entry in sorted(path.iterdir()):
                visit(entry)
        elif stat.S_ISREG(mode):
            with path.open("rb") as file:
                content = hashlib.sha256()
                for block in iter(lambda: file.read(262144), b""):
                    content.update(block)
                digest.update(content.digest())
        else:
            raise ValueError("Unexpected installed file type")
    if MODULES.is_symlink() or not MODULES.is_dir():
        raise ValueError("Expected a local dependency directory")
    visit(MODULES)
    return digest.hexdigest()


def ensure(prisma):
    if MODULES.is_symlink() or STAMP.is_symlink():
        raise RuntimeError("Linked dependency state refused")
    key = inputs(prisma)
    reuse = False
    if STAMP.is_file():
        try:
            previous = json.loads(STAMP.read_text())
            reuse = (isinstance(previous, dict) and previous.get("key") == key
                     and previous.get("tree") == installed_tree())
        except (ValueError, OSError, RuntimeError):
            pass
    STAMP.unlink(missing_ok=True)
    if reuse:
        print("Verified production dependencies reused", flush=True)
    else:
        print("Cold production dependency install", flush=True)
        subprocess.run(INSTALL, check=True)
    subprocess.run(["npx", "prisma@" + prisma, "generate"], check=True)
    if key != inputs(prisma):
        raise RuntimeError("Dependency inputs changed during install")
    try:
        tree = installed_tree()
    except (OSError, ValueError, RuntimeError):
        print("Unable to certify dependencies for reuse", flush=True)
        if reuse:
            raise
        return
    with STAMP.open("x") as file:
        json.dump({"key": key, "tree": tree}, file)


if __name__ == "__main__":
    ensure(sys.argv[1])
