import { readRollout } from "./rollout";
import { summarize } from "./brief";
import { phoneOwner } from "./phone";
import { mailOwner } from "./owner";
import { publish } from "./heartbeat";
import { createHash } from "node:crypto";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import {
  actions,
  advance,
  fresh,
  issues,
  sample,
  type Issue,
  type Report,
} from "../../lib/platform-health/report";
import { mediaReport, mediaProblem } from "../../lib/platform-health/evidence";
import { folder, loadReport, read } from "../../lib/platform-health/state";
import { save, status } from "../../lib/platform-backups/state";
import { problemsAt } from "../../lib/platform-backups/policy";
import { baseline, postgres, runtimeQuery } from "./postgres";
import { checkSites } from "./probe";
import { machine, redis, ticks } from "./host";
import { cursors, services, serving } from "./services";

const previous = z.object({ at: z.number(), ticks: ticks.nullable(), pg: baseline.nullable(), logs: cursors });
const alert = z.object({ signature: z.string().max(512), at: z.number() });
async function notify(report: Report, keys: Issue[]) {
  const last = await read(alert, folder + "/inbox.json");
  const signature = [...keys].sort().join(",");
  if (signature === (last?.signature ?? "")) return;
  const db = new PrismaClient();
  try {
    const admins = await db.user.findMany({
      where: { authRealm: "estio", platformRole: "PLATFORM_ADMIN" },
      select: {
        id: true,
        locationRoles: { where: { location: { authRealm: "estio" } }, select: { locationId: true } },
      },
    });
    const users = admins.flatMap((a) => a.locationRoles.map((l) => ({ userId: a.id, locationId: l.locationId })));
    if (!users.length) throw Error();
    await db.userNotification.createMany({
      skipDuplicates: true,
      data: users.map((user) => ({
        ...user,
        type: "platform_health",
        deepLinkUrl: "/admin/platform/health",
        id:
          "health-" +
          createHash("sha256")
            .update(JSON.stringify([user, signature, last?.at]))
            .digest("hex")
            .slice(0, 32),
        title: signature ? "System Health needs attention" : "System Health recovered",
        body: keys.map((k) => actions[k]).join(" ") || "The monitored checks have returned to normal.",
      })),
    });
    await save("inbox.json", { signature, at: report.latest.at }, folder);
    report.delivered = report.latest.at;
  } finally {
    await db.$disconnect();
  }
}
function safe<T>(fn: () => T) {
  try {
    return fn();
  } catch {
    return null;
  }
}
export async function collect(verified: boolean) {
  const at = Date.now();
  const [last, base, observation, media, backup, sites, cache, rollout] = await Promise.all([
    loadReport(),
    read(previous, folder + "/baseline.json", 131072),
    serving().catch(() => null),
    read(mediaReport, folder + "/inventory.json"),
    status(),
    checkSites(),
    redis(),
    readRollout(at).catch(()=>undefined),
  ]);
  const release = observation?.release ?? null;
  const recent = fresh(base?.at, at) ? base : null;
  const system = safe(() => machine(recent?.ticks ?? null));
  const pg = verified ? safe(() => postgres(runtimeQuery(), recent?.pg ?? null)) : null;
  const processes = safe(() => services(last?.latest ?? null, release, base?.logs ?? {}, rollout, at));
  const s = sample.parse({
    at,
    release,
    rollout,
    switching: observation?.switching,
    host: system?.host ?? null,
    db: pg?.db ?? null,
    redis: cache,
    estio: sites.estio,
    substo: sites.substo,
    ...(processes?.metrics ?? { services: null, estioErrors: 0, substoErrors: 0, truncated: true }),
  });
  const inventoryDue = media !== null || (last?.points[0]?.at ?? at) <= at - 15 * 60000;
  const backupProblems = problemsAt(backup.data, at, backup.running ?? backup.pending).filter(
    (k) => !["mac", "review"].includes(k),
  );
  const keys = issues(s, last?.latest ?? null, inventoryDue && mediaProblem(media, at), backupProblems.length > 0);
  const report = advance(last, s, keys, sites.failures);
  const write = async () => {
    report.duration = Date.now() - at;
    await save("report.json", report, folder);
  };
  await write();
  await save(
    "baseline.json",
    { at, ticks: system?.next ?? null, pg: pg?.next ?? null, logs: processes?.next ?? base?.logs ?? {} },
    folder,
  );
  await publish(at, keys).catch(() => console.error("Heartbeat unavailable"));
  // Publish before attempting DB-dependent delivery. A blocked inbox cannot hide an outage.
  if (verified && pg) {
    try {
      await notify(report, keys);
    } catch {
      report.notifyFailed = true;
    }
  } else report.notifyFailed = true;
  await write();
  if (verified && pg) {
    await mailOwner(keys, () => summarize(report, backupProblems)).catch(() =>
      console.error("Gmail status unavailable"),
    );
    await phoneOwner(keys).catch(() => console.error("Phone settings unavailable"));
  }
}
