"""Prepare the private Library operator, without accounts, grants, signing or startup."""
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import sys
import tempfile


NAMES = ("deploy-review-admission.py", "review-session.py", "review-approval.py",
         "review-opening.py", "session.cjs", "review-operator.py")
LIMIT = 1024 * 1024


def require(ok):
    if not ok:
        raise RuntimeError("Private Review installation refused")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pack():
    # Build exactly the files used by the signed browser rehearsal.
    scripts = Path(__file__).resolve().parent
    root = scripts.parent
    def clean():
        require(not subprocess.check_output(["git", "status", "--porcelain"], cwd=root))
        return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root).decode().strip()

    source = clean()
    files = {name: (scripts / name).read_text() for name in NAMES if name.endswith(".py")}
    files["session.cjs"] = subprocess.check_output([
        "node_modules/.bin/esbuild", "scripts/build/review-session.ts",
        "--platform=node", "--bundle", "--format=cjs"], cwd=root).decode()
    data = json.dumps(dict(source=source, guard=digest((scripts / "deploy-server-guard.py").read_bytes()),
                           files=files), sort_keys=True, separators=(",", ":")).encode()
    require(clean() == source and len(data) < LIMIT)
    print("Source", source, "package", digest(data), "listener", digest(files["session.cjs"].encode()),
          file=sys.stderr)
    sys.stdout.buffer.write(data)


def unpack(data, expected):
    require(len(data) < LIMIT and digest(data) == expected)
    package = json.loads(data)
    require(set(package) == {"source", "guard", "files"} and
            re.fullmatch("[a-f0-9]{40}", package["source"]) and
            set(package["files"]) == set(NAMES))
    files = {name: package["files"][name].encode() for name in NAMES}
    for name, raw in files.items():
        require(raw and b"\0" not in raw)
        if name.endswith(".py"):
            compile(raw, name, "exec")
    return package["source"], package["guard"], files


def check_directory(path, root):
    while True:
        st = path.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == os.geteuid() and not st.st_mode & 0o022)
        if path == root:
            return
        require(root in path.parents)
        path = path.parent


def check_file(path, data, mode):
    st = path.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == os.geteuid() and st.st_nlink == 1
            and stat.S_IMODE(st.st_mode) == mode and st.st_size == len(data)
            and path.read_bytes() == data)


def install(root, files, verify, apply=False):
    base = root / "usr/local/lib/estio"
    bundle = base.parent / "dearbuild-review"
    check_directory(base, root)
    if os.path.lexists(bundle):
        check_directory(bundle, root)
        require(stat.S_IMODE(bundle.stat().st_mode) == 0o755)
    pending = []
    for name in NAMES:
        path, mode = (bundle / name, 0o644) if name == "session.cjs" else (base / name, 0o600)
        if os.path.lexists(path):
            check_file(path, files[name], mode)
        else:
            pending.append((path, mode))
    # First installation only. Never repair or replace an enrolled service.
    def unchanged():
        verify()
        for folder in ("etc/estio/dearbuild-review", "var/lib/estio/review-approvals"):
            require(not os.path.lexists(root / folder))

    unchanged()
    if not apply:
        return [path.name for path, _ in pending]
    for path, mode in pending:
        unchanged()
        if path.parent == bundle and not bundle.exists():
            bundle.mkdir(mode=0o755)
            bundle.chmod(0o755)
        check_directory(path.parent, root)
        # Publish only complete files and never replace a concurrent install.
        with tempfile.NamedTemporaryFile(dir=path.parent) as tmp:
            tmp.write(files[path.name])
            tmp.flush()
            os.fchmod(tmp.fileno(), mode)
            os.fsync(tmp.fileno())
            os.link(tmp.name, path)
        check_file(path, files[path.name], mode)
    unchanged()
    return [path.name for path, _ in pending]


def main():
    if sys.argv[1:] == ["--pack"]:
        pack()
        return
    require(sys.platform == "linux" and os.getuid() == os.geteuid() == 0
            and sys.flags.isolated and sys.flags.no_site and len(sys.argv) == 5)
    action, expected, revision, build = sys.argv[1:]
    require(action in ("--preview", "--install") and re.fullmatch("[a-f0-9]{40}", revision))
    os.umask(0o077)
    token = sys.stdin.buffer.readline(130)
    require(re.fullmatch(rb"[A-Za-z0-9_-]{8,128}\n", token))
    source, guard_hash, files = unpack(sys.stdin.buffer.read(LIMIT), expected)
    path = Path("/usr/local/lib/estio/deploy-guard.py")
    check_directory(path.parent, Path("/"))
    require(stat.S_ISREG(path.lstat().st_mode))
    guard_bytes = path.read_bytes()
    require(digest(guard_bytes) == guard_hash)
    check_file(path, guard_bytes, 0o700)
    guard = runpy.run_path(str(path))["Guard"]()
    # Check the existing release and admission with the same reader as deployment.
    admission = {"__name__": "review_preflight"}
    exec(compile(files["deploy-review-admission.py"], "deploy-review-admission.py", "exec"), admission)

    def verify():
        current = guard.check(token[:-1].decode(), revision)
        require(current["token"] != token[:-1].decode() and current["buildId"] == build and
                admission["_destination"](Path("/home/martin"), revision)[0]["buildId"] == build)

    verify()
    require(admission["production_query"](admission["OWNER"], admission["INVENTORY"]) == "unprovisioned")
    subprocess.run(["/usr/bin/node", "--check"], input=files["session.cjs"], check=True,
                   env={}, cwd="/", timeout=5)
    changes = install(Path("/"), files, verify, apply=action == "--install")
    print(json.dumps(dict(action=action, source=source, build=build, files=changes,
                          listener=digest(files["session.cjs"]))))


if __name__ == "__main__":
    main()
