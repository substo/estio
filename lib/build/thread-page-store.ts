import "server-only";
import {Prisma} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {changes} from "./chat-task-server";
import {confirmedProductSubject} from "./product-identity-store";
import {verifyOwnerJournal} from "./product-memory-store";
import {remoteKey,unbound} from "./thread-storage";
import {archiveTicket,archivePage,threadDetail,workLinks} from "./thread-pages";
import type {TrackCommand,trackResult} from "./tracked-threads";

type Tx=Prisma.TransactionClient;
type Owner={projectId:string;userId:string;ownerVersion:string;accountVersion:string};
const scope=(o:Owner)=>Prisma.sql`"projectId"=${o.projectId} AND "userId"=${o.userId} AND "ownerVersion"=${o.ownerVersion}::uuid AND "accountVersion"=${o.accountVersion}`;
const request=archiveTicket.extend({state:z.enum(["pending","failed","complete"]),claim:z.string().uuid().optional(),at:z.number().optional()});
type Entry=Owner & {threadId:string;launchId:string|null;revision:string;app:string;workLinks:unknown;archiveRequest:unknown;
  snapshot:{environment:string;updated:string;runs:number}|null};
async function resolve(tx:Tx,projectId:string,app:string,input:unknown){
  if(app!=="estio" && app!=="substo") return null;
  const links=workLinks.safeParse(input).data;
  if(!links) return null;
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
  const publication=(await changes([],{head:links.commit})).publication;
  return {commit:links.commit,publication:publication??null,rules,missing:links.rules.length-rules.length};
}
export async function privateThread(tx:Tx,o:Owner,c:Extract<TrackCommand,{kind:"archive"|"detail"|"link"}>){
  const key=Prisma.sql`${scope(o)} AND ${remoteKey}=${c.threadId} AND ${unbound}`;
  const [row]=await tx.$queryRaw<Entry[]>`SELECT * FROM "BuildTrackedThread" WHERE ${key} FOR UPDATE`;
  if(!row?.snapshot) return null;
  if(c.kind==="detail"){
    const state=request.safeParse(row.archiveRequest).data;
    const pages=state ? await tx.$queryRaw<{payload:unknown;count:number;omitted:number}[]>`SELECT
      (jsonb_agg(payload) FILTER (WHERE cursor=${c.cursor}))->0 AS payload,
      sum(jsonb_array_length(payload->'messages'))::int AS count,sum((payload->>'omitted')::int)::int AS omitted
      FROM "BuildThreadPage" WHERE ${scope(o)} AND "threadId"=${row.threadId}::uuid AND generation=${state.generation}::uuid` : [];
    return threadDetail.parse({state:state?.state??"none",updated:state?.updated??null,page:pages[0]?.payload??null,
      count:pages[0]?.count??0,omitted:pages[0]?.omitted??0,links:await resolve(tx,o.projectId,row.app,row.workLinks)});
  }
  if(c.revision!==row.revision) return null;
  if(c.kind==="link"){
    if(row.app!=="project" && row.app!==c.app) return null;
    const links=await resolve(tx,o.projectId,c.app,c.links);
    if(!links?.publication || links.missing) return null;
    await tx.$executeRaw`UPDATE "BuildTrackedThread" SET "workLinks"=${JSON.stringify(c.links)}::jsonb,
      app=${c.app},revision=gen_random_uuid() WHERE ${key}`;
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
