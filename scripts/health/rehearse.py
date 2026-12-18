"""Offline stages only. Consume the Mac watcher's verified encrypted download.
Never start the application, run a worker, accept a target URL or publish data.
"""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time

REPO = Path(__file__).resolve().parents[2]
FILES = {"database.dump", "database.toc", "service-functions.tsv", "erasure-watermark.json"}
LIMIT = 2 ** 30


def require(ok):
    if not ok:
        raise ValueError()


def private(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077)


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def unpack(archive, identity, work):
    # No extractall. Bound decrypted bytes, reject duplicates, paths and links.
    plain = work / "plain.tar"
    with subprocess.Popen(["age", "-d", "-i", identity, archive], stdout=subprocess.PIPE,
                          stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as proc:
        try:
            with plain.open("xb") as out:
                while buf := proc.stdout.read(1024 * 1024):
                    require(out.tell() + len(buf) <= LIMIT)
                    out.write(buf)
            require(proc.wait(timeout=10) == 0)
        finally:
            if proc.poll() is None:
                proc.kill()
    with tarfile.open(plain, "r:") as tar:
        seen = set()
        for entry in tar:
            name = entry.name
            require(name in FILES | {"SHA256SUMS"} and name not in seen and entry.isfile()
                    and 0 < entry.size <= LIMIT and not entry.sparse)
            seen.add(name)
            with (work / name).open("xb") as dst:
                shutil.copyfileobj(tar.extractfile(entry), dst)
    require(seen == FILES | {"SHA256SUMS"})
    require((work / "SHA256SUMS").stat().st_size <= 1024)
    seen = set()
    for line in (work / "SHA256SUMS").read_text().splitlines():
        checksum, name = line.split("  ")
        require(name in FILES and name not in seen and digest(work / name) == checksum)
        seen.add(name)
    require(seen == FILES)
    require((work / "erasure-watermark.json").stat().st_size <= 16384)
    mark = json.loads((work / "erasure-watermark.json").read_text())
    require(mark.get("inactive") is True)
    return int(datetime.datetime.strptime(mark["exportStartedAt"], "%Y-%m-%dT%H:%M:%SZ")
               .replace(tzinfo=datetime.timezone.utc).timestamp() * 1000)


def configuration(config):
    # Presence and distinct realm checks only. No live OAuth, KMS or delivery.
    keys = ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "SUBSTO_CLERK_PUBLISHABLE_KEY",
            "CLERK_SECRET_KEY", "SUBSTO_CLERK_SECRET_KEY", "CLERK_ENCRYPTION_KEY",
            "GCP_KMS_KEY_PATH", "GCP_KMS_CREDENTIALS_FILE", "STUDIO_R2_BUCKET_NAME",
            "STUDIO_R2_ACCESS_KEY_ID", "STUDIO_R2_SECRET_ACCESS_KEY", "STUDIO_SECRETS_KEY"]
    return (all(config.get(k) for k in keys) and config[keys[0]] != config[keys[1]]
            and config[keys[2]] != config[keys[3]]
            and len(base64.b64decode(config["STUDIO_SECRETS_KEY"], validate=True)) == 32
            and Path(config["GCP_KMS_CREDENTIALS_FILE"]).is_file())


def rehearse(receipt, identity, scratch, config, service=None):
    require(os.geteuid() != 0 and not Path("/home/martin/.deploy-state").exists())
    require("STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID" not in os.environ and not config.get("STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID"))
    require(scratch.is_dir() and not scratch.is_symlink() and scratch.stat().st_uid == os.getuid()
            and not scratch.stat().st_mode & 0o077 and shutil.disk_usage(scratch).free >= 25 * 2**30 + 4 * LIMIT)
    started = time.monotonic()
    now = int(time.time() * 1000)
    private(receipt)
    private(identity)
    require(receipt.stat().st_size <= 4096)
    r = json.loads(receipt.read_text())
    require(re.fullmatch(r"[a-f0-9]{64}", r["sha256"]) and receipt.name == r["sha256"] + ".json")
    require(re.fullmatch(r"postgres-backups/estio/scheduled/(\d{4}-\d\d-\d\d)/\1T\d{6}\.\d{3}Z-[a-f0-9-]{36}\.tar\.age", r["key"]))
    archive = receipt.with_suffix(".tar.age")
    private(archive)
    require(0 < archive.stat().st_size == r["bytes"] <= LIMIT and digest(archive) == r["sha256"])
    verified = int(datetime.datetime.strptime(r["verifiedAt"], "%Y-%m-%dT%H:%M:%S.%fZ")
                   .replace(tzinfo=datetime.timezone.utc).timestamp() * 1000)
    require(verified <= now)
    evidence = dict(verifiedAt=r["verifiedAt"], digest=r["sha256"], config=configuration(config), isolated=False)
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C", "TMPDIR": str(scratch)}
    with tempfile.TemporaryDirectory(dir=scratch) as root:
        work = Path(root)
        start = unpack(archive, identity, work)
        require(start <= verified)
        evidence.update(age=now-start, stage="verified")
        require(b" 17." in subprocess.check_output(["pg_restore", "--version"], env=env))
        subprocess.run(["pg_restore", "--exit-on-error", "--file=/dev/null", work / "database.dump"],
                       check=True, env=env, stderr=subprocess.DEVNULL)
        if service:
            require(re.fullmatch(r"[A-Za-z0-9_-]+", service))
            service_file = Path(os.environ["PGSERVICEFILE"])
            private(service_file)
            env["PGSERVICEFILE"] = str(service_file.resolve())
            # The existing drill creates a fresh socket-only cluster and checks
            # the original primary twice. Its stopped evidence stays private.
            subprocess.run(["bash", REPO / "scripts/drill-unified-restore.sh", work,
                            "--live-inactive-service", service], env=env, cwd=REPO, check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            evidence.update(stage="restored", isolated=True)
    evidence.update(at=int(time.time()*1000), elapsed=int(1000*(time.monotonic()-started)))
    return evidence


if __name__ == "__main__":
    os.umask(0o077)
    try:
        require(len(sys.argv) in (4, 5))
        print(json.dumps(rehearse(*(Path(p).absolute() for p in sys.argv[1:4]), os.environ,
                                  sys.argv[4] if len(sys.argv) == 5 else None)))
    except Exception:
        sys.exit("Rehearsal blocked. Keep all recovery material isolated.")
