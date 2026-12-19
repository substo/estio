import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, lstat, mkdtemp, rm, statfs } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { OwnerBrowser } from "./interactive-chromium";
import { openBrowserBridge, relaySocket } from "./interactive-bridge";
import { MAX_IPC_LINE, readIpc, type WorkerInit } from "./interactive-ipc";
import { INTERACTIVE_MAX_FRAME, INTERACTIVE_MAX_SECONDS } from "./interactive-protocol";

const PODMAN = "/usr/bin/podman";
const SECCOMP = "/etc/estio/trends-browser-seccomp.json";
const TMPFS_MAGIC = 0x01021994;
const RPC_TIMEOUT = 5000;

interface Launch extends WorkerInit {
  proxyPort: number;
  checkRoute(): Promise<void>;
  signal: AbortSignal;
}

export function isolatedBrowserArgs(name: string, directory: string, image: string) {
  return [
    "--remote=false", "run", "--rm", "--interactive", "--pull=never", "--name", name,
    "--network=none", "--pid=private", "--ipc=private", "--uts=private", "--userns=keep-id",
    "--read-only", "--read-only-tmpfs=false", "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777",
    "--shm-size=96m", "--cap-drop=ALL", "--security-opt=no-new-privileges", `--security-opt=seccomp=${SECCOMP}`,
    "--log-driver=none", "--ulimit=core=0:0", "--memory=1g", "--cpus=1.5", "--pids-limit=160", "--stop-timeout=1",
    `--timeout=${INTERACTIVE_MAX_SECONDS}`, "--http-proxy=false",
    "--mount", `type=bind,source=${directory},target=/relay,ro`,
    image,
  ];
}

const reply = z.union([
  z.object({ ready: z.literal(true) }).strict(),
  z.object({ frame: z.string().min(1).max(MAX_IPC_LINE - 32) }).strict(),
  z.object({ url: z.string().max(2048).nullable() }).strict(),
  z.object({ applied: z.literal(true) }).strict(),
]);
function podmanEnv() {
  const { HOME, PATH, XDG_RUNTIME_DIR, XDG_CONFIG_HOME, XDG_DATA_HOME } = process.env;
  return { NODE_ENV: "production" as const, HOME, PATH, XDG_RUNTIME_DIR, XDG_CONFIG_HOME, XDG_DATA_HOME };
}

export function createInteractiveLinux(env = process.env) {
  const image = () => /^sha256:[a-f0-9]{64}$/.test(env.STUDIO_TRENDS_INTERACTIVE_BROWSER_IMAGE ?? "")
    ? env.STUDIO_TRENDS_INTERACTIVE_BROWSER_IMAGE! : null;
  const configured = () => process.platform === "linux" && Boolean(process.getuid?.()) && Boolean(image());

  return {
    configured,
    async launch({ platform, suffixes, requests, viewport, proxyPort, checkRoute, signal }: Launch): Promise<OwnerBrowser> {
      const pinned = image();
      if (!configured() || !pinned || (await statfs("/dev/shm")).type !== TMPFS_MAGIC) throw new Error("Isolation unavailable");
      await access(PODMAN);
      const seccomp = await lstat(SECCOMP);
      if (!seccomp.isFile() || seccomp.uid !== 0 || (seccomp.mode & 0o022)) throw new Error("Isolation unavailable");
      signal.throwIfAborted();

      const stopped = new AbortController();
      const active = AbortSignal.any([signal, stopped.signal]);
      const directory = await mkdtemp("/dev/shm/estio-trends-");
      const name = `estio-trends-${randomUUID()}`;
      let worker: ChildProcessWithoutNullStreams | undefined;
      let closing: Promise<void> | undefined;
      const close = () => closing ??= (async () => {
        stopped.abort();
        signal.removeEventListener("abort", onAbort);
        if (worker) {
          worker.stdin.destroy();
          worker.kill("SIGTERM");
          await new Promise<void>(resolve => {
            execFile(PODMAN, ["--remote=false", "rm", "--force", "--time=0", name], { env: podmanEnv(), timeout: 3000 }, () => resolve());
          });
          worker.kill("SIGKILL");
          worker.stdout.destroy();
          worker.stderr.destroy();
        }
        await rm(directory, { recursive: true, force: true });
      })();
      function onAbort() { void close().catch(() => undefined); }

      try {
        signal.addEventListener("abort", onAbort, { once: true });
        active.throwIfAborted();
        await openBrowserBridge({ path: join(directory, "socks") }, async () => {
          await checkRoute();
          active.throwIfAborted();
          return relaySocket(proxyPort);
        }, active);
        active.throwIfAborted();
        const child = spawn(PODMAN, isolatedBrowserArgs(name, directory, pinned), { env: podmanEnv() });
        worker = child;
        const closed = new Promise<void>(resolve => {
          child.once("close", () => { resolve(); onAbort(); });
          child.once("error", () => { resolve(); onAbort(); });
        });
        child.stdin.on("error", onAbort);
        // Diagnostics may name a provider URL. Drain them without storing or forwarding them.
        child.stderr.resume();
        const responses = readIpc(child.stdout, MAX_IPC_LINE);
        async function exchange(command: object, timeout = RPC_TIMEOUT) {
          const deadline = AbortSignal.any([active, AbortSignal.timeout(timeout)]);
          deadline.throwIfAborted();
          let abort!: () => void;
          const interrupted = new Promise<never>((_, reject) => {
            abort = () => reject(new Error("Browser channel closed"));
            deadline.addEventListener("abort", abort, { once: true });
          });
          try {
            child.stdin.write(JSON.stringify(command) + "\n");
            const response = await Promise.race([responses.next(), interrupted]);
            deadline.throwIfAborted();
            return reply.parse(response.value);
          } catch {
            onAbort();
            throw new Error("Browser channel closed");
          } finally {
            deadline.removeEventListener("abort", abort);
          }
        }
        const ready = await exchange({ platform, suffixes, requests, viewport }, 25_000);
        if (!("ready" in ready)) throw new Error("Browser channel unavailable");

        return {
          async frame() {
            const response = await exchange({ action: "frame" });
            if (!("frame" in response)) throw new Error("Display unavailable");
            const frame = Buffer.from(response.frame, "base64");
            if (frame.length < 4 || frame.length > INTERACTIVE_MAX_FRAME || frame[0] !== 0xff || frame[1] !== 0xd8) throw new Error("Invalid display");
            return frame;
          },
          async input(input) {
            if (!("applied" in await exchange({ action: "input", input }))) throw new Error("Input unavailable");
          },
          async currentUrl() {
            const response = await exchange({ action: "url" });
            if (!("url" in response)) throw new Error("Link unavailable");
            return response.url;
          },
          closed,
          close,
        };
      } catch {
        await close();
        throw new Error("Isolation unavailable");
      }
    },
  };
}
