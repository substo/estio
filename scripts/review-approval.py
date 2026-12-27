"""One operator decision. No signing key, browser input or automatic consent."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import select
import socket
import stat
import subprocess
import tempfile
import time


IDENTITY = "estio-review-operator"
NAMESPACE = "estio-private-library-opening-v1"
TTL = 120
SIGNERS = "allowed-signers"


def require(ok):
    if not ok:
        raise RuntimeError("Review approval unavailable")


def canonical(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True).encode("ascii") + b"\n"


def private(path, directory=False):
    st = path.lstat()
    require(st.st_uid == os.geteuid() and not st.st_mode & 0o077)
    if directory:
        require(stat.S_ISDIR(st.st_mode))
    else:
        require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and 0 < st.st_size < 4096)


def signer(directory):
    private(directory, True)
    source = directory / SIGNERS
    private(source)
    raw = source.read_bytes()
    # One explicit principal and one key. No patterns, CAs or options.
    require(re.fullmatch(IDENTITY.encode() + rb" ssh-ed25519 [A-Za-z0-9+/]{68}\n", raw))
    return raw


def verify(directory, trusted, message, signature):
    require(type(signature) is bytes and 0 < len(signature) <= 2048)
    require(signer(directory) == trusted)
    with tempfile.TemporaryDirectory(dir=directory) as work:
        key, proof = Path(work) / "key", Path(work) / "proof"
        key.write_bytes(trusted)
        proof.write_bytes(signature)
        result = subprocess.run(["/usr/bin/ssh-keygen", "-Y", "verify", "-I", IDENTITY,
                                 "-n", NAMESPACE, "-f", str(key), "-s", str(proof)],
                                input=message, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=5, cwd="/", env={"LC_ALL": "C"})
        require(result.returncode == 0)


def record(directory, nonce, message, signature, trusted):
    # Exclusive durable creation precedes all database mutations. A partial
    # record also burns the nonce. Never remove an uncertain consumption.
    require(re.fullmatch("[0-9a-f]{64}", nonce))
    private(directory, True)
    parent = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fd = os.open(nonce + ".json", os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_WRONLY,
                     0o600, dir_fd=parent)
        with os.fdopen(fd, "wb") as target:
            target.write(canonical({"decision": json.loads(message), "signer": trusted.decode().strip(),
                                    "signature": base64.b64encode(signature).decode(),
                                    "consumedAt": int(time.time())}))
            target.flush()
            os.fsync(target.fileno())
        os.fsync(parent)
    finally:
        os.close(parent)


def read_line(fd, maximum, timeout):
    end = time.monotonic() + timeout
    result = b""
    while len(result) < maximum:
        left = end - time.monotonic()
        require(left > 0 and select.select([fd], [], [], left)[0])
        part = os.read(fd, maximum - len(result))
        require(part)
        result += part
        if b"\n" in part:
            require(result.endswith(b"\n") and result.count(b"\n") == 1)
            return result[:-1]
    raise RuntimeError("Unexpected operator frame")


def prompt(message):
    # The host owns both anonymous pipes. It displays the exact bytes for
    # signature and returns a single base64 line. Never accept a command.
    require(os.write(1, message) == len(message))
    raw = read_line(0, 3072, TTL)
    signature = base64.b64decode(raw, validate=True)
    require(base64.b64encode(signature) == raw)
    return signature


class Approval:
    def __init__(self, directory, guard, token, revision, answer=prompt, *, connected=None):
        self.directory = directory
        self.trusted = signer(directory)
        self.guard, self.token, self.revision = guard, token, revision
        self.owner = self.identity()
        self.answer = answer
        self.connected = connected
        self.started = None
        self.consumed = False

    def identity(self):
        value = self.guard.lease(self.token)
        require(value["expectedRevision"] == self.revision)
        return value["pid"], value["start"]

    def current(self):
        require(self.identity() == self.owner)
        require(signer(self.directory) == self.trusted)
        require(0 <= time.monotonic() - self.started < TTL)
        require(self.issued <= time.time() < self.issued + TTL)

    def consume(self, scope):
        require(self.started is None)
        self.started = time.monotonic()
        self.issued = int(time.time())
        self.current()
        request = json.loads(scope)
        require(canonical(request) == scope.encode("ascii") + b"\n")
        require(request["action"] == "one-private-library-session" and
                request["publication"]["revision"] == self.revision)
        nonce = secrets.token_hex(32)
        message = canonical({"request": request, "host": socket.gethostname(), "nonce": nonce,
                             "issued": self.issued, "expires": self.issued + TTL,
                             "namespace": NAMESPACE})
        signature = self.answer(message)
        self.current()
        verify(self.directory, self.trusted, message, signature)
        self.current()
        if self.connected:
            require(self.connected())
        record(self.directory, nonce, message, signature, self.trusted)
        self.current()
        self.consumed = True
        return True

    def before_write(self):
        require(self.consumed)
        self.current()
        if self.connected:
            require(self.connected())
