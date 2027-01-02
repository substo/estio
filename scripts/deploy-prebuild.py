"""Release-only build, entered through npm's local heavy-work gate."""
import hashlib
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

OUTPUT = Path(".next")
CACHE = OUTPUT / "cache"
STAMP = CACHE / "estio-compiler-key"


def compiler_key():
    # Normal source edits belong to webpack's dependency graph. These inputs
    # can change generated code without changing an imported module.
    key = hashlib.sha256(subprocess.check_output(["node", "-p",
        "JSON.stringify([process.version,process.arch,process.platform,require('next/package.json').version])"]))
    for name in (".env.prod", "package.json", "package-lock.json", "next.config.js", "tsconfig.json",
                 "prisma/schema.prisma", "tailwind.config.ts", "postcss.config.js", "scripts/build/source-graph.cjs"):
        key.update(hashlib.sha256(Path(name).read_bytes()).digest())
    return key.hexdigest()


def prepare(key, cold):
    if any(p.is_mount() or p.is_symlink() for p in (OUTPUT, CACHE, STAMP)):
        raise RuntimeError("Linked release output or compiler cache refused")
    if CACHE.exists():
        for directory, dirs, files in os.walk(CACHE):
            for entry in dirs + files:
                path = Path(directory) / entry
                if path.is_symlink() or path.is_mount():
                    raise RuntimeError("Unexpected link or mount in compiler cache")
    warm = (not cold and STAMP.is_file() and STAMP.read_bytes() == key.encode()
            and (CACHE / "webpack").is_dir())
    if OUTPUT.exists():
        for child in OUTPUT.iterdir():
            if child == CACHE and warm:
                # Next includes its RSC cache key in the webpack version.
                # Preserve Next's own expiry/rotation. Never upload this cache.
                for item in CACHE.iterdir():
                    if item.name == ".rscinfo" and item.is_file():
                        continue
                    if item.name != "webpack":
                        if item.is_dir():
                            shutil.rmtree(item)
                        else:
                            item.unlink()
            elif child.is_symlink() or child.is_file():
                child.unlink()
            else:
                shutil.rmtree(child)
    return warm


def build():
    if subprocess.check_output(["git", "branch", "--show-current"], text=True).strip() != "release/studio-go-live":
        raise RuntimeError("Use the canonical release checkout")
    start = time.monotonic()
    key = compiler_key()
    def fingerprint():
        return subprocess.check_output(["node", "scripts/deploy-build-fingerprint.cjs"]).strip()
    before = fingerprint()
    overlay = Path(".env.production.local")
    if overlay.is_symlink() or overlay.exists():
        raise RuntimeError("Review existing production build overlay before building")
    cold = os.getenv("ESTIO_COLD_RELEASE") == "1" or os.getenv("ESTIO_SKIP_WEBPACK_CACHE") == "1"
    warm = prepare(key, cold)
    print("Release compiler cache:", "warm" if warm else "cold", flush=True)
    file = overlay.open("xb")
    try:
        with file:
            os.fchmod(file.fileno(), 0o600)
            file.write(Path(".env.prod").read_bytes())
        subprocess.run(["next", "build"], check=True)
        if (not (OUTPUT / "BUILD_ID").read_bytes().strip() or
                not all((OUTPUT / name).is_dir() for name in ("server", "static")) or
                fingerprint() != before or compiler_key() != key):
            raise RuntimeError("Incomplete build or changed release inputs")
        if (CACHE / "webpack").is_dir() and os.getenv("ESTIO_SKIP_WEBPACK_CACHE") != "1":
            STAMP.write_text(key)
        (OUTPUT / "estio-source.sha256").write_bytes(before + b"\n")
    finally:
        overlay.unlink(missing_ok=True)
    print(f"Release build verified in {time.monotonic() - start:.1f}s", flush=True)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    build()
