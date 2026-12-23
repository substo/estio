"""Private test operator. Only the lease and route observation root are fixtures."""
import fcntl
import os
from pathlib import Path
import runpy
import signal
import socket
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


peer, wire = socket.socketpair()
listener = socket.socket()
listener.bind(("127.0.0.1", 0))
port = listener.getsockname()[1]
print(port, flush=True)
files = [open(Path(root) / name, "rb") for name in ("test.pem", "test.key", "signer.der")]
sources = [fcntl.fcntl(f.fileno(), fcntl.F_DUPFD_CLOEXEC, 12) for f in [wire, listener, *files]]
actions = [(os.POSIX_SPAWN_DUP2, src, dest) for dest, src in enumerate(sources, 3)]
env = {"NODE_OPTIONS": os.environ["NODE_OPTIONS"], "REVIEW_TEST_TLS_PORT": str(port)}
bundle = "strict.cjs" if scenario == "port" else "session.cjs"
if scenario == "slot":
    slot = "3002" if slot == "3001" else "3001"
if scenario == "key":
    actions[-1] = (os.POSIX_SPAWN_DUP2, sources[-2], 7)
pid = os.posix_spawn(node, [node, bundle, slot], env, file_actions=actions)
for fd in sources:
    os.close(fd)
for f in [wire, listener, *files]:
    f.close()


def withdraw(*_):
    peer.shutdown(socket.SHUT_RDWR)


signal.signal(signal.SIGUSR1, withdraw)
closed_gate = False
try:
    operator["watch_route"](os.dup(peer.fileno()), Path(root).parent, revision, lambda: None, query)
except (RuntimeError, ValueError):
    if scenario != "drain" or len(observations) < 2 or not observations[0] or observations[-1]:
        raise
    closed_gate = True
finally:
    peer.close()
    _, status = os.waitpid(pid, 0)
assert closed_gate == (scenario == "drain")
if scenario == "port":
    assert observations == [True]
sys.exit(0 if status == 0 else 1)
