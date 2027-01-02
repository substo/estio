"""Memory admission and guarded retirement of an inactive Estio web slot."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

BASE = Path("/home/martin")
STATE = BASE / ".deploy-state"
PORTS = {"blue": 3001, "green": 3002}


def memory_ready(info, minimum_mib):
    values = {key: int(kb) for key, kb in re.findall(
        r"^(MemAvailable|MemTotal):\s+(\d+) kB$", info, re.M)}
    return (values.get("MemTotal", 0) > 0 and
            values.get("MemAvailable", 0) >= max(minimum_mib * 1024, values["MemTotal"] * 0.1))


def wait_for_memory(path, attempts=13):
    # A short traffic peak can subside without touching any service. Stay
    # inside the same lease and run all admission checks after the wait.
    for attempt in range(attempts):
        if memory_ready(path.read_text(), 768):
            return
        if attempt + 1 < attempts:
            if attempt == 0:
                print("Waiting up to 60s for release memory headroom.", flush=True)
            time.sleep(5)
    sys.exit("Hold release: insufficient available memory.")


def admission(base=BASE, report=Path("/var/lib/estio-system-health/report.json"),
              info=Path("/proc/meminfo")):
    # Under the existing release lease, before backup/build and again before slot reuse.
    live = base / "estio-app"
    if not memory_ready(info.read_text(), 768):
        sys.exit("Hold release: insufficient available memory.")
    if (live / ".next/legacy-crm").exists():
        sys.exit("Hold release: embedded CRM workers still own the queues.")
    if (live / "scripts/start-crm-worker.cjs").exists():
        # A healthy five-minute sample alone cannot prove current queue ownership.
        ack = live / ".next/crm-state"
        pid, phase = ack.read_text().split()
        slot = live.resolve(strict=True).name.removeprefix("estio-app-")
        if (phase != "active" or not pid.isdigit() or slot not in PORTS or
                not 0 <= time.time() - ack.stat().st_mtime <= 15 or
                subprocess.check_output(["pm2", "pid", "estio-crm-" + slot],
                                        text=True, timeout=8).strip() != pid):
            sys.exit("Hold release: the serving CRM worker has no current active acknowledgment.")
    if not (live / "scripts/health/rollout.ts").exists():
        return  # Bootstrap from a release without the verification protocol.
    state = base / ".deploy-state"
    manifest = json.loads((state / "current-release.json").read_text())
    slot = manifest["slot"]
    if slot not in PORTS or report.stat().st_size > 1024 * 1024:
        sys.exit("Hold release: cannot validate the previous handoff.")
    record = json.loads((state / ("rollout-" + slot + ".json")).read_text())
    sample = json.loads(report.read_text())["latest"]
    observed = sample.get("rollout") or {}
    now = time.time() * 1000
    if not (record["token"] == manifest["token"] and record["revision"] == manifest["revision"]
            and record.get("steps", {}).get("drained") and record.get("steps", {}).get("saved")
            and observed.get("steps") == record["steps"] and observed.get("slot") == slot
            and observed.get("revision") == manifest["revision"][:8]
            and observed.get("passes") == 2 and 0 <= now - sample["at"] <= 600000
            and (sample.get("release") or {}).get("slot") == slot
            and sample["release"]["revision"] == observed["revision"]):
        sys.exit("Hold release: wait for the drain and two current healthy samples.")


def record_step(slot, token, revision, step, fix="-", state=None):
    if state is None:
        state = STATE
    if slot not in PORTS or step not in {
        "start", "web", "paused", "studio", "switch", "bothPaused", "published",
        "removed", "active", "scraper", "relay", "saved", "drained", "aborted"
    }:
        raise ValueError("Invalid rollout step")
    path = state / ("rollout-" + slot + ".json")
    if step == "start":
        if not re.fullmatch("[a-f0-9]{40}", revision):
            raise ValueError("Invalid rollout revision")
        data = dict(slot=slot, token=token, revision=revision, steps={})
        if fix != "-":
            if not re.fullmatch("[a-z]+-[0-9]{13}", fix):
                raise ValueError("Invalid incident reference")
            data["fix"] = fix
    else:
        data = json.loads(path.read_text())
        if data["token"] != token or data["revision"] != revision:
            raise ValueError("Superseded rollout")
    data["steps"][step] = int(time.time() * 1000)
    temp = path.with_suffix(".tmp")
    with os.fdopen(os.open(temp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_NOFOLLOW, 0o600), "w") as out:
        json.dump(data, out)
    os.replace(temp, path)


def idle(port, proc=Path("/proc/net")):
    # Include IPv6, pending handshakes and half-closed sockets. A failed
    # inspection must never be treated as evidence of an idle upstream.
    for table in ("tcp", "tcp6"):
        lines = (proc / table).read_text().splitlines()
        if not lines or "local_address" not in lines[0]:
            return False
        for line in lines[1:]:
            fields = line.split()
            if len(fields) < 4:
                return False
            if int(fields[1].split(":")[1], 16) == port and fields[3] not in ("0A", "06", "07"):
                return False
    return True


def current(old, token, base=BASE, caddy=Path("/etc/caddy/Caddyfile")):
    state = base / ".deploy-state"
    manifest = json.loads((state / "current-release.json").read_text())
    target = manifest["slot"]
    root = base / ("estio-app-" + target)
    ports = set(re.findall(r"reverse_proxy\s+localhost:(3001|3002)\b", caddy.read_text()))
    return (old in PORTS and target in PORTS and target != old and
            manifest["token"] == token == (state / "current-deploy-token").read_text().strip() and
            (base / "estio-app").resolve(strict=True) == root and
            (root / ".next/BUILD_ID").read_text().strip() == manifest["buildId"] and
            ports == {str(PORTS[target])})


def quiet_legacy(hold, apps=None):
    if not hold.exists():
        return True
    idle_file = hold.with_name("legacy-idle")
    try:
        pid = idle_file.read_text().strip()
        if apps is not None:
            slot = hold.resolve().parent.parent.name.removeprefix("estio-app-")
            if not any(p.get("name") == "estio-crm-" + slot and str(p.get("pid")) == pid
                       and p.get("pm2_env", {}).get("status") == "online" for p in apps):
                return False
        return (pid.isdigit() and 0 <= time.time() - idle_file.stat().st_mtime < 3 and
                hold.with_name("crm-state").read_text().strip() == pid + " paused")
    except OSError:
        return False


def retire(old, token, grace):
    legacy = BASE / "estio-app/.next/legacy-crm"
    # Preserve the full legacy grace. Subsequent builds have no web consumers.
    minimum = grace if legacy.exists() else min(grace, 30)
    start = time.monotonic()
    quiet = None
    while current(old, token):
        now = time.monotonic()
        if idle(PORTS[old]) and quiet_legacy(legacy):
            if quiet is None:
                quiet = now
            if now - start >= minimum and now - quiet >= min(10, grace):
                # Serialize the last check and delete with future deploys, including rollback.
                with (STATE / "deployment.lock").open("r+") as lock, \
                     (STATE / "operation-drain.lock").open("r+") as ops:
                    fcntl.flock(lock, fcntl.LOCK_EX)
                    fcntl.flock(ops, fcntl.LOCK_EX)
                    if not current(old, token):
                        return
                    if idle(PORTS[old]) and quiet_legacy(legacy):
                        name = "estio-app-" + old
                        apps = json.loads(subprocess.check_output(["pm2", "jlist"], timeout=10))
                        if not quiet_legacy(legacy, apps):
                            quiet = None
                            continue
                        if any(p["name"] == name for p in apps):
                            subprocess.run(["pm2", "delete", name], check=True, timeout=60)
                        # Do not let a reboot restore embedded consumers alongside the new worker.
                        subprocess.run(["pm2", "save"], check=True, timeout=20)
                        legacy.unlink(missing_ok=True)
                        manifest = json.loads((STATE / "current-release.json").read_text())
                        if (STATE / ("rollout-" + manifest["slot"] + ".json")).exists():
                            record_step(manifest["slot"], token, manifest["revision"], "drained")
                        return
        else:
            quiet = None
        time.sleep(2)


if __name__ == "__main__":
    action, *args = sys.argv[1:]
    if action == "admit":
        wait_for_memory(Path("/proc/meminfo"))
        admission()
    elif action == "mark":
        record_step(*args)
    elif action == "memory":
        if not memory_ready(Path("/proc/meminfo").read_text(), int(args[0])):
            sys.exit("Insufficient available RAM for the next process. Keep the current release.")
    elif action == "idle":
        if not idle(PORTS[args[0]]):
            sys.exit("Previous web slot still has open connections. Defer reuse.")
    elif action == "drain":
        retire(args[0], args[1], int(args[2]))
    else:
        sys.exit(2)
