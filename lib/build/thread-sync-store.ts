import "server-only";
import {remoteKey,unbound,insertKeys} from "./thread-storage";
import {threadSnapshot} from "./tracked-threads";
import {startSettledAnalysis} from "./tracked-store";
import {launchId} from "./thread-identity";
import {Prisma} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {z} from "zod";
import {canQueue,releaseAction,releaseRecord,type ReleaseRecord} from "./work-release";
import {taskBranch} from "./chat-task";
import {readPublicationStatus} from "./chat-task-server";
import {inventory,syncJob,syncView,type SyncView,type SyncCommand,type SyncJob,type syncCheck,type syncResult} from "./thread-sync";

type Tx=Prisma.TransactionClient;
type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
// Consent stays on the server. It belongs to one verified organization
// instruction and never gives the Mac a new command or an analysis ticket.
type StoredInstruction=NonNullable<SyncJob["instruction"]> & {background?:boolean};
type Row=Owner & {workReleases?:unknown;launchAnalysis:boolean|null;historyEnabled:boolean;historyClaim:string|null;historyCursor:number;historySeen:bigint;historyComplete:boolean;
  revision:string;inventory:unknown;requested:Date|null;checked:Date|null;result:string|null;
  claim:string|null;released:boolean;instruction:StoredInstruction|null;focus:string|null;replacements:Record<string,string>};
const scope=(o:Owner)=>Prisma.sql`"projectId"=${o.projectId} AND "userId"=${o.userId} AND "ownerVersion"=${o.ownerVersion}::uuid AND "accountVersion"=${o.accountVersion}`;
const fresh=(date:Date|null,limit:number)=>date && Date.now()-date.getTime()<limit;

type Chat={id:string;thread:string;run:string;task:boolean;app:"estio"|"substo";title:string;stage:string|null;
  status:string;head:string|null;success:boolean;closed:boolean;turn:string;safePlan:boolean;busy:boolean};
