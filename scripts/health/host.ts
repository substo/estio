import { readFileSync, statfsSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { connect } from "node:net";
import { z } from "zod";
import { host } from "../../lib/platform-health/report";

export const ticks = z.object({ busy: z.number(), total: z.number(), kills: z.number(), boot: z.string().uuid() });
export function machine(previous: z.infer<typeof ticks> | null) {
  const proc = (file: string) => readFileSync("/proc/" + file, "utf8");
  const times = proc("stat").split("\n")[0].trim().split(/\s+/).slice(1, 9).map(Number);
  const total = times.reduce((a, b) => a + b, 0);
  const next = ticks.parse({
    total,
    busy: total - times[3] - times[4],
    boot: proc("sys/kernel/random/boot_id").trim(),
    kills: Number(proc("vmstat").match(/^oom_kill (\d+)/m)?.[1]),
  });
  const old = previous?.boot === next.boot && previous.total < total ? previous : null;
  const mem = Object.fromEntries(
    [...proc("meminfo").matchAll(/^(\w+):\s+(\d+) kB/gm)].map((m) => [m[1], Number(m[2]) * 1024]),
  );
  const disk = statfsSync("/");
  return {
    next,
    host: host.parse({
      cpu: old
        ? Math.max(0, Math.min(100, Math.round((100 * (next.busy - old.busy)) / (total - old.total))))
        : null,
      oom: old ? Math.max(0, next.kills - old.kills) : null,
      cores: cpus().length,
      load: loadavg()[0],
      memory: mem.MemTotal,
      available: mem.MemAvailable,
      swap: mem.SwapTotal,
      swapped: mem.SwapTotal - mem.SwapFree,
      disk: disk.blocks * disk.bsize,
      free: disk.bavail * disk.bsize,
    }),
  };
}
export function redis() {
  return new Promise<boolean>((resolve) => {
    const socket = connect(6379, "127.0.0.1", () => socket.write("PING\r\n"));
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1500, () => done(false));
    socket
      .once("error", () => done(false))
      .once("end", () => done(false))
      .once("data", (v) => done(v.toString() === "+PONG\r\n"));
  });
}
export async function online(site: "estio" | "substo") {
  try {
    const r = await fetch(site === "estio" ? "https://estio.co/api/health" : "https://substo.com/", {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (site === "estio" && r.ok && Number(r.headers.get("content-length")) <= 2048) {
      const reader = r.body?.getReader();
      if (!reader) return false;
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 2048) {
          await reader.cancel();
          return false;
        }
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString()).status === "ok";
    }
    await r.body?.cancel();
    return site === "substo" && r.ok && !!r.headers.get("content-type")?.includes("text/html");
  } catch {
    return false;
  }
}
