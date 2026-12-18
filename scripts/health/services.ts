import { execFileSync } from "node:child_process";
import { closeSync, readFileSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { z } from "zod";
import { read } from "../../lib/platform-health/state";
import { roles, release, service, type Service, type Sample } from "../../lib/platform-health/report";

const names = {
  blue: "estio-app-blue",
  green: "estio-app-green",
  studio: "estio-studio-worker",
  scraper: "estio-scrape-worker",
  relay: "estio-viewing-live-relay",
};
const manifest = z.object({
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  slot: z.enum(["blue", "green"]),
  at: z.string(),
});
export async function serving() {
  const m = await read(manifest, "/home/martin/.deploy-state/current-release.json");
  if (!m || realpathSync("/home/martin/estio-app") !== "/home/martin/estio-app-" + m.slot) return null;
  return release.parse({ ...m, revision: m.revision.slice(0, 8), at: Date.parse(m.at) });
}
export const cursors = z.record(z.string(), z.object({ inode: z.number(), size: z.number() }));
type Positions = z.infer<typeof cursors>;
export function tail(path: string, old: Positions, next: Positions) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const { size, ino: inode } = fstatSync(fd);
    const before = old[path];
    const start = !before ? size : before.inode === inode && before.size <= size ? before.size : 0;
    const bytes = Math.min(131072, size - start);
    const b = Buffer.alloc(bytes);
    const length = readSync(fd, b, 0, bytes, size - bytes);
    next[path] = { inode, size };
    return {
      text: b.toString("utf8", 0, length),
      gap: !before || start + length !== size || inode !== before.inode,
    };
  } finally {
    closeSync(fd);
  }
}
export function classify(text: string) {
  const readings = [
    ...text.matchAll(/\[process\] pid=\d+ uptimeS=\d+ rssMb=(\d+) heapMb=(\d+)\/\d+ loopLagP99Ms=(\d+)/g),
  ];
  const last = readings.at(-1);
  return {
    peak: readings.length ? Math.max(...readings.map((x) => Number(x[2]))) : null,
    heap: last ? Number(last[2]) : null,
    rss: last ? Number(last[1]) : null,
    lag: last ? Number(last[3]) : null,
    exhausted: text.match(/FATAL ERROR:.*(?:heap limit|heap out of memory)/gi)?.length ?? 0,
    errors:
      text.match(
        /\[process\] (?:uncaughtException|unhandledRejection)|\[health-error\] (?:estio|substo|other) |^\s*(?:Error|TypeError|RangeError|PrismaClient\w*Error):/gm,
      )?.length ?? 0,
    estio: text.match(/\[health-error\] estio /g)?.length ?? 0,
    substo: text.match(/\[health-error\] substo /g)?.length ?? 0,
  };
}
export function changes(old: Service | undefined, since: number, restarts: number, releaseAt: number | undefined) {
  const changed = !!old && since > old.since;
  const planned =
    changed && !!releaseAt && since >= releaseAt - 10 * 60000 && since <= releaseAt + 3 * 60000 && restarts === 0;
  return { planned, crashes: !old || planned ? 0 : Math.max(changed ? 1 : 0, restarts - old.restarts) };
}
export function services(previous: Sample | null, live: Sample["release"], old: Positions) {
  const next: Positions = {};
  // PM2 CLI starts a daemon if none exists. Refuse missing daemon state.
  const home = "/root/.pm2";
  const pid = Number(readFileSync(home + "/pm2.pid", "utf8"));
  if (!Number.isSafeInteger(pid) || pid <= 1) throw Error();
  process.kill(pid, 0);
  const list = JSON.parse(
    execFileSync("/usr/bin/pm2", ["jlist"], {
      encoding: "utf8",
      timeout: 3500,
      maxBuffer: 8 * 1024 ** 2,
      env: { NODE_ENV: "production", HOME: "/root", PATH: "/usr/local/bin:/usr/bin:/bin", PM2_HOME: home },
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  let estioErrors = 0,
    substoErrors = 0,
    truncated = false;
  const services = roles.map((role) => {
    const name = names[role],
      p = list.find((v: { name: string }) => v.name === name)?.pm2_env;
    const prior = previous?.services?.find((v) => v.role === role);
    const since = p?.pm_uptime ?? 0,
      restarts = p?.restart_time ?? 0;
    let incomplete = false;
    const text = ["out", "error"]
      .map((stream) => {
        try {
          const part = tail(home + "/logs/" + name + "-" + stream + ".log", old, next);
          incomplete ||= part.gap;
          return part.text;
        } catch {
          incomplete = true;
          return "";
        }
      })
      .join("\n");
    const counts = classify(text);
    estioErrors += counts.estio;
    substoErrors += counts.substo;
    if (p && incomplete) truncated = true;
    return service.parse({
      role,
      since,
      online: p?.status === "online",
      restarts,
      incomplete,
      ...counts,
      ...changes(prior, since, restarts, live?.at),
    });
  });
  return { next, metrics: { services, estioErrors, substoErrors, truncated } };
}
