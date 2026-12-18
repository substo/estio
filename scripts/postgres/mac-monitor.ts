import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { link, mkdir, rm, statfs } from "node:fs/promises";
import { homedir } from "node:os";
import { pipeline } from "node:stream/promises";
import { fresh, heartbeat, hour, macKey, snapshotKey, type Receipt } from "../../lib/platform-backups/policy";
import { readJson, save } from "../../lib/platform-backups/state";
import { enabledThread, postToThread } from "../health/t3";
import { sampleAllowance } from "../health/allowance";
import { reportedAllowance } from "../../lib/platform-health/subscriptions";
import { storage } from "./monitor-storage";

const dir=homedir()+"/Backups/estio/automatic";
type Store = ReturnType<typeof storage>;
async function verify(file:string, r:Receipt) {
  const hash=createHash("sha256"); let count=0;
  for await (const chunk of createReadStream(file)) { hash.update(chunk); count+=chunk.length; }
  if (count!==r.bytes || hash.digest("hex")!==r.sha256) throw Error("Invalid copy");
}
async function copy(store:Store,r:Receipt) {
  const file=dir+"/"+r.sha256+".tar.age";
  try { await verify(file,r); return; }
  catch(e) { if ((e as NodeJS.ErrnoException).code!=="ENOENT") throw e; }
  const space=await statfs(dir);
  if (space.bavail*space.bsize-r.bytes < 25*1024**3) throw Error("Local disk reserve");
  const temp=dir+"/."+randomUUID();
  try {
    await pipeline(await store.get(r.key,r.bytes), createWriteStream(temp,{flags:"wx",mode:0o600}));
    await verify(temp,r);
    await link(temp,file);
  } finally { await rm(temp,{force:true}); }
}
async function online(host:string) {
  try {
    const response=await fetch("https://"+host,{signal:AbortSignal.timeout(12000),redirect:"error",cache:"no-store"});
    if (host.startsWith("estio")) return response.ok && (await response.json()).status==="ok";
    await response.body?.cancel(); return response.ok;
  } catch { return false; }
}
async function run() {
  if(process.platform!=="darwin") throw Error("Mac only");
  await mkdir(dir,{recursive:true,mode:0o700});
  const previous=await readJson("monitor.json",dir).catch(()=>null) as {digest?:string;issues?:string;notified?:string;since?:string}|null;
  const [estio,substo]=await Promise.all([online("estio.co/api/health"),online("substo.com/")]);
  const problems:string[]=[];
  if(!estio) problems.push("Estio");
  if(!substo) problems.push("Substo");
  const thread=await enabledThread();
  const sampling=thread ? sampleAllowance() : Promise.resolve(null);
  let health:unknown;
  let store, digest:string|null=null;
  try {
    store=storage();
    const packet=JSON.parse(await (await store.get(snapshotKey,4096)).transformToString());
    const latest=heartbeat.parse(packet);
    if(fresh(latest.at,Date.now(),hour/2)) health=packet.health;
    if(!fresh(latest.at,Date.now(),hour/2)) problems.push("server monitor");
    if(latest.problems.some(k=>!["mirror","mac","review","drill"].includes(k))) problems.push("server checks");
    if(!latest.latest || !fresh(latest.latest.verifiedAt,Date.now(),14*hour)) problems.push("backup overdue");
    if(latest.latest) {
      try { await copy(store,latest.latest); digest=latest.latest.sha256; }
      catch { problems.push("encrypted copy"); }
    }
    const sample=await sampling;
    const at=Date.now();
    const allowance=reportedAllowance(sample,at,at);
    await store.put(macKey,{at:new Date(at).toISOString(),digest,...(thread?{briefs:true}:{}),...(allowance?{allowance}:{})});
    if (latest.latest && digest) await save(digest+".json",latest.latest,dir);
  } catch { problems.push("backup storage or monitor"); } finally {store?.close();}
  const issues=problems.join(", ");
  const since=previous?.issues && previous.since ? previous.since : new Date().toISOString();
  let notified=previous?.notified || "";
  // Only constant text reaches AppleScript. Never evaluate data from the network.
  if ((issues && Date.now()-Date.parse(since)>=8*60000 && notified!==issues) || (!issues && notified)) {
    const message = issues ? "Check Platform → Backups. A site, backup or monitor needs attention." : "The independent backup checks have recovered.";
    execFileSync("/usr/bin/osascript",["-e",'display notification "'+message+'" with title "Estio and Substo"'],{timeout:8000});
    notified=issues;
  }
  await save("monitor.json",{at:new Date().toISOString(),digest,issues,notified,since},dir);
  console.log("Mac check",issues||"ok");
  if (issues) process.exitCode=1;
  if(thread && health) await postToThread(thread,health,await sampling).catch(()=>console.error("T3 health summary unavailable"));
}
run().catch(()=>{console.error("Mac monitor failed");process.exitCode=1;});
