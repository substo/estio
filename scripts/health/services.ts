import { execFileSync } from "node:child_process";
import { closeSync, readFileSync, constants, statSync, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { z } from "zod";
import { expectedStart } from "./rollout";
import { memory } from "./memory";
import { read } from "../../lib/platform-health/state";
import { fresh, roles, release, service, type Service, type Sample } from "../../lib/platform-health/report";

const names = {
  blue: "estio-app-blue",
  green: "estio-app-green",
  studio: "estio-studio-worker",
  scraper: "estio-scrape-worker",
  relay: "estio-viewing-live-relay",
  "crm-blue": "estio-crm-blue",
  "crm-green": "estio-crm-green",
};
const manifest = z.object({
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  slot: z.enum(["blue", "green"]),
  at: z.string(),
});
const leaseHint = z.object({ heartbeatAt: z.number().positive(), expectedRevision: manifest.shape.revision });
export function releaseObservation(
  m: z.infer<typeof manifest>,
  path: string,
  hint: z.infer<typeof leaseHint> | null,
  now: number,
) {
  const linked =
    path === "/home/martin/estio-app-blue" ? "blue" : path === "/home/martin/estio-app-green" ? "green" : null;
  if (!linked) return null;
  const revision = m.revision.slice(0, 8);
  if (linked === m.slot) return { release: release.parse({ ...m, revision, at: Date.parse(m.at) }) };
  // A heartbeat is diagnostic evidence only. Never return lease tokens or infer a successful publication.
  return {
    release: null,
    switching: {
      published: m.slot,
      linked,
      revision,
      leaseFresh: hint?.expectedRevision === m.revision && fresh(hint.heartbeatAt * 1000, now, 30000),
    } as NonNullable<Sample["switching"]>,
  };
}
export async function serving() {
  const m = await read(manifest, "/home/martin/.deploy-state/current-release.json");
  if (!m) return null;
  const path = realpathSync("/home/martin/estio-app");
  const hint = path.endsWith("-" + m.slot) ? null : await read(leaseHint, "/home/martin/.deploy-state/lease.json");
  return releaseObservation(m, path, hint, Date.now());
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
  let forwardLoops = 0, forwardBusy = 0;
  for (const [, loops, busy] of text.matchAll(/\[action-guard\] loops=(\d{1,9}) busy=(\d{1,9})\b/g)) {
    forwardLoops += Number(loops);
    forwardBusy += Number(busy);
  }
  const forwardTimeouts = text.match(/failed to forward action response TypeError: fetch failed[^\r\n]*(?:\r?\n[^\r\n]*){0,6}UND_ERR_HEADERS_TIMEOUT/g)?.length ?? 0;
  return {
    ...(forwardLoops ? { forwardLoops } : {}),
    ...(forwardBusy ? { forwardBusy } : {}),
    ...(forwardTimeouts ? { forwardTimeouts } : {}),
    ...memory(text),
    exhausted: text.match(/FATAL ERROR:.*(?:heap limit|heap out of memory)/gi)?.length ?? 0,
    errors: Number(!!(forwardLoops || forwardBusy || forwardTimeouts)) + (
      text.match(
        /\[process\] (?:uncaughtException|unhandledRejection)|\[health-error\] (?:estio|substo|other) |^\s*(?:Error|TypeError|RangeError|PrismaClient\w*Error):/gm,
      )?.length ?? 0),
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
export function slotPhase(slot: string, online: boolean, live: Sample["release"], drainingFor?: string): Service["phase"] {
  if (!live) return "unknown";
  if (slot === live.slot) return "serving";
  if (!online) return "inactive";
  if (live.revision === drainingFor) return "draining";
  return "candidate";
}

function slotDetails(role: string, live: Sample["release"], pid: number, online: boolean) {
  const slot = role.replace(/^crm-/, "");
  if (slot !== "blue" && slot !== "green") return {};
  const root = "/home/martin/estio-app-" + slot + "/.next/";
  let drainingFor;
  try {
    drainingFor = readFileSync(root + "estio-draining", "utf8").trim().slice(0, 8);
  } catch { /* No published drain marker. */ }
  const phase = slotPhase(slot, online, live, drainingFor);
  if (!role.startsWith("crm-") || !online) return { phase };
  let queueState: Service["queueState"] = "unknown";
  try {
    const file = root + "crm-state";
    const value = readFileSync(file, "utf8").trim();
    if (fresh(statSync(file).mtimeMs, Date.now(), 15000)) {
      if (value === pid + " active") queueState = "active";
      if (value === pid + " paused") {
        queueState = statSync(root + "legacy-crm", {throwIfNoEntry:false}) && live &&
          fresh(live.at, Date.now(), 20 * 60000) ? "handover" : "paused";
      }
    }
  } catch { /* Unknown readiness must not count as active. */ }
  return { phase, queueState };
}

export function services(previous: Sample | null, live: Sample["release"], old: Positions, rollout?: Sample["rollout"], now = Date.now()) {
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
      entry = list.find((v: { name: string }) => v.name === name),
      p = entry?.pm2_env;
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
    const delta = rollout
      ? changes(prior, since, restarts, expectedStart(rollout,role,since,now) ? since : undefined)
      : changes(prior, since, restarts, live?.at);
    const revision = p?.ESTIO_WEB_REVISION;
    return service.parse({
      ...slotDetails(role, live, entry?.pid, p?.status === "online"),
      ...(typeof revision === "string" && /^[a-f0-9]{40}$/.test(revision) ? {processRevision: revision.slice(0, 8)} : {}),
      ...(delta.crashes && Number.isInteger(p?.exit_code) ? { exitCode: p.exit_code } : {}),
      role,
      since,
      online: p?.status === "online",
      restarts,
      incomplete,
      ...counts,
      ...delta,
    });
  });
  return { next, metrics: { services, estioErrors, substoErrors, truncated } };
}
