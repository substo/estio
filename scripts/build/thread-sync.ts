import {type WorkRelease} from "./work-release";
import {canQueue,type ReleaseCandidate} from "../../lib/build/work-release";
import {queueClear} from "./deployment-queue";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {z} from "zod";
import {historyPage,inventoryItem,syncJob,type AppTarget,type SyncJob,type InventoryItem} from "../../lib/build/thread-sync";
import type {RelayRequest} from "../../lib/build/owner-chat-protocol";
import {readPrivateJson} from "../../lib/build/worker-storage";
import {taskBranch} from "../../lib/build/chat-task";
import {externalRoot,launchId} from "../../lib/build/thread-identity";

type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Config={workRelease?:WorkRelease;directory:string;projectId:string;checkout:string;settle?:(id:string)=>Promise<void>;reopen?:(id:string)=>Promise<void>};
const row=z.object({projectId:z.string(),threadId:z.string(),parentThreadId:z.string().nullable()}).passthrough();
type Row=z.infer<typeof row>;
const page=z.object({projectId:z.string(),threads:z.array(row).max(100),nextCursor:z.number().int().positive().nullable(),total:z.number().optional()});
function check(ok:unknown):asserts ok {if(!ok) throw Error("T3 status changed");}

function item(t:Row,target?:AppTarget):InventoryItem|undefined {
  if(t.parentThreadId!==null || t.readOnly || t.archived || typeof t.title!=="string") return;
  if(target) {
    if(t.threadId!==target.thread || t.createdBy!=="agent" || t.creationSource!=="mcp") return;
  } else {
    if(!externalRoot(t,t.threadId)) return;
  }
  const state=t.pinned!==false || t.snoozed!==false ? "protected" :
    t.waitingForInput ? "waiting" : t.activeRunId || t.pendingRequestCount || t.queuedMessageCount || t.waitingForInput!==false || t.blockedOnThreadWait!==false ||
      !Array.isArray(t.pendingBackgroundTasks) || t.pendingBackgroundTasks.length ? "busy" :
    t.status==="completed" ? "finished" : t.status==="failed" ? "failed" : "busy";
  const parsed=inventoryItem.safeParse({id:target?.id??t.threadId,source:target?"app":"external",
    title:t.title.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,320),updated:t.updatedAt,settled:t.settled,state,
    version:createHash("sha256").update(JSON.stringify([t.projectId,t.threadId,t.latestRunId,t.status,t.updatedAt,t.settled,state])).digest("hex")});
  return parsed.success?parsed.data:undefined;
}

export async function scanThreads(config:Config,job:SyncJob,call:Call) {
  const targets=new Map(job.apps.map(a=>[a.thread,a]));
  const known=new Set(job.tracked);
  const items:InventoryItem[]=[], recent:InventoryItem[]=[];
  const seen=new Set<string>();
  let cursor:number|null=0;
  for(let i=0;i<20 && cursor!==null;i++){
    const data:z.infer<typeof page>=page.parse(await call("t3_thread_list",{projectId:config.projectId,cursor,limit:100}));
    check(data.projectId===config.projectId);
    for(const t of data.threads){
      if(t.projectId!==config.projectId || seen.has(t.threadId)) continue;
      seen.add(t.threadId);
      const entry=item(t,targets.get(t.threadId));
      if(!entry) continue;
      if(entry.source==="app" || known.has(entry.id)) items.push(entry);
      else if(!entry.settled && recent.length<100-targets.size-known.size) recent.push(entry);
    }
    if(data.nextCursor!==null) check(data.nextCursor>cursor);
    cursor=data.nextCursor;
    if(items.length===targets.size+known.size && recent.length===100-targets.size-known.size) break;
  }
  return [...items,...recent];
}

