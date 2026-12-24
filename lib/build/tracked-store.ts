import "server-only";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { recallSources } from "./thread-recall";
import { threadSnapshot, trackingList, type TrackCommand, type trackResult } from "./tracked-threads";
import { threadKnowledge } from "./thread-knowledge";
import type { z } from "zod";

type Tx=Prisma.TransactionClient;
type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
type Entry=Owner & {threadId:string;requested:Date|null; claim:string|null;analysis:string|null;snapshot:{updated:string;runs:number}|null};
const scope=(o:Owner)=>Prisma.sql`"projectId"=${o.projectId} AND "userId"=${o.userId} AND "ownerVersion"=${o.ownerVersion}::uuid`;

// Only finished, idle roots are eligible. Metadata-only changes such as
// pinning and settlement must not spend another model call.
const ready=Prisma.sql`snapshot->>'status'='completed' AND snapshot->>'runs'<>'0'
  AND snapshot->>'pending'='0' AND coalesce(snapshot->>'waiting','false')='false'
  AND coalesce(snapshot->>'background','0')='0'
  AND (knowledge IS NULL OR ((knowledge->>'runs')::bigint < (snapshot->>'runs')::bigint
    AND (knowledge->>'updated')::timestamptz <= (snapshot->>'updated')::timestamptz))`;

// Read the latest completed analysis at use time. Pending refreshes and
// failed analyses retain their previous summary in Work only.
export async function readRecall(tx:Tx,o:Owner,app?:"estio"|"substo") {
  // A rolling upgrade can still have the older chat-only schema.
  const [schema]=await tx.$queryRaw<{ready:boolean}[]>`SELECT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('"BuildTrackedThread"')
    AND attname='knowledge' AND NOT attisdropped) AS ready`;
  if(!schema.ready) return [];
  const rows=await tx.$queryRaw<{threadId:string;app:string;snapshot:unknown;knowledge:unknown}[]>`
    SELECT "threadId",app,snapshot,knowledge FROM "BuildTrackedThread"
    WHERE ${scope(o)} AND "accountVersion"=${o.accountVersion} AND requested IS NULL
      AND analysis IS NULL AND knowledge IS NOT NULL AND snapshot IS NOT NULL
      ${app?Prisma.sql`AND app IN ('project',${app})`:Prisma.empty}
    ORDER BY knowledge->>'updated' DESC,"threadId" LIMIT 50`;
  return rows.flatMap(row=>{
    const s=threadSnapshot.safeParse(row.snapshot).data;
    const k=threadKnowledge.safeParse(row.knowledge).data;
    if(!s || !k || Date.parse(s.updated)<Date.parse(k.updated) || s.status!=="completed" || s.waiting || s.background || s.pending || s.runs!==k.runs) return [];
    const source=recallSources.element.safeParse({
      threadId:row.threadId,app:row.app,title:s.title,environment:s.environment,
      updated:k.updated,messageDates:k.messageDates,
      intent:k.intent,decisions:k.decisions,stages:k.stages,partial:k.partial,analyzed:k.analyzed
    });
    return source.success ? [source.data] : [];
  });
}

export async function trackedWork(tx:Tx,o:Owner,command:TrackCommand) {
  if(command.kind==="recall") return readRecall(tx,o,command.app);
  if(command.kind==="add") {
    await tx.$executeRaw`SELECT 1 FROM "BuildThreadSync" WHERE ${scope(o)} FOR UPDATE`;
    // Limit this owner only. A second click cannot overwrite a decision or create a second task.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"tracked-"+o.ownerVersion},0))`;
    const [existing]=await tx.$queryRaw<{app:string}[]>`SELECT app FROM "BuildTrackedThread" WHERE ${scope(o)}
      AND "threadId"=${command.threadId}::uuid`;
    if(existing && existing.app!==command.app && command.app!=="project") return null;
    if(!existing && !(await tx.$executeRaw`INSERT INTO "BuildTrackedThread"
      ("projectId","userId","ownerVersion","accountVersion","threadId",app)
      SELECT ${o.projectId},${o.userId},${o.ownerVersion}::uuid,${o.accountVersion},${command.threadId}::uuid,${command.app}
      WHERE (SELECT count(*) FROM "BuildTrackedThread" WHERE ${scope(o)})<50
      AND NOT EXISTS (SELECT 1 FROM "BuildChatTurn" WHERE "projectId"=${o.projectId} AND "t3Thread"=${command.threadId})`)) return null;
    await tx.$executeRaw`UPDATE "BuildThreadSync" SET ignored=array_remove(ignored,${command.threadId}::uuid)
      WHERE ${scope(o)} AND ${command.threadId}::uuid=ANY(ignored)`;
  } else if(command.kind!=="list") {
    const current=Prisma.sql`${scope(o)} AND "threadId"=${command.threadId}::uuid AND revision=${command.revision}::uuid`;
    // A deliberate removal must survive the next automatic project scan.
    if(command.kind==="remove") await tx.$executeRaw`UPDATE "BuildThreadSync"
      SET ignored=array_append(ignored,${command.threadId}::uuid)
      WHERE ${scope(o)} AND NOT ${command.threadId}::uuid=ANY(ignored)
        AND EXISTS(SELECT FROM "BuildTrackedThread" WHERE ${current})`;
    const count=command.kind==="remove"
      ? await tx.$executeRaw`DELETE FROM "BuildTrackedThread" WHERE ${current}`
      : command.kind==="update"
      ? await tx.$executeRaw`UPDATE "BuildTrackedThread" SET outcome=${command.outcome},note=${command.note},
          revision=gen_random_uuid() WHERE ${current} AND snapshot IS NOT NULL`
      : command.kind==="analyze"
      ? await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),analysis='queued',claim=NULL,"claimAt"=NULL,
          "accountVersion"=${o.accountVersion},revision=gen_random_uuid() WHERE ${current}
          AND ${ready}
          AND (requested IS NULL OR requested<clock_timestamp()-interval '3 minutes')`
      : await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),claim=NULL,"claimAt"=NULL,
          analysis=CASE WHEN analysis='queued' THEN 'failed' ELSE analysis END,
          "accountVersion"=${o.accountVersion},revision=gen_random_uuid() WHERE ${current}
          AND (requested IS NULL OR requested<clock_timestamp()-CASE WHEN analysis='queued' THEN interval '3 minutes' ELSE interval '1 minute' END)`;
    if(count!==1) return null;
  }
  const rows=await tx.$queryRaw<unknown[]>`SELECT "threadId",revision,app,outcome,note,snapshot,requested,checked,knowledge,analysis
    FROM "BuildTrackedThread" WHERE ${scope(o)} ORDER BY coalesce(requested,checked) DESC,"threadId" LIMIT 50`;
  return trackingList.parse(JSON.parse(JSON.stringify(rows)));
}

