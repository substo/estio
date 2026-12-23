"""A single disposable OpenSSH connection. Only loopback forwarding to Review is allowed."""
import contextlib
import json
import os
from pathlib import Path
import pwd
import runpy
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time

launcher = runpy.run_path("scripts/review-browser.py")
account = pwd.getpwuid(os.getuid())
os.umask(0o077)


def key(path):
    subprocess.run(["/usr/bin/ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", path],
                   stdin=subprocess.DEVNULL, env={}, check=True, timeout=5)
    return " ".join(Path(str(path) + ".pub").read_text().split()[:2])


@contextlib.contextmanager
def local_server(folder, authorized):
    with socket.socket() as incoming:
        incoming.bind(("127.0.0.1", 0))
        incoming.listen(1)
        incoming.settimeout(8)
        port = incoming.getsockname()[1]
        settings = folder / "test.conf"
        settings.write_text(f"""HostKey {folder}/server
AuthorizedKeysFile {authorized}
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
AllowUsers {account.pw_name}
AllowTcpForwarding local
AllowStreamLocalForwarding no
PermitOpen 127.0.0.1:18443
PermitTunnel no
AllowAgentForwarding no
X11Forwarding no
PermitTTY no
MaxSessions 0
UsePAM no
LogLevel ERROR
""")
        processes = []

        def accept():
            stream, _ = incoming.accept()
            incoming.close()
            with stream:
                processes.append(subprocess.Popen(
                    ["/usr/sbin/sshd", "-i", "-e", "-f", settings], stdin=stream, stdout=stream,
                    stderr=subprocess.DEVNULL, env={}, start_new_session=True))

        thread = threading.Thread(target=accept)
        thread.start()
        try:
            yield dict(host="127.0.0.1", account=account.pw_name, server_port=port)
        finally:
            thread.join(10)
            for child in processes:
                launcher["stop"](child)
            assert len(processes) == 1


def exercise(cert):
    # OpenSSH StrictModes rejects an authorized key below world-writable /tmp.
    # Only the disposable public key goes in this short-lived home directory.
    with tempfile.TemporaryDirectory(dir=account.pw_dir, prefix=".estio-ssh-check-") as public, \
         tempfile.TemporaryDirectory(dir="/private/tmp") as tmp:
        folder = Path(tmp)
        permit = Path(public) / "public"
        permit.write_text('restrict,port-forwarding,permitopen="127.0.0.1:18443" ' +
                          key(folder / "id_ed25519") + "\n")
        known = folder / "known_hosts"
        pin = launcher["ALIAS"] + " " + key(folder / "server") + "\n"
        known.write_text(launcher["ALIAS"] + " " + key(folder / "wrong") + "\n")
        context = ssl.create_default_context(cafile=str(cert))
        with local_server(folder, permit) as endpoint:
            try:
                with launcher["route"](folder, context, **endpoint):
                    raise AssertionError("unrecognized host")
            except RuntimeError:
                pass
        known.write_text(pin)
        with local_server(folder, permit) as endpoint:
            with launcher["route"](folder, context, **endpoint) as (port, stream):
                command = launcher["chrome"](folder, port)
                assert command[-1] == "https://estio.co/dearbuild"
                print(json.dumps(command[command.index("--new-window")+1:-1]), flush=True)
                for _ in range(120):
                    time.sleep(0.5)
                    try:
                        launcher["pulse"](stream)
                    except (OSError, EOFError):
                        break
                else:
                    raise RuntimeError("operator did not close the route")
        with socket.socket() as check:
            check.settimeout(2)
            assert check.connect_ex(("127.0.0.1", port)) != 0
    print("closed", flush=True)


signal.signal(signal.SIGTERM, launcher["interrupted"])
exercise(Path(sys.argv[1]))
