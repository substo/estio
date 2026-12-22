"""Close or observe DearBuild admission under the canonical lease. Never open it here."""
from datetime import datetime
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import time

# The migration installs no grants. A filtered restore can retain the ledger
# and lose this schema. A missing schema is never evidence of a closed gate.
INVENTORY = """
WITH functions AS (
 SELECT p.proname, p.proowner, p.proacl, p.oid
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='review_admission'
 OR (n.nspname='guidance_evidence' AND p.proname='sample_share')
)
SELECT CASE
 WHEN NOT EXISTS (
   SELECT FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
   WHERE n.nspname='review_admission' AND t.relname='gate' AND t.relkind='r'
     AND t.relrowsecurity AND t.relowner=n.nspowner
 ) OR (SELECT count(*) FROM functions WHERE proname IN ('sample','close_gate','open_gate')) <> 3
 THEN 'missing'
 WHEN EXISTS (
   SELECT FROM functions f, aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
   WHERE a.grantee<>f.proowner
 ) OR EXISTS (
   SELECT FROM pg_namespace n, aclexplode(n.nspacl) a
   WHERE n.nspname='review_admission' AND a.grantee<>n.nspowner
 ) THEN 'configured'
 ELSE 'unprovisioned' END
"""
# Do not return or log the challenge. A future opening needs a new close
# under its own lease after acceptance, even when this rollout succeeds.
CLOSE = "SELECT review_admission.close_gate() IS NOT NULL"
CHECK = "SELECT review_admission.sample(true) IS NULL"
OWNER, OPERATOR, READER = "estio_owner", "estio_review_operator", "estio_review_app"


def enforce(action, query):
    if action not in ("close", "check"):
        raise ValueError()
    state = query(OWNER, INVENTORY)
    if state == "unprovisioned":
        return "DearBuild admission has no runtime grants."
    if state != "configured":
        raise RuntimeError()
    if action == "close" and query(OPERATOR, CLOSE) != "t":
        raise RuntimeError()
    # Separate login and transaction. A denied read or absent result is fatal.
    if query(READER, CHECK) != "t":
        raise RuntimeError()
    return "DearBuild admission is closed."


def _unique(items):
    value = dict(items)
    if len(value) != len(items):
        raise ValueError()
    return value


def _read(path, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= limit:
            raise RuntimeError()
        data = os.read(fd, limit + 1)
        after = path.lstat()
        if (len(data) != before.st_size or not os.path.samestat(before, after)
                or before.st_ctime_ns != after.st_ctime_ns):
            raise RuntimeError()
        return data.decode("ascii"), (before.st_mtime_ns, before.st_ctime_ns, before.st_dev, before.st_ino)
    finally:
        os.close(fd)


def _destination(root, expected):
    state = root / ".deploy-state"
    if state.is_symlink():
        raise RuntimeError()
    raw, changed = _read(state / "current-release.json", 4096)
    current = json.loads(raw, object_pairs_hook=_unique)
    route = {k: current[k] for k in ("revision", "slot", "buildId", "fingerprint", "at")}
    if (set(current) != (set(route) | {"token", "previous"}) or
            not re.fullmatch("[A-Za-z0-9_-]{8,128}", current["token"]) or
            not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{6})?[+]00:00", route["at"]) or
            route["slot"] not in ("blue", "green") or route["revision"] != expected or
            not re.fullmatch("[0-9a-f]{40}", expected) or
            not re.fullmatch("[A-Za-z0-9_-]{1,128}", route["buildId"]) or
            not re.fullmatch("[0-9a-f]{64}", route["fingerprint"])):
        raise RuntimeError()
    datetime.fromisoformat(route["at"])
    slot = root / ("estio-app-" + route["slot"])
    build = slot / ".next"
    if os.readlink(root / "estio-app") != str(slot) or slot.is_symlink() or build.is_symlink():
        raise RuntimeError()
    try:
        (build / "estio-draining").lstat()
    except FileNotFoundError:
        pass
    else:
        raise RuntimeError()
    marker, stamped = _read(build / "estio-published", 41)
    source, source_identity = _read(build / "estio-source.sha256", 65)
    build_id, build_identity = _read(build / "BUILD_ID", 129)
    if (marker != expected + "\n" or stamped[0] < changed[0] or
            source not in (route["fingerprint"], route["fingerprint"] + "\n") or
            build_id not in (route["buildId"], route["buildId"] + "\n")):
        raise RuntimeError()
    return route, changed, stamped, source_identity, build_identity