// A claim is valid only for this owner generation and a single read. Never automatically repeat a claimed model request.
export async function trackedPoll(tx:Tx,project:string,owner:(tx:Tx,p:string,u:string)=>Promise<Owner|undefined>,
  result?:z.infer<typeof trackResult>,canAnalyze=false) {
  if(!result && canAnalyze) {
    // A timed-out analysis needs explicit recovery, even when the reply was lost.
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET analysis='failed',requested=NULL,claim=NULL,"claimAt"=NULL,
      revision=gen_random_uuid() WHERE "projectId"=${project} AND analysis='queued'
      AND requested<clock_timestamp()-interval '3 minutes'`;
  }
  const match=result ? Prisma.sql`claim=${result.claim}::uuid AND "threadId"=${result.inspect}::uuid
      AND "claimAt">clock_timestamp()-CASE WHEN analysis='queued' THEN interval '150 seconds' ELSE interval '60 seconds' END`
    : Prisma.sql`((requested IS NULL AND ${canAnalyze} AND analysis IS NULL AND ${ready}) OR (requested IS NOT NULL AND requested>clock_timestamp()-interval '5 minutes'
      AND CASE WHEN analysis='queued' THEN ${canAnalyze} AND claim IS NULL AND requested>clock_timestamp()-interval '3 minutes'
        ELSE claim IS NULL OR "claimAt"<clock_timestamp()-interval '60 seconds' END))`;
  const [row]=await tx.$queryRaw<Entry[]>`SELECT * FROM "BuildTrackedThread" WHERE "projectId"=${project} AND ${match}
    ORDER BY requested NULLS LAST,checked DESC LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if(!row) return null;
  const who=await owner(tx,project,row.userId);
  const allowed=who && who.ownerVersion===row.ownerVersion && who.accountVersion===row.accountVersion;
  const key=Prisma.sql`${scope(row)} AND "threadId"=${row.threadId}::uuid`;
  const analyzing=row.analysis==="queued" || (!result && !row.requested);
  if(result && (analyzing!==!!result.analyze || (analyzing && result.analyze!==row.snapshot?.updated) ||
    (result.knowledge && (!analyzing || result.knowledge.runs!==result.snapshot?.runs || result.knowledge.updated!==result.analyze || result.snapshot?.updated!==result.analyze)))) return null;
  if(!allowed || result) {
    const brief=allowed && result?.knowledge ? JSON.stringify(result.knowledge) : null;
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=NULL,checked=clock_timestamp(),claim=NULL,"claimAt"=NULL,
        analysis=CASE WHEN snapshot->>'runs' IS DISTINCT FROM ${String(result?.snapshot?.runs)} THEN NULL
          WHEN ${analyzing} THEN CASE WHEN ${brief}::jsonb IS NULL THEN 'failed' ELSE NULL END ELSE analysis END,
        knowledge=CASE WHEN ${!!allowed} THEN coalesce(${brief}::jsonb,knowledge) ELSE NULL END,
        snapshot=${allowed && result?.snapshot ? JSON.stringify(result.snapshot) : null}::jsonb,
        revision=gen_random_uuid() WHERE ${key}`;
    return allowed ? {ok:true} : null;
  }
  const claim=randomUUID();
  await tx.$executeRaw`UPDATE "BuildTrackedThread" SET claim=${claim}::uuid,"claimAt"=clock_timestamp(),
    requested=CASE WHEN ${analyzing} THEN clock_timestamp() ELSE requested END,
    analysis=CASE WHEN ${analyzing} THEN 'queued' ELSE analysis END WHERE ${key}`;
  return {inspect:row.threadId,claim,...(analyzing ? {analyze:row.snapshot!.updated} : {})};
}