// One bounded page per idle scan. Never include chat transcripts, app-launched
// tasks, children, archived records or protected work in historical discovery.
export async function scanHistory(projectId:string,cursor:number,call:Call) {
  const data=page.parse(await call("t3_thread_list",{projectId,cursor,limit:100}));
  check(data.projectId===projectId);
  const roots=new Map<string,{id:string;updated:string}>();
  const reopened=new Map<string,{id:string;updated:string}>();
  for(const t of data.threads) {
    // The list can omit archived and pendingRequestCount. The detail read
    // verifies both before this candidate can receive an analysis ticket.
    if(t.projectId!==projectId || t.archived) continue;
    const entry=item(t);
    if(!entry) continue;
    if(!entry.settled) reopened.set(entry.id,{id:entry.id,updated:entry.updated});
    else if(t.status==="completed" && !t.pinned && t.snoozed===false && !t.activeRunId && !t.pendingRequestCount &&
      !t.queuedMessageCount && !t.waitingForInput && !t.blockedOnThreadWait &&
      (!t.pendingBackgroundTasks || z.tuple([]).safeParse(t.pendingBackgroundTasks).success))
      roots.set(entry.id,{id:entry.id,updated:entry.updated});
  }
  return historyPage.parse({cursor,next:data.nextCursor,scanned:data.threads.length,roots:Array.from(roots.values()),reopened:Array.from(reopened.values())});
}

// A settled review is not an active dependency. Do not organize any child.
// Block incomplete, protected or active families, including nested work.
async function finishedFamily(rows:Row[],id:string,call:Call){
  const family=new Set([id]);
  for(let n=0;n<rows.length;n++){
    const children=rows.filter(t=>t.parentThreadId && family.has(t.parentThreadId) && !family.has(t.threadId));
    if(!children.length) return;
    for(const child of children){
      check(child.relationshipToParent==="subagent" && child.settled===true &&
        child.pinned===false && child.snoozed===false && child.waitingForInput===false &&
        !child.activeRunId && child.blockedOnThreadWait===false && !child.pendingRequestCount && !child.queuedMessageCount &&
        Array.isArray(child.pendingBackgroundTasks) && !child.pendingBackgroundTasks.length);
      if(child.status==="idle"){
        // T3 represents a settled native subagent with no T3 runs as idle.
        // The list alone omits run count, active run and pending requests.
        const {thread:t}=z.object({thread:row}).parse(await call("t3_thread_read",{
          threadId:child.threadId,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1
        }));
        check(!child.latestRunId && t.threadId===child.threadId && t.projectId===child.projectId &&
          t.parentThreadId===child.parentThreadId && t.relationshipToParent==="subagent" &&
          t.updatedAt===child.updatedAt && t.settled===true && t.status==="idle" && t.archived===false &&
          t.runCount===0 && t.latestRunId===null && t.activeRunId===null && t.pendingRequestCount===0 &&
          t.snoozed===false && !t.pinned && !t.waitingForInput && !t.queuedMessageCount && !t.blockedOnThreadWait &&
          (!t.pendingBackgroundTasks || z.tuple([]).safeParse(t.pendingBackgroundTasks).success));
      } else check(child.status==="completed");
      family.add(child.threadId);
    }
  }
}

// Organization never starts a run. Revalidate the exact idle root.
async function idle(config:Config,cmd:NonNullable<SyncJob["instruction"]>,call:Call) {
  const a=cmd.target,id=a?.thread??cmd.item.id;
  const independent=!a && (!!cmd.independent || launchId.safeParse(id).success);
  check(independent ? cmd.independent && cmd.operation!=="reopen" && !cmd.replacement : !cmd.independent);
  const family:Row[]=[];
  check((cmd.item.source==="app")===!!a && (!a || a.id===cmd.item.id));
  const seen=new Set<string>();
  let cursor:number|null=0,found:Row|undefined,total:number|undefined;
  for(let i=0;i<20 && cursor!==null;i++){
    const data:z.infer<typeof page>=page.parse(await call("t3_thread_list",{projectId:config.projectId,cursor,limit:100,includeSubagents:true}));
    if(!i) total=data.total;
    check(data.projectId===config.projectId && data.total===total);
    for(const r of data.threads) {
      check(!seen.has(r.threadId) && r.projectId===config.projectId && (independent || r.parentThreadId!==id));
      if(independent && r.parentThreadId) family.push(r);
      seen.add(r.threadId);
      if(r.threadId===id) found=r;
    }
    if(data.nextCursor!==null) check(data.nextCursor>cursor);
    cursor=data.nextCursor;
  }
  check(cursor===null && (total===undefined || total===seen.size) && found);
  if(independent){
    check(total===seen.size && externalRoot(found,id)?.environment===cmd.independent);
    await finishedFamily(family,id,call);
  }
  const current=item(found,a);
  check(current?.state==="finished" && typeof found.latestRunId==="string");
  const {thread:t}=z.object({thread:row}).parse(await call("t3_thread_read",{threadId:id,view:"messages",limit:1,runLimit:1,maxCharsPerItem:1}));
  check(t.threadId===id && t.projectId===config.projectId && t.parentThreadId===null && t.createdBy===found.createdBy &&
    t.latestRunId===found.latestRunId && t.updatedAt===found.updatedAt && t.settled===current.settled && t.status==="completed" &&
    t.activeRunId===null && t.archived===false && t.snoozed===false && !t.pinned && !t.readOnly && !t.waitingForInput &&
    t.pendingRequestCount===0 && !t.queuedMessageCount && !t.blockedOnThreadWait &&
    (!t.pendingBackgroundTasks || z.tuple([]).safeParse(t.pendingBackgroundTasks).success));
  if(independent) check(externalRoot(t,id)?.environment===cmd.independent && t.title===found.title);
  if(a){
    const local=z.object({thread:z.string(),run:z.string(),count:z.number(),task:z.boolean().optional(),branch:z.string(),
      checkout:z.string().optional(),setup:z.never().optional()}).parse(readPrivateJson(join(config.directory,a.id+".json")));
    check(local.thread===id && local.run===a.run && !!local.task===a.task && local.branch===t.branch &&
      (a.task ? t.branch===taskBranch(a.id) && local.checkout===t.worktreePath : t.worktreePath===config.checkout));
    // An owner may have continued a chat directly. Never settle a coding
    // checkout if the last run no longer matches the delivery receipt.
    if(a.task) check(local.run===t.latestRunId && local.count===t.runCount);
  }
  return {current,run:t.latestRunId,id,checkout:t.worktreePath,branch:t.branch};
}