// Only a verified push or release is evidence. A plan's base SHA is never a result.
async function context(tx:Tx,r:Row,policy:string,preferred=r.instruction?.item.id??r.focus) {
  const chats=await tx.$queryRaw<Chat[]>`WITH turns AS (
    SELECT * FROM "BuildChatTurn" WHERE ${scope(r)} AND policy=${policy}
  ) SELECT f."threadId" AS id,f."t3Thread" AS thread,(SELECT x."t3Run" FROM turns x
      WHERE x."threadId"=f."threadId" AND x."t3Thread"=f."t3Thread" AND x.status='answered' AND x."t3Run" IS NOT NULL
      ORDER BY x.ordinal DESC LIMIT 1) AS run,f.workflow IS NOT NULL AS task,
      f.app,left(f.question,150) AS title,l.workflow->>'stage' AS stage,l.id AS turn,l.status,l.workflow->>'head' AS head,
      l.workflow @> '{"result":{"ok":true}}' AS success,
      (l.workflow @> '{"declined":true}' OR l.workflow @> '{"cancelled":true}') AS closed,
      (l.status='uncertain' AND l.workflow->>'stage'='plan' AND l."t3Thread"=f."t3Thread" AND l."t3Run" IS NULL
       AND NOT EXISTS (SELECT FROM turns x WHERE x."threadId"=f."threadId" AND (x.workflow->>'stage' IS DISTINCT FROM 'plan'
          OR (x.id<>l.id AND x.status<>'answered')))) AS "safePlan",
      (l.status IN ('sending','queued') OR f."t3Settlement"->>'state' IN ('requested','checking')
       OR f."t3Settlement"->'reopen'->>'phase' IN ('requested','checking','released')) AS busy
    FROM turns f CROSS JOIN LATERAL (SELECT * FROM turns WHERE "threadId"=f."threadId" ORDER BY ordinal DESC LIMIT 1) l
    WHERE f.ordinal=1 AND f.status='answered' AND f."t3Thread" ~ '^mcp:launch:[a-f0-9]{64}$' AND f."t3Run" IS NOT NULL
    ORDER BY l.updated DESC,f.id LIMIT 30`;
  const tracked=await tx.$queryRaw<{threadId:string;revision:string;snapshot:unknown;occupied:boolean;queued:boolean;historical:boolean}[]>`
    SELECT ${remoteKey} AS "threadId",revision,snapshot,
      historical,(analysis='queued') IS TRUE AS queued,
      (claim IS NOT NULL OR coalesce(background,0)>0 OR (requested IS NOT NULL AND analysis IS DISTINCT FROM 'queued')
        OR "archiveRequest"->>'state'='pending') IS TRUE AS occupied
      FROM "BuildTrackedThread" WHERE ${scope(r)} AND ${unbound}
    ORDER BY (${remoteKey}=${preferred??null}) DESC NULLS LAST,historical,checked NULLS FIRST,"threadId" LIMIT 50`;
  const eligible=(c:Chat)=>c.success && c.status==="answered" && (c.stage==="push"||c.stage==="ship") && c.head;
  const published=chats.some(eligible)?await readPublicationStatus():undefined;
  const apps:SyncView["apps"]=chats.map(c=>({
    id:c.id,app:c.app,title:c.title.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,150)||"DearBuild task",
    kind:!c.task?"ask":c.closed?"closed":c.safePlan?"uncertain":"task",
    ...(eligible(c) && c.head && published?.wasPublished(c.head) && published.included(c.head)==='yes'?{published:c.head}:{}),
    ...(r.replacements[c.id]?{replacement:r.replacements[c.id]}:{})
  }));
  return {chats,apps,tracked};
}
type Context=Awaited<ReturnType<typeof context>>;
type Change=Pick<StoredInstruction,"operation"|"replacement"|"background"|"candidate"> & {
  id:string;version:string;threadRevision?:string;approval?:string;head?:string
};
function records(r:Row):ReleaseRecord[]{
  const saved=z.object({account:z.string(),items:z.array(releaseRecord).max(50)}).safeParse(r.workReleases);
  return saved.success && saved.data.account===r.accountVersion ? saved.data.items : [];
}
const target=({id,thread,run,task}:Chat)=>({id,thread,run,task});
function approvedCandidate(r:Row,c:Change & {source:"app"|"external"},revision:string,branch:string) {
  const approval=records(r).find(t=>t.source===c.source && t.id===c.id && t.version===c.version && t.threadRevision===revision);
  const candidate=approval?.report;
  if(!approval || !candidate || candidate.branch!==branch || !canQueue(candidate) ||
      Date.now()-approval.checked>180000 || approval.checked>Date.now() ||
      candidate.head!==(c.head??c.candidate?.head) || candidate.binding!==(c.approval??c.candidate?.binding)) return;
  return candidate;
}
function eligibleHandoff(chat:Chat,app:SyncView["apps"][number]){
  return chat.task && !chat.busy && !chat.closed && !app.published && chat.stage==="ship" &&
    chat.status==="answered" && chat.success && !!chat.head;
}
function authorize(r:Row,ctx:Context,c:Change) {
  const item=inventory.parse(r.inventory).find(t=>t.id===c.id && t.version===c.version);
  if(!item || item.state!=="finished" || item.settled!==(c.operation==="reopen")) return;
  if(item.source==="external") {
    const entry=ctx.tracked.find(t=>t.threadId===item.id);
    if(!entry?.snapshot || c.replacement || entry.occupied || (entry.queued && !c.background)) return;
    const release=releaseAction.safeParse(c.operation).success;
    if(launchId.safeParse(item.id).success || c.background!==undefined || release){
      // A pasted ID or import grants nothing. Require an independent owner
      // confirmation bound to both the live scan and verified detail.
      const s=threadSnapshot.safeParse(entry.snapshot).data;
      if((!release && c.operation!=="settle") || c.threadRevision!==entry.revision || !s || !s.runs ||
        (c.background && entry.historical && !r.historyEnabled) ||
        s.status!=="completed" || s.settled || s.pending || s.waiting || s.background || s.snoozed || s.pinned ||
        s.updated!==item.updated || s.title!==item.title) return;
      if(release){
        if(r.workReleases===undefined || !s.branch || c.background!==undefined) return;
        const op={item,operation:c.operation,revision:entry.revision,independent:s.environment};
        if(c.operation==="review-release") return op;
        const candidate=approvedCandidate(r,{...c,source:item.source},entry.revision,s.branch);
        if(!candidate) return;
        return {...op,candidate};
      }
      return {item,operation:c.operation,revision:entry.revision,independent:s.environment,
        ...(c.background!==undefined?{background:c.background}:{})};
    }
    return {item,operation:c.operation,revision:entry.revision};
  }
  if(c.background!==undefined) return;
  const chat=ctx.chats.find(t=>t.id===item.id),app=ctx.apps.find(t=>t.id===item.id);
  if(!chat || chat.busy || !app) return;
  if(releaseAction.safeParse(c.operation).success){
    // Native deployment always starts in the reviewed chat workflow. Only an
    // existing, terminal queue failure can be retried from its receipt.
    if(r.workReleases===undefined || !eligibleHandoff(chat,app) || c.threadRevision!==chat.turn) return;
    const op={item,operation:c.operation,revision:chat.turn,target:target(chat)};
    if(c.operation==="review-release") return op;
    const candidate=approvedCandidate(r,{...c,source:item.source},chat.turn,taskBranch(chat.id));
    if(!candidate?.job || candidate.head!==chat.head) return;
    return {...op,candidate};
  }
  if(app.kind==="uncertain"){
    if(c.operation!=="settle" || !c.replacement || !ctx.apps.some(t=>t.id!==item.id &&
        t.app===chat.app && t.published===c.replacement)) return;
  } else if(c.replacement || (c.operation==="settle" && app.kind==="task") ||
     (app.kind==="ask" && chat.status!=="answered")) return;
  return {item,operation:c.operation,target:target(chat),revision:chat.turn,...(c.replacement?{replacement:c.replacement}:{})};
}

