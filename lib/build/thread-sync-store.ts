import "server-only";
import {Prisma} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import type {z} from "zod";
import {readPublicationStatus} from "./chat-task-server";
import {inventory,syncJob,syncView,type SyncView,type SyncCommand,type SyncJob,type syncCheck,type syncResult} from "./thread-sync";

type Tx=Prisma.TransactionClient;
type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
type Row=Owner & {revision:string;inventory:unknown;requested:Date|null;checked:Date|null;result:string|null;
  claim:string|null;released:boolean;instruction:SyncJob["instruction"];replacements:Record<string,string>};
const scope=(o:Owner)=>Prisma.sql`"projectId"=${o.projectId} AND "userId"=${o.userId} AND "ownerVersion"=${o.ownerVersion}::uuid AND "accountVersion"=${o.accountVersion}`;
const fresh=(date:Date|null,limit:number)=>date && Date.now()-date.getTime()<limit;

type Chat={id:string;thread:string;run:string;task:boolean;app:"estio"|"substo";title:string;stage:string|null;
  status:string;head:string|null;success:boolean;closed:boolean;turn:string;safePlan:boolean;busy:boolean};
// Only a verified push or release is evidence. A plan's base SHA is never a result.
async function context(tx:Tx,r:Row,policy:string) {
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
  const tracked=await tx.$queryRaw<{threadId:string;revision:string;snapshot:{environment:string}|null}[]>`
    SELECT "threadId",revision,snapshot FROM "BuildTrackedThread" WHERE ${scope(r)} ORDER BY "threadId" LIMIT 50`;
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
type Change=Pick<NonNullable<SyncJob["instruction"]>,"operation"|"replacement"> & {id:string;version:string};
const target=({id,thread,run,task}:Chat)=>({id,thread,run,task});
function authorize(r:Row,ctx:Context,c:Change) {
  const item=inventory.parse(r.inventory).find(t=>t.id===c.id && t.version===c.version);
  if(!item || item.state!=="finished" || item.settled!==(c.operation==="reopen")) return;
  if(item.source==="external") {
    const entry=ctx.tracked.find(t=>t.threadId===item.id);
    if(!entry?.snapshot || c.replacement) return;
    return {item,operation:c.operation,revision:entry.revision};
  }
  const chat=ctx.chats.find(t=>t.id===item.id),app=ctx.apps.find(t=>t.id===item.id);
  if(!chat || chat.busy || !app) return;
  if(app.kind==="uncertain"){
    if(c.operation!=="settle" || !c.replacement || !ctx.apps.some(t=>t.id!==item.id &&
        t.app===chat.app && t.published===c.replacement)) return;
  } else if(c.replacement || (c.operation==="settle" && app.kind==="task") ||
     (app.kind==="ask" && chat.status!=="answered")) return;
  return {item,operation:c.operation,target:target(chat),revision:chat.turn,...(c.replacement?{replacement:c.replacement}:{})};
}

export async function syncOwner(tx:Tx,o:Owner,policy:string,c:SyncCommand){
  if(c.kind==="scan") await tx.$executeRaw`INSERT INTO "BuildThreadSync"
      ("projectId","userId","ownerVersion","accountVersion") VALUES
      (${o.projectId},${o.userId},${o.ownerVersion}::uuid,${o.accountVersion})
      ON CONFLICT ("projectId","userId","ownerVersion") DO UPDATE SET "accountVersion"=EXCLUDED."accountVersion",
        revision=gen_random_uuid(),inventory='[]',requested=NULL,claim=NULL,instruction=NULL,released=false,checked=NULL,result=NULL
      WHERE "BuildThreadSync"."accountVersion"<>EXCLUDED."accountVersion"`;
  const [r]=await tx.$queryRaw<Row[]>`SELECT * FROM "BuildThreadSync" WHERE ${scope(o)} FOR UPDATE`;
  if(!r) return null;
  const ctx=await context(tx,r,policy);
  let pending=!!fresh(r.requested,90000);
  const expired=!!r.requested&&!pending;
  if("id" in c || (c.kind==="scan" && !pending)){
    const op="id" in c ? authorize(r,ctx,{...c,operation:c.kind}):null;
    if("id" in c && (pending || expired || c.revision!==r.revision || !fresh(r.checked,180000) || !op)) return null;
    r.revision=randomUUID();
    r.result=expired && r.instruction?"review":null;
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET revision=${r.revision}::uuid,requested=clock_timestamp(),
      instruction=${op?JSON.stringify(op):null}::jsonb,claim=NULL,released=false,result=${r.result} WHERE ${scope(o)}`;
    pending=true;
  }
  return syncView.parse({revision:r.revision,pending,checked:r.checked?.toISOString()??null,
    result:expired?"unavailable":r.result,items:r.inventory,apps:ctx.apps});
}

export async function syncPoll(tx:Tx,project:string,owner:(tx:Tx,p:string,u:string)=>Promise<Owner|undefined>,
    policy:string,input?:z.infer<typeof syncCheck>|z.infer<typeof syncResult>){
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
  const ctx=await context(tx,r,policy),op=r.instruction;
  const job=syncJob.parse({sync:r.claim??randomUUID(),apps:ctx.chats.map(target),
    tracked:ctx.tracked.map(t=>t.threadId),instruction:op});
  const valid=!op || isDeepStrictEqual(op,authorize(r,ctx,{...op,...op.item}));
  if(!input && valid) {
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET claim=${job.sync}::uuid WHERE ${scope(r)}`;
    return job;
  }
  if(input?.action==="sync-check"){
    if(!valid || !op || r.released || !fresh(r.requested,60000)) return null;
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET released=true WHERE ${scope(r)}`;
    return job;
  }
  const items=input?.items;
  const confirmed=valid && op && r.released && input?.verified && items?.some(t=>
    t.id===op.item.id && t.source===op.item.source && t.settled===(op.operation==="settle") && t.state==="finished");
  if(confirmed && op) {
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
    if(!op.target) await tx.$executeRaw`UPDATE "BuildTrackedThread" SET outcome=${op.operation==="settle"?"done":"open"},
      revision=gen_random_uuid() WHERE ${scope(r)} AND "threadId"=${op.item.id}::uuid AND revision=${op.revision}::uuid`;
  }
  // Only the project-bound relay can supply new user roots. Never infer an
  // edition, duplicate a chat, replace a note, or undo an explicit removal.
  const discovered=items?.filter(i=>i.source==="external" && !i.settled &&
    !ctx.tracked.some(t=>t.threadId===i.id)).map(i=>i.id) ?? [];
  if(discovered.length){
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"tracked-"+r.ownerVersion},0))`;
    await tx.$executeRaw`INSERT INTO "BuildTrackedThread"
      ("projectId","userId","ownerVersion","accountVersion","threadId",app)
      SELECT ${r.projectId},${r.userId},${r.ownerVersion}::uuid,${r.accountVersion},candidate.id,'project'
      FROM unnest(${discovered}::uuid[]) WITH ORDINALITY AS candidate(id,position)
      WHERE NOT EXISTS (SELECT FROM "BuildThreadSync" WHERE ${scope(r)} AND candidate.id=ANY(ignored))
        AND NOT EXISTS (SELECT FROM "BuildChatTurn" WHERE "projectId"=${project} AND "t3Thread"=candidate.id::text)
      ORDER BY candidate.position
      LIMIT (SELECT greatest(0,50-count(*)) FROM "BuildTrackedThread"
        WHERE "projectId"=${r.projectId} AND "userId"=${r.userId} AND "ownerVersion"=${r.ownerVersion}::uuid)
      ON CONFLICT DO NOTHING`;
  }
  if(items) for(const entry of ctx.tracked){
    const t=items.find(i=>i.source==="external" && i.id===entry.threadId);
    if(!t) continue;
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),claim=NULL,"claimAt"=NULL
      WHERE ${scope(r)} AND "threadId"=${t.id}::uuid AND requested IS NULL
      AND (snapshot->>'updated' IS DISTINCT FROM ${t.updated} OR snapshot->>'settled' IS DISTINCT FROM ${String(t.settled)})`;
  }
  const result=op?(confirmed?"verified":"review"):items?null:"unavailable";
  await tx.$executeRaw`UPDATE "BuildThreadSync" SET revision=gen_random_uuid(),requested=NULL,instruction=NULL,
    checked=clock_timestamp(),claim=NULL,released=false,result=${result},inventory=${JSON.stringify(items??[])}::jsonb,
    replacements=${JSON.stringify(r.replacements)}::jsonb WHERE ${scope(r)}`;
  return input?{ok:true}:null;
}
