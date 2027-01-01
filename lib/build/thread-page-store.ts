import "server-only";
import {Prisma} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {readLinkedPublications} from "./chat-task-server";
import {confirmedProductSubject} from "./product-identity-store";
import {verifyOwnerJournal} from "./product-memory-store";
import {remoteKey,unbound} from "./thread-storage";
import {archiveTicket,archivePage,threadDetail,storedWorkLinks,workLinks} from "./thread-pages";
import {matchesCompletedRun,type TrackCommand,type trackResult,type TrackedThread} from "./tracked-threads";

type Tx=Prisma.TransactionClient;
type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
const scope=(o:Owner)=>Prisma.sql`"projectId"=${o.projectId} AND "userId"=${o.userId} AND "ownerVersion"=${o.ownerVersion}::uuid AND "accountVersion"=${o.accountVersion}`;
const request=archiveTicket.extend({state:z.enum(["pending","failed","complete"]),claim:z.string().uuid().optional(),at:z.number().optional()});
type Entry=Owner & Pick<TrackedThread,"snapshot"|"knowledge"|"progress"|"app"|"requested"|"analysis"> &
  {threadId:string;launchId:string|null;revision:string;workLinks:unknown;archiveRequest:unknown};
async function decisions(tx:Tx,projectId:string,app:"estio"|"substo",links:z.infer<typeof workLinks>){
  const rules=[];
  for(const ref of links.rules){
    const subjectId=ref.subjectId;
    const node=await tx.buildNode.findUnique({where:{projectId_id:{projectId,id:subjectId}},select:{id:true,spec:true,revision:true}});
    if(!node) continue;
    const journal=await tx.buildMemoryEvent.findMany({where:{projectId,subjectId,app},orderBy:{position:"asc"},take:1025});
    if(journal.length>1024) continue;
    try{
      const subject=confirmedProductSubject(projectId,node);
      const current=verifyOwnerJournal({projectId,subjectId,app,subjects:[subject]},journal).current;
      const rule=current.find(r=>r.recordId===ref.recordId && r.revision===ref.revision && r.kind==="decision");
      if(rule) rules.push({subjectId,name:subject.name,revision:rule.revision,text:rule.text});
    }catch{ /* Unverified journals never establish a current decision. */ }
  }
  return {rules,missing:links.rules.length-rules.length};
}