async function progress(tx:Tx,r:Row) {
  const [counts]=await tx.$queryRaw<{imported:number;pending:number;failed:number}[]>`
    SELECT count(*) FILTER(WHERE historical)::int AS imported,
      count(*) FILTER(WHERE analysis IS DISTINCT FROM 'failed' AND
        (requested IS NOT NULL OR (snapshot->>'status'='completed' AND ("launchId" IS NULL OR coalesce(${r.launchAnalysis}::boolean,knowledge IS NOT NULL AND NOT "oneTime")) AND
          (knowledge IS NULL OR NOT knowledge ? 'outcomes' OR (knowledge->>'runs')::bigint < (snapshot->>'runs')::bigint))))::int AS pending,
      count(*) FILTER(WHERE analysis='failed' OR (snapshot IS NULL AND requested IS NULL))::int AS failed
    FROM "BuildTrackedThread" WHERE ${scope(r)} AND (historical OR (knowledge IS NOT NULL AND NOT knowledge ? 'outcomes'))`;
  return {enabled:r.historyEnabled,complete:r.historyComplete,scanned:Number(r.historySeen),...counts};
}

// Claim selection uses SKIP LOCKED. Serialize authorization with the chosen
// row before reading occupancy, and always take the sync lock first.
async function lockTracked(tx:Tx,o:Owner,id:string){
  await tx.$queryRaw`SELECT 1 FROM "BuildTrackedThread" WHERE ${scope(o)} AND ${remoteKey}=${id} AND ${unbound} FOR UPDATE`;
}

