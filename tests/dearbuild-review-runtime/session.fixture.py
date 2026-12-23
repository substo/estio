"""Private test operator. Only the lease and route observation root are fixtures."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys

node, root, revision, directory, psql, slot, scenario = sys.argv[1:]
operator = runpy.run_path("scripts/deploy-review-admission.py")
assert directory.startswith("/tmp/dearbuild-test-")
assert slot in ("3001", "3002")


observations = []


def query(role, statement):
    assert role == "estio_review_app" and statement == "SELECT review_admission.sample(false)"
    sample = subprocess.check_output([psql, "-XwAt", "-h", directory, "-p", "55439",
                                      "-U", role, "-d", "postgres", "-c", statement],
                                     env={}, timeout=5, text=True)
    observations.append(bool(sample.strip()))
    return sample


supervisor = runpy.run_path("scripts/review-session.py")
listener = supervisor["bind_local"](0)
port = listener.getsockname()[1]
print(port, flush=True)
files = [Path(root) / name for name in ("test.pem", "test.key", "signer.der")]
if scenario == "slot":
    slot = "3002" if slot == "3001" else "3001"
if scenario == "key":
    files[-1] = files[-2]

# Only this temporary wrapper supplies the offline guard and the ephemeral port.
# The real supervisor never passes the operator environment to Node.
entry = "strict.cjs" if scenario == "port" else "session.cjs"
wrapper = Path(root) / "private-session.cjs"
bundle = Path(entry).resolve()
wrapper.write_text(
    "if (process.env.NODE_OPTIONS || process.env.DATABASE_URL) process.exit(1);\n"
    + "require(" + json.dumps(str(Path("tests/dearbuild-review-runtime/offline.cjs").resolve())) + ");\n"
    + f"process.env.REVIEW_TEST_TLS_PORT = '{port}';\n"
    + bundle.read_text()
)


def on_start(withdraw):
    signal.signal(signal.SIGUSR1, withdraw)


try:
    supervisor["supervise"](operator, Path(root).parent, revision, slot, lambda: None, query,
                            listener, files, Path(node), wrapper, hashlib.sha256(wrapper.read_bytes()).hexdigest(),
                            os.getuid(), os.getgid(), on_start)
except (RuntimeError, ValueError, OSError):
    if scenario == "drain" and len(observations) >= 3 and observations[0] and not observations[-1]:
        sys.exit(0)
    sys.exit(1)
sys.exit(1 if scenario == "drain" else 0)
