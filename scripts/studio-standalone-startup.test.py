"""Start the real Studio entrypoints with isolated configuration and no providers."""

import json
import os
from pathlib import Path
from queue import Empty, Queue
import shutil
import signal
import subprocess
import tempfile
from threading import Thread
import time
import unittest


ROOT = Path(__file__).resolve().parents[1]
TIMEOUT = 15
PRELOAD = """
const net = require("node:net");
const path = require("node:path");
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options, host] = Array.isArray(args[0]) ? args[0] : args;
  const destination = typeof options === "object" ? options.host : host;
  const socket = typeof options === "string" ? options : options?.path;
  const fixturePipe = socket && path.dirname(socket).startsWith(process.env.TMPDIR + path.sep) &&
    path.extname(socket) === ".pipe";
  if (destination !== "127.0.0.1" && !fixturePipe) throw new Error("Non-fixture connection blocked");
  return connect.apply(this, args);
};
if (process.argv[1]?.endsWith("/scripts/studio-worker.ts")) {
  console.log(JSON.stringify({ fixtureWorkerPid: process.pid }));
}
"""


class StudioStandaloneStartup(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory(prefix="studio-startup-")
        self.addCleanup(fixture.cleanup)
        self.root = Path(fixture.name)
        for name in ("package.json", "tsconfig.json", "node_modules"):
            (self.root / name).symlink_to(ROOT / name)
        # Copy the entrypoints unchanged and use the real project imports.
        (self.root / "scripts").mkdir()
        for name in ("studio-worker.ts", "studio-companion.ts"):
            shutil.copyfile(ROOT / "scripts" / name, self.root / "scripts" / name)
        (self.root / "lib").symlink_to(ROOT / "lib")
        preload = self.root / "network.cjs"
        preload.write_text(PRELOAD)
        node = shutil.which("node")
        npm = shutil.which("npm")
        self.assertIsNotNone(node)
        self.assertIsNotNone(npm)
        self.env = {
            "PATH": os.pathsep.join((str(Path(node).parent), str(Path(npm).parent), "/usr/bin", "/bin")),
            "HOME": str(self.root),
            "TMPDIR": str(self.root),
            "NPM_CONFIG_USERCONFIG": str(self.root / "user.npmrc"),
            "NPM_CONFIG_GLOBALCONFIG": str(self.root / "global.npmrc"),
            "NODE_OPTIONS": f'--require "{preload}"',
            "NODE_ENV": "production",
            "DATABASE_URL": "postgresql://fixture@127.0.0.1:1/fixture",
        }

    def launch(self, args, **env):
        process = subprocess.Popen(
            args, cwd=self.root, env={**self.env, **env}, start_new_session=True,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )

        def cleanup():
            try:
                os.kill(-process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait(timeout=5)
            process.stdout.close()

        self.addCleanup(cleanup)
        return process

    def assert_group_exited(self, process):
        with self.assertRaises(ProcessLookupError):
            os.kill(-process.pid, 0)

    def test_hosted_worker(self):
        process = self.launch(
            ["npm", "run", "start:studio-worker"],
            PROCESS_ROLE="studio-worker", STUDIO_WORKER_INSTANCE="startup-fixture",
        )
        lines = Queue()

        def read_output():
            for line in process.stdout:
                lines.put(line)
            lines.put(None)

        reader = Thread(target=read_output, daemon=True)
        reader.start()
        events = []
        worker_pid = None
        output = []
        deadline = time.monotonic() + TIMEOUT
        while True:
            try:
                line = lines.get(timeout=max(0, deadline - time.monotonic()))
            except Empty:
                self.fail(f"Worker did not become ready: {''.join(output)[-1800:]}")
            self.assertIsNotNone(line, f"Worker exited before startup: {''.join(output)[-1800:]}")
            output.append(line)
            if line.startswith("{"):
                message = json.loads(line)
                worker_pid = message.get("fixtureWorkerPid", worker_pid)
                if message.get("service") == "studio-worker":
                    events.append(message["event"])
                    if message["event"] == "studio_not_configured":
                        break

        self.assertIsNotNone(worker_pid)
        self.assertEqual(os.getpgid(worker_pid), process.pid)
        os.kill(worker_pid, signal.SIGTERM)
        exit_code = process.wait(timeout=TIMEOUT)
        reader.join(timeout=5)
        self.assertFalse(reader.is_alive())
        while (line := lines.get_nowait()) is not None:
            output.append(line)
            if line.startswith('{"at":'):
                message = json.loads(line)
                self.assertEqual(message["signal"], "SIGTERM")
                events.append(message["event"])
        self.assertEqual(exit_code, 0, "".join(output)[-1800:])
        self.assertEqual(events, ["studio_not_configured", "shutdown_requested"])
        self.assert_group_exited(process)

    def test_companion_imports(self):
        # Invalid arguments exit after loading the entrypoint, before discovery,
        # pairing, provider checks, or any device state access.
        process = self.launch(["node", "--import", "tsx", "scripts/studio-companion.ts", "invalid"])
        output, _ = process.communicate(timeout=TIMEOUT)
        self.assertEqual(process.returncode, 1)
        self.assertIn("Usage: npm run start:studio-companion", output)
        self.assert_group_exited(process)


if __name__ == "__main__":
    unittest.main()
