"""Run under the deployment lease. Only the inactive color may be replaced."""
import json
from pathlib import Path
import shutil
import sys


def inactive(base, color, revision):
    if color not in ("blue", "green"):
        raise ValueError("Invalid target color")
    other = "green" if color == "blue" else "blue"
    live = base / "estio-app"
    manifest = json.loads((base / ".deploy-state/current-release.json").read_text())
    if (manifest["slot"] != other or manifest["revision"] != revision or
            not live.is_symlink() or live.resolve(strict=True) != base / ("estio-app-" + other)):
        raise RuntimeError("Live slot or revision changed")
    target = base / ("estio-app-" + color)
    stage = base / (target.name + ".incoming")
    for path in (target, stage):
        if path.is_symlink() or path.is_mount() or (path.exists() and not path.is_dir()):
            raise RuntimeError("Unsafe slot path")
    return target, stage


def receipt(stage):
    return stage.parent / ".deploy-state" / (stage.name + ".json")


def identity(stage):
    stat = stage.lstat()
    return json.dumps([stat.st_dev, stat.st_ino])


def verify_stage(stage):
    record = receipt(stage)
    if record.is_symlink() or not record.is_file() or record.read_text() != identity(stage):
        raise RuntimeError("Unknown upload directory. Preserve for inspection.")


def prepare(target, stage):
    # This path is reserved for interrupted rsync jobs, never a PM2 cwd.
    if stage.exists():
        verify_stage(stage)
        shutil.rmtree(stage)
    record = receipt(stage)
    record.unlink(missing_ok=True)
    stage.mkdir(mode=0o700)
    with record.open("x") as file:
        file.write(identity(stage))
    print("basis" if target.is_dir() else "empty")


def promote(target, stage, build, fingerprint, cold):
    verify_stage(stage)
    for name in (".next", ".next/server", ".next/static"):
        path = stage / name
        if path.is_symlink() or not path.is_dir():
            raise RuntimeError("Incomplete staged build")
    for name, value in (("BUILD_ID", build), ("estio-source.sha256", fingerprint)):
        file = stage / ".next" / name
        if file.is_symlink() or file.read_text().strip() != value:
            raise RuntimeError("Staged build identity mismatch")
    for name in (".env", "node_modules", ".estio-deps.json", ".next/estio-published",
                 ".next/estio-draining", ".next/cache"):
        if (stage / name).is_symlink() or (stage / name).exists():
            raise RuntimeError("Unexpected local state in upload")
    for name in ("package.json", "package-lock.json", "scripts/deploy-deps.py", "scripts/setup-log-rotation.sh"):
        if not (stage / name).is_file() or (stage / name).is_symlink():
            raise RuntimeError("Missing or linked deployment input")
    modules, stamp = target / "node_modules", target / ".estio-deps.json"
    if (not cold and modules.is_dir() and not modules.is_symlink() and
            stamp.is_file() and not stamp.is_symlink()):
        modules.rename(stage / modules.name)
        stamp.rename(stage / stamp.name)
    if target.exists():
        shutil.rmtree(target)
    stage.rename(target)
    receipt(stage).unlink()


if __name__ == "__main__":
    action, color, revision, *args = sys.argv[1:]
    paths = inactive(Path("/home/martin"), color, revision)
    if action == "prepare":
        prepare(*paths)
    elif action == "promote":
        build, fingerprint, cold = args
        promote(*paths, build, fingerprint, cold == "1")
    else:
        sys.exit("Invalid slot operation")