export async function syncThreads(config:Config,job:SyncJob,call:Call,relay:(input:RelayRequest)=>Promise<unknown>){
  let verified=false,items:InventoryItem[]|null=null;
  let receipt:InventoryItem|undefined, report:ReleaseCandidate|undefined;
  try {
    const cmd=job.instruction;
    if(cmd){
      const start=Date.now();
      const before=await idle(config,cmd,call);
      check(isDeepStrictEqual(before.current,cmd.item));
      const release=cmd.operation==="review-release" || cmd.operation==="queue-release";
      const settling=cmd.operation==="settle";
      const apply=settling?config.settle:config.reopen;
      let target;
      if(release) {
        check(config.workRelease && ((cmd.independent && !cmd.target) || cmd.target?.task) && !before.current.settled &&
          typeof before.checkout==="string" && typeof before.branch==="string");
        target={id:before.id,checkout:before.checkout,branch:before.branch,native:!!cmd.target};
        check(!!cmd.target===before.branch.startsWith("t3/dearbuild-"));
        report=await config.workRelease(target,call);
        if(cmd.operation==="queue-release") check((!cmd.target || report.job) && canQueue(report) && isDeepStrictEqual(report,cmd.candidate));
      } else check(apply && before.current.settled!==settling && (!settling || queueClear(before.id)));
      const grant=syncJob.parse(await relay({action:"sync-check",sync:job.sync}));
      check(isDeepStrictEqual(cmd,grant.instruction) && grant.sync===job.sync && Date.now()-start<40000);
      if(release) {
        check(config.workRelease && target && report);
        if(cmd.operation==="queue-release"){
          const current=await idle(config,cmd,call);
          check(isDeepStrictEqual(before,current) && Date.now()-start<40000);
          report=await config.workRelease(target,call,{sync:job.sync,candidate:report});
        }
        receipt=before.current;
      } else {
        check(apply && (!settling || queueClear(before.id)));
        await apply(before.id).catch(()=>undefined);
        const after=await idle(config,cmd,call);
        if(after.run===before.run && after.current.settled===settling && after.current.title===before.current.title &&
          Date.parse(after.current.updated)>=Date.parse(before.current.updated)) receipt=after.current;
      }
    }
    items=await scanThreads(config,job,call);
    // The final inventory may already describe a different run. Never
    // spend a confirmation or start analysis against a newer conversation.
    verified=!!receipt && items.some(t=>isDeepStrictEqual(t,receipt));
  } catch { /* No automatic retry of an uncertain organization action. */ }
  const backfill=items && !job.instruction && job.backfill!==undefined
    ? await scanHistory(config.projectId,job.backfill,call).catch(()=>undefined) : undefined;
  await relay({action:"sync-result",sync:job.sync,items,verified,...(verified && report?{release:report}:{}),...(backfill?{backfill}:{})});
}
