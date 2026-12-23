"""Private test operator. Use local files, simulated approval and disposable PostgreSQL."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys
import threading

node, root, revision, directory, psql, slot, scenario = sys.argv[1:]
operator = runpy.run_path("scripts/deploy-review-admission.py")
assert directory.startswith("/tmp/dearbuild-test-")
assert slot in ("3001", "3002")


observations = []
mismatches = []


def query(role, statement):
    if role == operator["OPERATOR"]:
        assert scenario == "managed" and statement == operator["CLOSE"]
    elif scenario in ("managed", "wrong-target") and statement == opening["TARGET"]:
        assert role == operator["READER"]
    else:
        assert role == operator["READER"]
        assert statement in ("SELECT review_admission.sample(false)", operator["CHECK"])
    sample = subprocess.check_output([psql, "-XwAt", "-h", directory, "-p", "55439",
                                      "-U", role, "-d", "postgres", "-c", statement],
                                     env={}, timeout=5, text=True)
    if scenario == "wrong-target" and statement == opening["TARGET"]:
        mismatches.append(True)
        return sample.strip() + "different-server"
    observations.append(bool(sample.strip()))
    return sample.strip()


supervisor = runpy.run_path("scripts/review-session.py")
listener = supervisor["bind_local"](0 if scenario == "port" else supervisor["PRIVATE_REVIEW_PORT"])
port = listener.getsockname()[1]
print(port, flush=True)
files = [Path(root) / name for name in ("test.pem", "test.key", "signer.der")]
if scenario == "slot":
    slot = "3002" if slot == "3001" else "3001"
if scenario == "key":
    files[-1] = files[-2]

if scenario in ("unenrolled signer", "check-wrong-signer"):
    files[-1] = Path(root) / "other.der"

# Preload the same offline connection guard without editing the session bundle.
wrapper = Path(root) / "private-session.cjs"
bundle = Path("session.cjs").resolve()
wrapper.write_text(
    "if (process.env.NODE_OPTIONS || process.env.DATABASE_URL) process.exit(1);\n"
    + "require(" + json.dumps(str(Path("tests/dearbuild-review-runtime/offline.cjs").resolve())) + ");\n"
    + bundle.read_text()
)


def on_start(withdraw):
    signal.signal(signal.SIGUSR1, withdraw)


try:
    location = Path(root).parent
    digest = hashlib.sha256(wrapper.read_bytes()).hexdigest()
    inputs = (query, listener, files, Path(node), wrapper, digest, os.getuid(), os.getgid())
    args = (operator, location, revision, slot, lambda: None, *inputs)
    if scenario in ("managed", "denied", "already-open", "wrong-target"):
        opening = runpy.run_path("scripts/review-opening.py")
        connection = f"host={directory} port=55439 dbname=postgres user=estio_review_operator"
        approved = [opening["request"](json.loads((Path(root) / "startup.json").read_text()), digest)]

        def consume(scope):
            assert scenario != "already-open"
            assert scope == approved.pop()
            return scenario in ("managed", "wrong-target")

        def connect():
            assert not approved and scenario in ("managed", "wrong-target")
            return opening["transactions"](psql, connection, {})

        # Exercise the real lease and operation lock with a local route and
        # a synthetic process identity on Darwin.
        caddy = location / "Caddyfile"
        caddy.write_text(f"reverse_proxy localhost:{slot}\n")
        guard = runpy.run_path("scripts/deploy-server-guard.py")["Guard"](
            location / ".deploy-state", location / "estio-app", caddy, process_identity=str)
        token = "local-review-lease"
        ready = threading.Event()
        reader, writer = os.pipe()
        holder = threading.Thread(target=guard.hold, args=(token, revision, reader, ready.set))
        holder.start()
        try:
            assert ready.wait(3)
            with listener:
                opening["run"](supervisor, operator, location, revision, slot, guard, token, *inputs,
                               consume=consume, connect=connect, on_start=on_start)
        finally:
            os.close(writer)
            holder.join(3)
            os.close(reader)
            assert not holder.is_alive()
    elif scenario.startswith("check-"):
        with listener:
            supervisor["check_closed"](*args)
        print("checked", flush=True)
    else:
        supervisor["supervise"](*args, on_start)
except (RuntimeError, ValueError, OSError):
    if scenario == "wrong-target":
        assert mismatches == [True]
    if scenario == "denied":
        assert not approved
    if scenario == "drain" and len(observations) >= 3 and observations[0] and not observations[-1]:
        sys.exit(0)
    sys.exit(1)
sys.exit(1 if scenario == "drain" else 0)
