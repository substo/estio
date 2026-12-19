import { agentStatus } from "../../lib/platform-health/agent";
import { readFile, statfs } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { drill, fresh, hour, issueText, macKey, macReport, path, problemsAt, receipt, retention, snapshotKey, type Snapshot } from "../../lib/platform-backups/policy";
import { readJson, save, status, timestamp } from "../../lib/platform-backups/state";
import { withBrief } from "../health/brief";
import { reportedAllowance } from "../../lib/platform-health/subscriptions";
import { folder, loadReport } from "../../lib/platform-health/state";
import { storage } from "./monitor-storage";

const db = new PrismaClient();
async function notify(s: Snapshot) {
  const last = await readJson("delivered.json").catch(() => null) as {signature?:string; at?:string}|null;
  const signature = s.problems.slice().sort().join(",");
  if (last?.signature === signature || (!last && !signature)) return;
  const admins = await db.user.findMany({where:{authRealm:"estio",platformRole:"PLATFORM_ADMIN"},
    select:{id:true,locationRoles:{where:{location:{authRealm:"estio"}},select:{locationId:true}}}});
  const recipients = admins.flatMap(u => u.locationRoles.map(l => ({userId:u.id, locationId:l.locationId})));
  if (!recipients.length) throw Error("No recipients");
  const title = signature ? "Backup checks need attention" : "Backup checks recovered";
  const body = signature ? s.problems.map(k => issueText[k]).join(". ") : "The monitored checks have returned to normal.";
  await db.userNotification.createMany({skipDuplicates:true, data:recipients.map(r=>({
    ...r, type:"platform_backup", title, body, deepLinkUrl:path,
    id:"backup-"+createHash("sha256").update(JSON.stringify([last?.at,signature,r])).digest("hex").slice(0,32),
  }))});
  await save("delivered.json",{signature,at:s.at});
  s.lastAlert=s.at;
}

async function main() {
  const previous = await status();
  const now=Date.now();
  const disk=await statfs("/");
  const latest=await readJson("last-scheduled-success.json").then(v=>receipt.parse(v)).catch(()=>null);
  const s: Snapshot = {
    at:new Date(now).toISOString(),latest,free:disk.bavail*disk.bsize,dbBytes:0,macAt:null,problems:[],
    drill:await readJson("last-drill.json").then(v=>drill.parse(v)).catch(()=>null),
    lastFailure:await timestamp("last-failure"),lastAlert:previous.data?.lastAlert??null,
    journalActive:null,schedule:false,total:0,stored:0,review:0,reviewBytes:0,recent:[],
  };
  if (s.free < 8*1024**3) s.problems.push("disk");
  if (s.lastFailure && (!latest || s.lastFailure > latest.verifiedAt)) s.problems.push("failed");
  const failedDrill=await timestamp("drill-failure");
  if (!fresh(s.drill?.at,now,30*24*hour) || (failedDrill && (!s.drill || failedDrill > s.drill.at))) s.problems.push("drill");
  try {
    const cron=await readFile("/etc/cron.d/estio-postgres-backup","utf8");
    execFileSync("systemctl",["is-active","--quiet","cron"],{timeout:5000});
    s.schedule=/^17 2,14 \* \* \* root .*backup-offsite\.sh >/m.test(cron) &&
      /^31 4 1,15 \* \* root .*backup-offsite\.sh --drill/m.test(cron) &&
      /^\*\/5 \* \* \* \* root .*requested-backup\.sh/m.test(cron) &&
      /^47 \* \* \* \* root .*backup-offsite\.sh --check-age/m.test(cron) &&
      /^\*\/10 \* \* \* \* root .*monitor\.sh/m.test(cron);
  } catch { /* Report a missing schedule even when cron is unreachable. */ }
  if (!s.schedule) s.problems.push("schedule");
  try {
    const [row]=await db.$queryRaw<{bytes:bigint; active:boolean}[]>`SELECT pg_database_size(current_database()) AS bytes,
      EXISTS(SELECT FROM studio.studio_knowledge_erasure_installation) AS active`;
    s.dbBytes=Number(row.bytes); s.journalActive=row.active;
  } catch { s.problems.push("database"); }

  let store;
  try {
    store=storage();
    if (latest) {
      const objects=await store.list();
      if (!objects.some(o=>o.key===latest.key && o.bytes===latest.bytes)) throw Error("Object mismatch");
      const inventory=retention(objects,latest.key,Date.now());
      await save("review.json",{at:s.at,candidates:inventory.review});
      Object.assign(s,{total:inventory.total,stored:inventory.stored,recent:inventory.recent,
        review:inventory.review.length,reviewBytes:inventory.bytes});
      if (s.review) s.problems.push("review");
    }
    let briefs=false;
    try {
      const mac=macReport.parse(JSON.parse(await (await store.get(macKey,1024)).transformToString()));
      briefs=mac.briefs===true && fresh(mac.at,Date.now(),hour/2);
      s.macAt=mac.at;
      const agent=agentStatus(mac.agent,Date.parse(mac.at),Date.now());
      if (agent) await save("agent.json",agent,folder).catch(()=>{});
      const allowance=briefs && reportedAllowance(mac.allowance,Date.parse(mac.at),Date.now());
      if (allowance) await save("allowance.json",allowance,folder).catch(()=>{});
      if (latest && mac.at > latest.verifiedAt && mac.digest!==latest.sha256) s.problems.push("mirror");
    } catch { /* Absence is visible in the dashboard. */ }
    if (!fresh(s.macAt,Date.now(),hour)) s.problems.push("mac");
    s.problems=problemsAt(s,Date.now(),previous.running||previous.pending);
    const receiptData={at:s.at,latest,problems:s.problems};
    let packet=receiptData;
    if (briefs) {
      try {
        packet=withBrief(receiptData,await loadReport(),Date.now(),s.problems.filter(k=>!["mac","review"].includes(k)));
      } catch { /* Never block the encrypted backup receipt for optional diagnostics. */ }
    }
    await store.put(snapshotKey,packet);
  } catch { s.problems.push("storage"); } finally { store?.close(); }
  s.problems=problemsAt(s,Date.now(),previous.running||previous.pending);
  try { await notify(s); } catch { s.problems.push("delivery"); }
  await save("health.json",s);
  console.log("Backup checks",s.total,"scheduled archives",s.problems.join(",")||"ok");
}
main().catch(()=>{console.error("Backup monitor failed");process.exitCode=1;}).finally(()=>db.$disconnect());