async function evidence(tx:Tx,row:Entry){
  const links=row.app==="project"?undefined:storedWorkLinks.safeParse(row.workLinks).data;
  const report=row.progress??row.knowledge;
  const candidates=!row.requested && !row.analysis && matchesCompletedRun(row.snapshot,report)
    ? z.array(z.string().regex(/^[0-9a-f]{9,40}$/)).max(32).safeParse(report?.coverage?.commits).data : undefined;
  if(!links && !candidates?.length) return {links:null};
  const releases=await readLinkedPublications(links?[links.commit,...links.additional??[]]:[],candidates);
  return {releases,links:links && row.app!=="project" ? {...releases.linked[0],
    ...await decisions(tx,row.projectId,row.app,links)} : null};
}
export async function privateThread(tx:Tx,o:Owner,c:Extract<TrackCommand,{kind:"archive"|"detail"|"link"}>){
  const key=Prisma.sql`${scope(o)} AND ${remoteKey}=${c.threadId} AND ${unbound}`;
  const [row]=await tx.$queryRaw<Entry[]>`SELECT * FROM "BuildTrackedThread" WHERE ${key} FOR UPDATE`;
  if(!row?.snapshot) return null;
  if(c.kind==="detail"){
    const state=request.safeParse(row.archiveRequest).data;
    const pages=state ? await tx.$queryRaw<{payload:unknown;count:number;omitted:number}[]>`SELECT
      (jsonb_agg(payload) FILTER (WHERE cursor=${c.cursor} AND ${!c.summaryOnly}))->0 AS payload,
      sum(jsonb_array_length(payload->'messages'))::int AS count,sum((payload->>'omitted')::int)::int AS omitted
      FROM "BuildThreadPage" WHERE ${scope(o)} AND "threadId"=${row.threadId}::uuid AND generation=${state.generation}::uuid` : [];
    return threadDetail.parse({state:state?.state??"none",updated:state?.updated??null,page:pages[0]?.payload??null,
      count:pages[0]?.count??0,omitted:pages[0]?.omitted??0,...await evidence(tx,row)});
  }
  if(c.revision!==row.revision) return null;
  if(c.kind==="link"){
    if(row.app!=="project" && row.app!==c.app) return null;
    const previous=storedWorkLinks.safeParse(row.workLinks).data;
    if(row.workLinks!=null && !previous) return null;
    if((await decisions(tx,o.projectId,c.app,c.links)).missing) return null;
    if(!(await readLinkedPublications([c.links.commit])).linked[0].publication) return null;
    // Never let an empty decision list from a release-only request detach
    // previously linked guidance. Replays with the same commit are idempotent.
    const rules=new Map([...previous?.rules??[],...c.links.rules].map(r=>[JSON.stringify([r.subjectId,r.recordId]),r]));
    const commits=[...new Set([previous?.commit??c.links.commit,...previous?.additional??[],c.links.commit])];
    const merged=storedWorkLinks.safeParse({commit:commits[0],rules:[...rules.values()],
      ...(commits.length>1?{additional:commits.slice(1)}:{})}).data;
    if(!merged) return null;
    if(previous && JSON.stringify(merged)===JSON.stringify(previous)) return {ok:true};
    const changed=await tx.$executeRaw`UPDATE "BuildTrackedThread" SET "workLinks"=${JSON.stringify(merged)}::jsonb,
      app=${c.app},revision=gen_random_uuid() WHERE ${key}`;
    if(changed!==1) return null;
  } else {
    const {environment,updated,runs}=row.snapshot;
    const prev=request.safeParse(row.archiveRequest).data;
    if(prev?.updated===updated && prev.state!=="failed") return {ok:true};
    const value=prev?.updated===updated ? {...prev,state:"pending",claim:undefined,at:undefined} :
      {environment,updated,runs,cursor:-1,generation:randomUUID(),state:"pending"};
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET "archiveRequest"=${JSON.stringify(value)}::jsonb WHERE ${key}`;
  }
  return {ok:true};
}

export async function pagePoll(tx:Tx,project:string,owner:(tx:Tx,p:string,u:string)=>Promise<Owner|undefined>,
    result?:z.infer<typeof trackResult>){
  const [r]=await tx.$queryRaw<Entry[]>`SELECT * FROM "BuildTrackedThread" WHERE "projectId"=${project} AND ${unbound}
    AND "archiveRequest"->>'state'='pending' AND ${result?Prisma.sql`${remoteKey}=${result.inspect} AND "archiveRequest"->>'claim'=${result.claim}`:
      Prisma.sql`coalesce(("archiveRequest"->>'at')::bigint,0)<${Date.now()-90000}`} LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if(!r) return null;
  const who=await owner(tx,project,r.userId);
  const valid=who?.ownerVersion===r.ownerVersion && who?.accountVersion===r.accountVersion;
  const {state,claim,at,...ticket}=request.parse(r.archiveRequest);
  const key=Prisma.sql`${scope(r)} AND "threadId"=${r.threadId}::uuid`;
  if(!valid || !r.snapshot || r.snapshot.updated!==ticket.updated || r.snapshot.environment!==ticket.environment){
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET "archiveRequest"="archiveRequest"||'{"state":"failed"}' WHERE ${key}`;
    return null;
  }
  if(!result){
    const claim=randomUUID();
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET "archiveRequest"="archiveRequest"||${JSON.stringify({claim,at:Date.now()})}::jsonb WHERE ${key}`;
    return {claim,inspect:r.launchId??r.threadId,archive:ticket};
  }
  if(!at || Date.now()-at>90000 || JSON.stringify(result.archive)!==JSON.stringify(archiveTicket.parse(ticket))) return null;
  const p=result.page;
  if(p){
    let last=ticket.cursor;
    for(const m of p.messages){if(m.position<=last) return null;last=m.position;}
    if(p.next!==null && (p.next<=ticket.cursor || p.next<last)) return null;
    await tx.$executeRaw`INSERT INTO "BuildThreadPage" ("projectId","userId","ownerVersion","accountVersion","threadId",generation,cursor,payload)
      VALUES (${project},${r.userId},${r.ownerVersion}::uuid,${r.accountVersion},${r.threadId}::uuid,${ticket.generation}::uuid,
        ${ticket.cursor},${JSON.stringify(archivePage.parse(p))}::jsonb)`;
    if(p.next===null) await tx.$executeRaw`DELETE FROM "BuildThreadPage" WHERE ${key} AND generation<>${ticket.generation}::uuid`;
  }
  const next={...ticket,cursor:p?.next??ticket.cursor,state:!p?"failed":p.next===null?"complete":"pending"};
  await tx.$executeRaw`UPDATE "BuildTrackedThread" SET "archiveRequest"=${JSON.stringify(next)}::jsonb WHERE ${key}`;
  return {ok:true};
}
