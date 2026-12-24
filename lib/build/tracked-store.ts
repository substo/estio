import "server-only";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { trackingList, type TrackCommand, type trackResult } from "./tracked-threads";
import type { z } from "zod";

type Tx=Prisma.TransactionClient;
type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
type Entry=Owner & {threadId:string; claim:string|null};
const scope=(o:Owner)=>Prisma.sql`"projectId"=${o.projectId} AND "userId"=${o.userId} AND "ownerVersion"=${o.ownerVersion}::uuid`;

export async function trackedWork(tx:Tx,o:Owner,command:TrackCommand) {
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
      : await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=clock_timestamp(),claim=NULL,"claimAt"=NULL,
          "accountVersion"=${o.accountVersion},revision=gen_random_uuid() WHERE ${current}
          AND (requested IS NULL OR requested<clock_timestamp()-interval '1 minute')`;
    if(count!==1) return null;
  }
  const rows=await tx.$queryRaw<unknown[]>`SELECT "threadId",revision,app,outcome,note,snapshot,requested,checked
    FROM "BuildTrackedThread" WHERE ${scope(o)} ORDER BY coalesce(requested,checked) DESC,"threadId" LIMIT 50`;
  return trackingList.parse(JSON.parse(JSON.stringify(rows)));
}

// A claim is valid only for this owner generation and a single metadata read.
export async function trackedPoll(tx:Tx,project:string,owner:(tx:Tx,p:string,u:string)=>Promise<Owner|undefined>,
  result?:z.infer<typeof trackResult>) {
  const match=result ? Prisma.sql`claim=${result.claim}::uuid AND "threadId"=${result.inspect}::uuid
      AND "claimAt">clock_timestamp()-interval '60 seconds'`
    : Prisma.sql`requested IS NOT NULL AND requested>clock_timestamp()-interval '5 minutes'
      AND (claim IS NULL OR "claimAt"<clock_timestamp()-interval '60 seconds')`;
  const [row]=await tx.$queryRaw<Entry[]>`SELECT * FROM "BuildTrackedThread" WHERE "projectId"=${project} AND ${match}
    ORDER BY requested LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if(!row) return null;
  const who=await owner(tx,project,row.userId);
  const allowed=who && who.ownerVersion===row.ownerVersion && who.accountVersion===row.accountVersion;
  const key=Prisma.sql`${scope(row)} AND "threadId"=${row.threadId}::uuid`;
  if(!allowed || result) {
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET requested=NULL,checked=clock_timestamp(),claim=NULL,"claimAt"=NULL,
        snapshot=${allowed && result?.snapshot ? JSON.stringify(result.snapshot) : null}::jsonb,
        revision=gen_random_uuid() WHERE ${key}`;
    return allowed ? {ok:true} : null;
  }
  const claim=randomUUID();
  await tx.$executeRaw`UPDATE "BuildTrackedThread" SET claim=${claim}::uuid,"claimAt"=clock_timestamp() WHERE ${key}`;
  return {inspect:row.threadId,claim};
}