export async function syncOwner(tx:Tx,o:Owner,policy:string,c:SyncCommand,roots=false,work=false){
  const release=releaseAction.safeParse(c.kind).success;
  if(release && (!roots || !work)) return null;
  const focus=c.kind==="scan"?c.focus:undefined;
  if((c.kind==="finish" || c.kind==="settle-launch" || focus) && !roots) return null;
  if(c.kind==="scan") await tx.$executeRaw`INSERT INTO "BuildThreadSync"
      ("projectId","userId","ownerVersion","accountVersion") VALUES
      (${o.projectId},${o.userId},${o.ownerVersion}::uuid,${o.accountVersion})
      ON CONFLICT ("projectId","userId","ownerVersion") DO UPDATE SET "accountVersion"=EXCLUDED."accountVersion",
        revision=gen_random_uuid(),inventory='[]',requested=NULL,claim=NULL,instruction=NULL,focus=NULL,released=false,checked=NULL,result=NULL,
        "launchAnalysis"=NULL,"historyEnabled"=false,"historyClaim"=NULL,"historyCursor"=0,"historySeen"=0,"historyComplete"=false
      WHERE "BuildThreadSync"."accountVersion"<>EXCLUDED."accountVersion"`;
  const [r]=await tx.$queryRaw<Row[]>`SELECT * FROM "BuildThreadSync" WHERE ${scope(o)} FOR UPDATE`;
  if(!r) return null;
  if("id" in c && (release || c.kind==="finish" || c.kind==="settle-launch")) await lockTracked(tx,o,c.id);
  const ctx=await context(tx,r,policy,"id" in c?c.id:focus);
  if(focus && !ctx.tracked.some(t=>t.threadId===focus)) return null;
  let pending=!!fresh(r.requested,90000);
  const expired=!!r.requested&&!pending;
  if(expired && r.instruction?.operation==="queue-release" && r.workReleases!==undefined){
    // A grant can reach the Mac even if its final receipt is lost. After a
    // timeout, only a new review can establish whether the queue accepted it.
    const {item}=r.instruction;
    const items=records(r).map(t=>t.id===item.id && t.source===item.source ? {...t,report:null} : t);
    r.workReleases={account:r.accountVersion,items};
    if(c.kind==="scan") await tx.$executeRaw`UPDATE "BuildThreadSync"
      SET "workReleases"=${JSON.stringify(r.workReleases)}::jsonb WHERE ${scope(r)}`;
  }
  if(c.kind==="launch-analysis") {
    if(!roots || r.revision!==c.revision || r.instruction || r.launchAnalysis===c.enabled) return null;
    r.launchAnalysis=c.enabled;
    r.revision=randomUUID();
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET "launchAnalysis"=${c.enabled},revision=${r.revision}::uuid WHERE ${scope(r)}`;
  }
  if(c.kind==="backfill") {
    // Pausing invalidates discovery in flight. Never cancel or retry an organization action.
    if(r.revision!==c.revision || r.instruction || c.enabled===r.historyEnabled) return null;
    r.historyEnabled=c.enabled;
    r.revision=randomUUID();
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET "historyEnabled"=${c.enabled},revision=${r.revision}::uuid,
      "historyClaim"=NULL,requested=CASE WHEN ${c.enabled} THEN clock_timestamp() ELSE NULL END,claim=NULL
      WHERE ${scope(r)}`;
    pending=c.enabled;
  }
  if("id" in c || (c.kind==="scan" && !pending)){
    const op="id" in c ? authorize(r,ctx,{...c,operation:c.kind==="settle-launch"||c.kind==="finish"?"settle":c.kind}):null;
    if("id" in c && (pending || expired || c.revision!==r.revision || !fresh(r.checked,180000) || !op)) return null;
    r.revision=randomUUID();
    r.result=expired && r.instruction?"review":null;
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET revision=${r.revision}::uuid,requested=clock_timestamp(),
      instruction=${op?JSON.stringify(op):null}::jsonb,focus=${focus??null},claim=NULL,released=false,result=${r.result} WHERE ${scope(o)}`;
    pending=true;
  }
  const visible=inventory.parse(r.inventory).filter(i=>roots || !launchId.safeParse(i.id).success);
  const external=visible.filter(i=>i.source==="external" && launchId.safeParse(i.id).success);
  const bound=external.length ? await tx.$queryRaw<{id:string}[]>`SELECT DISTINCT "t3Thread" AS id FROM "BuildChatTurn"
    WHERE "projectId"=${r.projectId} AND "t3Thread"=ANY(${external.map(i=>i.id)}::text[])` : [];
  if(work && r.workReleases!==undefined) for(const app of ctx.apps){
    const chat=ctx.chats.find(c=>c.id===app.id);
    if(chat && eligibleHandoff(chat,app)) app.releaseTurn=chat.turn;
  }
  const releases=work && r.workReleases!==undefined ? records(r).filter(record=>
    (record.source==="app" && ctx.apps.some(a=>a.id===record.id && a.releaseTurn===record.threadRevision) &&
      visible.some(i=>i.source==="app" && i.id===record.id && i.version===record.version)) ||
    record.source==="external" && visible.some(t=>t.source==="external" && t.id===record.id && t.version===record.version) &&
    ctx.tracked.some(t=>t.threadId===record.id && t.revision===record.threadRevision) &&
    !bound.some(row=>row.id===record.id)) : undefined;
  return syncView.parse({...(releases?{releases}:{}),launchAnalysis:r.launchAnalysis,revision:r.revision,backfill:await progress(tx,r),pending,checked:r.checked?.toISOString()??null,
    result:expired?"unavailable":r.result,items:visible.filter(i=>!bound.some(row=>row.id===i.id)),apps:ctx.apps});
}

export async function syncPoll(tx:Tx,project:string,owner:(tx:Tx,p:string,u:string)=>Promise<Owner|undefined>,
    policy:string,input?:z.infer<typeof syncCheck>|z.infer<typeof syncResult>,canBackfill=false,roots=false,independent:boolean|"v2"=false,work=false){
  // Once an owner has opened Work, the idle Mac keeps this project current.
  // Never retry an expired organization instruction as a background scan.
  if(!input) await tx.$executeRaw`UPDATE "BuildThreadSync" SET requested=clock_timestamp(),revision=gen_random_uuid(),claim=NULL
    WHERE "projectId"=${project} AND instruction IS NULL AND
      ((requested IS NULL AND checked<clock_timestamp()-interval '60 seconds') OR
        requested<clock_timestamp()-interval '90 seconds')`;
  const [r]=await tx.$queryRaw<Row[]>`SELECT * FROM "BuildThreadSync" WHERE "projectId"=${project}
    AND requested>clock_timestamp()-interval '90 seconds'
    AND ${input?Prisma.sql`claim=${input.sync}::uuid`:Prisma.sql`claim IS NULL`}
    ORDER BY requested LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if(!r) return null;
  const who=await owner(tx,project,r.userId);
  if(!who || who.ownerVersion!==r.ownerVersion || who.accountVersion!==r.accountVersion) {
    await tx.$executeRaw`DELETE FROM "BuildThreadSync" WHERE ${scope(r)}`;
    return null;
  }
  const op=r.instruction;
  const release=op && releaseAction.safeParse(op.operation).success;
  if(release && !work) return null;
  if(op && (release || op.background!==undefined)) await lockTracked(tx,r,op.item.id);
  const ctx=await context(tx,r,policy);
  const includeHistory=!op && r.historyEnabled && canBackfill;
  const {background,...wire}=op??{};
  const job=syncJob.parse({sync:r.claim??randomUUID(),apps:ctx.chats.map(target),
    tracked:ctx.tracked.map(t=>t.threadId).filter(id=>roots || !launchId.safeParse(id).success),instruction:op?wire:null,...(includeHistory?{backfill:r.historyCursor}:{})});
  const valid=!op || ((background!==undefined ? independent==="v2" : !op.independent || independent) &&
    isDeepStrictEqual(op,authorize(r,ctx,{...op,...op.item,threadRevision:op.revision})));
  if(!input && valid) {
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET claim=${job.sync}::uuid,"historyClaim"=${includeHistory?job.sync:null}::uuid WHERE ${scope(r)}`;
    return job;
  }
  if(input?.action==="sync-check"){
    if(!valid || !op || r.released || !fresh(r.requested,60000)) return null;
    if(op.operation==="queue-release" && op.candidate) {
      const c=op.candidate;
      await tx.$executeRaw`INSERT INTO "BuildWorkReleaseApproval"
        (claim,"projectId","userId","ownerVersion","accountVersion","threadId",branch,head,base,binding)
        VALUES (${job.sync}::uuid,${r.projectId},${r.userId},${r.ownerVersion}::uuid,${r.accountVersion},
          ${op.target?.thread??op.item.id},${c.branch},${c.head},${c.base},${c.binding})`;
    }
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET released=true WHERE ${scope(r)}`;
    return job;
  }
  let items=input?.items;
  const history=input?.backfill;
  if(history && (!items || op || !r.historyEnabled || input.sync!==r.historyClaim || history.cursor!==r.historyCursor)) return null;
  // The target window is not the ownership boundary. This also covers
  // old policies, unanswered turns, other owners and recently bound launches.
  const idsToCheck=[...(items??[]).filter(i=>i.source==="external").map(i=>i.id),
    ...(history?.roots??[]).map(i=>i.id),...(history?.reopened??[]).map(i=>i.id)];
  const owned=new Set((await tx.$queryRaw<{id:string}[]>`SELECT DISTINCT "t3Thread" AS id FROM "BuildChatTurn"
    WHERE "projectId"=${project} AND "t3Thread"=ANY(${idsToCheck}::text[])`).map(t=>t.id));
  items=items?.filter(i=>i.source==="app" || !owned.has(i.id));
  const confirmed=valid && op && r.released && input?.verified && items?.find(t=>
    t.id===op.item.id && t.source===op.item.source && t.settled===(op.operation==="settle") && t.state==="finished" &&
    (background===undefined || (t.title===op.item.title && Date.parse(t.updated)>=Date.parse(op.item.updated))));
  if(release && op) {
    // A lost response must never grant a second submission. Only a new Mac
    // review can restore a deploy button after a failed or uncertain send.
    const candidate=input?.release;
    const tracked=ctx.tracked.find(t=>t.threadId===op.item.id);
    const snapshot=threadSnapshot.safeParse(tracked?.snapshot).data;
    const exact=confirmed && isDeepStrictEqual(confirmed,op.item) && candidate &&
      (op.target ? candidate.branch===taskBranch(op.item.id) && !!candidate.job &&
          candidate.head===ctx.chats.find(c=>c.id===op.item.id)?.head : candidate.branch===snapshot?.branch) &&
      (op.operation==="review-release" ||
        (candidate.job && op.candidate && isDeepStrictEqual({...candidate,job:undefined},{...op.candidate,job:undefined})));
    const record=releaseRecord.parse({source:op.item.source,id:op.item.id,version:op.item.version,threadRevision:op.revision,
      checked:Date.now(),report:exact?candidate:null});
    const saved={account:r.accountVersion,items:[record,...records(r).filter(t=>t.source!==op.item.source || t.id!==op.item.id)].slice(0,50)};
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET "workReleases"=${JSON.stringify(saved)}::jsonb WHERE ${scope(r)}`;
  } else if(confirmed && op) {
    if(op.target && op.replacement){
      // Keep uncertain delivery intact. Close only the superseded planning request.
      const count=await tx.$executeRaw`UPDATE "BuildChatTurn" SET workflow=workflow||'{"declined":true}'::jsonb
        WHERE ${scope(r)} AND id=${op.revision}::uuid AND status='uncertain' AND workflow->>'stage'='plan'`;
      if(count!==1) throw Error("Plan changed");
      r.replacements[op.target.id]=op.replacement;
    }
    if(op.target?.task) await tx.$executeRaw`UPDATE "BuildChatTurn"
      SET "t3Settlement"=CASE WHEN ${op.operation==="settle"} THEN '{"state":"settled"}'::jsonb ELSE NULL END
      WHERE ${scope(r)} AND "threadId"=${op.target.id}::uuid AND ordinal=1
      AND (${op.operation==="settle"} OR "t3Settlement"->>'state'='settled')`;
    if(!op.target){
      const [saved]=await tx.$queryRaw<{revision:string}[]>`UPDATE "BuildTrackedThread" SET outcome=${op.operation==="settle"?"done":"open"},
        snapshot=jsonb_set(snapshot,'{settled}',to_jsonb(${op.operation==="settle"}::boolean)),
        revision=gen_random_uuid() WHERE ${scope(r)} AND ${unbound} AND ${remoteKey}=${op.item.id} AND revision=${op.revision}::uuid
        RETURNING revision`;
      if(!saved) throw Error("Thread changed during settlement");
      if(background===true) await startSettledAnalysis(tx,r,op.item.id,saved.revision,confirmed.updated);
    }
  }
  // Only the project-bound relay can supply independent roots. Never infer an
  // edition, duplicate a chat, replace a note, or undo an explicit removal.
  const discovered=items?.filter(i=>i.source==="external" && !i.settled &&
    !ctx.tracked.some(t=>t.threadId===i.id)).map(i=>i.id) ?? [];
  if(discovered.length){
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"tracked-"+r.ownerVersion},0))`;
    // A reopened history row outside the live scan window must not consume
    // the last available slot before ON CONFLICT drops the duplicate.
    const candidates=await tx.$queryRaw<{id:string}[]>`SELECT candidate.id
      FROM (${insertKeys(discovered)}) AS candidate
      WHERE NOT EXISTS (SELECT FROM "BuildThreadSync" WHERE ${scope(r)} AND (candidate.key=ANY(ignored) OR candidate.id=ANY("ignoredLaunch")))
        AND NOT EXISTS (SELECT FROM "BuildChatTurn" WHERE "projectId"=${project} AND "t3Thread"=candidate.id::text)
        AND NOT EXISTS (SELECT FROM "BuildTrackedThread" WHERE "projectId"=${project} AND "userId"=${r.userId}
          AND "ownerVersion"=${r.ownerVersion}::uuid AND ${remoteKey}=candidate.id)
      ORDER BY candidate.position LIMIT 20`;
    if(candidates.length){
      const [capacity]=await tx.$queryRaw<{free:number;launches:number}[]>`SELECT greatest(0,50-count(*) FILTER(WHERE "launchId" IS NULL))::int AS free, greatest(0,50-count(*) FILTER(WHERE "launchId" IS NOT NULL))::int AS launches
        FROM "BuildTrackedThread" WHERE ${scope(r)} AND NOT historical`;
      // Use only the consented history page. Both scans and the saved detail
      // must agree before moving an idle, analyzed project root in place.
      const settled=history?.roots.filter(h=>!history.reopened?.some(t=>t.id===h.id) &&
        items?.some(t=>t.id===h.id && t.source==="external" && t.settled && t.state==="finished" &&
          Date.parse(t.updated)===Date.parse(h.updated)))??[];
      const moved:{threadId:string}[]=[];
      for(const launch of [false,true]){
        const needed=candidates.filter(c=>launchId.safeParse(c.id).success===launch).length-
          (launch?capacity.launches:capacity.free);
        if(needed<=0 || !settled.length) continue;
        const rows=await tx.$queryRaw<{threadId:string}[]>`WITH idle AS (
          SELECT "threadId" FROM "BuildTrackedThread" WHERE ${scope(r)} AND NOT historical
            AND ("launchId" IS NOT NULL)=${launch} AND (app='project' OR ${launch})
            AND outcome IN ('open','done') AND requested IS NULL AND claim IS NULL AND analysis IS NULL
            AND ((${launch} AND knowledge IS NULL) OR (knowledge ? 'outcomes' AND snapshot->>'runs'=knowledge->>'runs'))
            AND snapshot @> '{"settled":true,"snoozed":false,"status":"completed","pending":0}'::jsonb
            AND coalesce(snapshot->>'waiting','false')='false' AND coalesce(snapshot->>'pinned','false')='false'
            AND coalesce(snapshot->>'background','0')='0'
            AND EXISTS (SELECT FROM jsonb_to_recordset(${JSON.stringify(settled)}::jsonb) AS h(id text,updated timestamptz)
              WHERE h.id=${remoteKey} AND h.updated=(snapshot->>'updated')::timestamptz)
          ORDER BY checked,"threadId" LIMIT ${needed} FOR UPDATE SKIP LOCKED
        ) UPDATE "BuildTrackedThread" SET historical=true WHERE ${scope(r)} AND "threadId" IN (SELECT "threadId" FROM idle)
          RETURNING ${remoteKey} AS "threadId"`;
        moved.push(...rows);
        if(launch) capacity.launches+=rows.length;
        else capacity.free+=rows.length;
      }
      // Work keeps the saved snapshot. Drop the expired live reopen action.
      if(moved.length) items=items?.filter(t=>!moved.some(row=>row.threadId===t.id));
      const ids=[...candidates.filter(c=>!launchId.safeParse(c.id).success).slice(0,capacity.free),
        ...candidates.filter(c=>launchId.safeParse(c.id).success).slice(0,capacity.launches)].map(c=>c.id);
      if(ids.length) await tx.$executeRaw`INSERT INTO "BuildTrackedThread"
        ("projectId","userId","ownerVersion","accountVersion","threadId","launchId",app)
        SELECT ${r.projectId},${r.userId},${r.ownerVersion}::uuid,${r.accountVersion},key,launch,'project'
        FROM (${insertKeys(ids)}) AS candidate ON CONFLICT DO NOTHING`;
    }
  }
  if(history) {
    // Record the cursor with the insert. A dropped response or repeated page
    // cannot duplicate a row or reset an existing owner's status or note.
    await tx.$executeRaw`INSERT INTO "BuildTrackedThread"
      ("projectId","userId","ownerVersion","accountVersion","threadId","launchId",app,historical)
      SELECT ${r.projectId},${r.userId},${r.ownerVersion}::uuid,${r.accountVersion},key,launch,'project',true
      FROM (${insertKeys(history.roots.map(t=>t.id))}) AS candidate
      WHERE NOT EXISTS (SELECT FROM "BuildThreadSync" WHERE ${scope(r)} AND (candidate.key=ANY(ignored) OR candidate.id=ANY("ignoredLaunch")))
        AND NOT EXISTS (SELECT FROM "BuildChatTurn" WHERE "projectId"=${project} AND "t3Thread"=candidate.id::text)
      ON CONFLICT DO NOTHING`;
    // Keep sweeping after the first pass. Offset cursors can move when a
    // conversation is updated, and new roots may settle between regular scans.
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET "historyCursor"=${history.next??0},
      "historySeen"=CASE WHEN "historyComplete" THEN "historySeen" ELSE "historySeen"+${history.scanned} END,
      "historyComplete"="historyComplete" OR ${history.next===null}
      WHERE ${scope(r)}`;
    const watch=[...history.roots.map(t=>({...t,settled:true})),...(history.reopened??[]).map(t=>({...t,settled:false}))];
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),claim=NULL,"claimAt"=NULL
      WHERE ${scope(r)} AND requested IS NULL AND snapshot IS NOT NULL AND EXISTS (
        SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(watch)}::jsonb) AS h(id text,updated timestamptz,settled boolean)
          WHERE h.id=${remoteKey} AND (h.updated>(snapshot->>'updated')::timestamptz
            OR (h.updated=(snapshot->>'updated')::timestamptz AND h.settled IS DISTINCT FROM (snapshot->>'settled')::boolean)))`;
  }
  if(items) for(const t of items){
    if(t.source!=="external") continue;
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),claim=NULL,"claimAt"=NULL
      WHERE ${scope(r)} AND ${remoteKey}=${t.id} AND requested IS NULL
      AND (snapshot IS NULL OR (snapshot->>'updated')::timestamptz < ${t.updated}::timestamptz OR
        ((snapshot->>'updated')::timestamptz = ${t.updated}::timestamptz AND (snapshot->>'settled' IS DISTINCT FROM ${String(t.settled)}
          OR (${r.focus===t.id && t.state==="finished"} AND (snapshot->>'status' IS DISTINCT FROM 'completed'
            OR snapshot->>'waiting'='true' OR snapshot->>'pending'<>'0' OR coalesce(snapshot->>'background','0')<>'0'
            OR snapshot->>'title' IS DISTINCT FROM ${t.title} OR snapshot->>'snoozed'='true' OR snapshot->>'pinned'='true')))))`;
  }
  const result=release?null:op?(confirmed?"verified":"review"):items?null:"unavailable";
  await tx.$executeRaw`UPDATE "BuildThreadSync" SET revision=gen_random_uuid(),requested=NULL,instruction=NULL,focus=NULL,
    checked=clock_timestamp(),claim=NULL,released=false,result=${result},inventory=${JSON.stringify(items??[])}::jsonb,
    "historyClaim"=NULL,replacements=${JSON.stringify(r.replacements)}::jsonb WHERE ${scope(r)}`;
  return input?{ok:true}:null;
}