def route_snapshot(root, expected, lease, query):
    # The guard verifies Caddy and current-release under the operator's lease.
    # Never export that lease, a challenge, a credential or the previous release.
    lease()
    before = _destination(root, expected)
    sample = json.loads(query(READER, "SELECT review_admission.sample(false)"), object_pairs_hook=_unique)
    if (not isinstance(sample, dict) or set(sample) != {"open", "generation", "serving"}
            or sample["open"] is not True or sample["serving"] != before[0]
            or not re.fullmatch("[0-9a-f]{32}", sample["generation"])):
        raise RuntimeError()
    if _destination(root, expected) != before:
        raise RuntimeError()
    lease()
    return json.dumps({"generation": sample["generation"], "routed": before[0]},
                      separators=(",", ":"), sort_keys=True)


def production_query(login, statement):
    services = Path("/root/.config/estio/postgres/services")
    if (login not in (OWNER, OPERATOR, READER) or services.is_symlink() or
            not services.is_file() or services.stat().st_uid or services.stat().st_mode & 0o077):
        raise RuntimeError()
    connection = (f"service=estio_{login} dbname=estio user={login} host=127.0.0.1 "
                  "hostaddr=127.0.0.1 port=5432 connect_timeout=5")
    sql = f"""
    BEGIN ISOLATION LEVEL READ COMMITTED;
    SET LOCAL search_path=pg_catalog,pg_temp;
    SET LOCAL statement_timeout='15s';
    SET LOCAL lock_timeout='10s';
    DO $identity$
    BEGIN
      IF (current_database()='estio' AND session_user='{login}' AND current_user=session_user
          AND inet_server_addr()='127.0.0.1' AND inet_server_port()=5432
          AND NOT pg_is_in_recovery()) IS NOT TRUE THEN RAISE EXCEPTION 'Wrong target'; END IF;
    END $identity$;
    {statement};
    COMMIT;
    """
    result = subprocess.run(["/usr/bin/psql", "-XwqAt", "-v", "ON_ERROR_STOP=1", "-d", connection],
                            input=sql, text=True, capture_output=True, check=True, timeout=25,
                            env={"PGSERVICEFILE": str(services), "LC_ALL": "C", "HOME": "/root"})
    lines = result.stdout.splitlines()
    if len(lines) != 1:
        raise RuntimeError()
    return lines[0]


def send_route(fd, root, expected, lease, query):
    # Do not expose the generation on stdout, including over SSH.
    if not stat.S_ISFIFO(os.fstat(fd).st_mode):
        raise RuntimeError()
    line = route_snapshot(root, expected, lease, query)
    with os.fdopen(fd, "w", encoding="ascii") as output:
        output.write(line + "\n")


def watch_route(fd, root, expected, lease, query):
    """Observe one opening over an inherited, unnamed Unix socket pair."""
    with socket.socket(fileno=fd) as peer:
        if (peer.family != socket.AF_UNIX or peer.type != socket.SOCK_STREAM or
                peer.getsockname() or peer.getpeername()):
            raise RuntimeError()
        peer.settimeout(35)
        route = None
        last = None
        while True:
            request = b""
            while len(request) < 33:
                part = peer.recv(33 - len(request))
                if not part:
                    if not request:
                        return
                    raise RuntimeError()
                request += part
                if b"\n" in request:
                    break
            now = time.monotonic()
            if (not re.fullmatch(b"[a-f0-9]{32}\n", request) or
                    (last is not None and now - last < 1)):
                raise RuntimeError()
            last = now
            # The peer supplies only a challenge. The release, lease, query
            # and generation come from the operator on every observation.
            current = route_snapshot(root, expected, lease, query)
            if route is not None and current != route:
                raise RuntimeError()
            route = current
            peer.sendall(request[:-1] + b" " + route.encode("ascii") + b"\n")


def main():
    if os.getuid() != 0 or len(sys.argv) != 4:
        raise RuntimeError()
    action, token, live = sys.argv[1:]
    def lease():
        subprocess.run(["python3", "/usr/local/lib/estio/deploy-guard.py", "check", token, live],
                       check=True, capture_output=True, timeout=10)
    if action in ("route", "watch-route"):
        # Both observations are read-only and use a private descriptor.
        observe = send_route if action == "route" else watch_route
        observe(3, Path("/home/martin"), live, lease, production_query)
        return
    lease()
    message = enforce(action, production_query)
    lease()
    print(message)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("DearBuild admission unavailable. Stop rollout and verify closure under the deployment lease.")
