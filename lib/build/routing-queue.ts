import "server-only";
import {createHash,createPublicKey,randomUUID,sign,verify,type KeyObject} from "node:crypto";
import {isDeepStrictEqual as same} from "node:util";
import type {Prisma} from "@prisma/client";
import db from "../db";
import {lockBuildLedger} from "./store";
import {ownerMode} from "./project-access";
import {ownerRoutingEnabled} from "./owner-filing-access";
import {deferredOwner,type PinnedLibraryOwner} from "./review-note-history";
import {currentRoutingSelection} from "./routing-association";
import {currentRequest} from "./routing-owner-status";
import {projectRoutingWork} from "./routing-work-evidence";
import type {RoutingBasis} from "./routing-owner-preview";
import {queueCandidates,type ClarificationReaders} from "./routing-outcome-choice";
import type {ConditionalDestination,Permit,reviewHandoff} from "./routing-handoff";
import {lockedInspection} from "./routing-inspection";
import {inspectTalkDestination} from "./talk-destination";
import {firstReference} from "./routing-inbox";
import {receiptFingerprint,type TransactionalReceiver} from "./routing-destination";
import {receiverGeneration,routingPermitDigest} from "./routing-postgres";
import type {RoutingPreviewRequest} from "./routing-owner-preview-api";

type Tx=Prisma.TransactionClient;
type Selection=NonNullable<ReturnType<ReturnType<typeof reviewHandoff>["waiting"]>>;
type Row={
  id:string;generation:string;event:string;author:string;talk:string;revision:number;
  authority:string;binding:string;session_digest:string;expires:bigint;signature:string;
};
export type QueuePolicy={
  signing:KeyObject;
  // Synchronous veto from a fresh, independent host session lookup. A missing
  // result, including after process restart, must fail closed.
  active:(author:string,sessionDigest:string)=>boolean;
};
const projectId="estio-pilot",editionKey="estio";
const hash=(text:string)=>createHash("sha256").update(text).digest("hex");
export const sessionDigest=(session:string)=>hash("library-wait-v1/"+session);
function bytes(r:Omit<Row,"signature">) {
  return Buffer.from(JSON.stringify(["dearbuild-wait-v1",r.id,r.generation,r.event,r.author,r.talk,
    r.revision,r.authority,r.binding,r.session_digest,String(r.expires)]));
}
function permit(authorId:string,basis:RoutingBasis,item:Selection["comparison"]["purposes"][number]):Permit {
  const {assignment:a,revision,text}=item;
  const {eventId,classificationRevision}=basis.input.snapshot;
  return {projectId,eventId,classificationRevision,recordedAt:basis.input.receipt.recordedAt,authorId,
    assignmentId:a.assignmentId,admission:a.admissionId,purposeRevision:revision,purposeDigest:hash(text),
    policyRevision:a.policyRevision,workerId:a.binding.workerId,talkId:a.talkId,threadId:a.threadId,
    previousRun:a.latestRunId,environment:a.binding.environmentId,remoteProject:a.binding.t3ProjectId,profile:a.profile.id};
}

// Only a native enrollment with atomic append can own deferred delivery.
// No HTTP request, raw session, note text, goal or private purpose is retained.
export function routingQueue(receiver:TransactionalReceiver,policy:QueuePolicy,readers:ClarificationReaders,
  destination:ConditionalDestination,enrolled:()=>boolean) {
  const enrolledGeneration=receiverGeneration(receiver);
  const key=createPublicKey(policy.signing);
  const signer=receiptFingerprint(key);
  if(!enrolledGeneration || signer!==receiptFingerprint(receiver.receiptKey)) throw new Error("Unbound routing queue");
  const generation=enrolledGeneration;
  const live=()=>enrolled() && ownerRoutingEnabled() && ownerMode()==="lookup";
  const allowed=(r:Row)=>live() && r.generation===generation && r.expires>BigInt(Date.now()) &&
    verify(null,bytes(r),key,Buffer.from(r.signature,"base64url")) && policy.active(r.author,r.session_digest)===true;

  async function outstanding(tx:Tx,event:string) {
    const [row]=await tx.$queryRaw<Row[]>`
      SELECT * FROM dearbuild_destination.waiting(${generation}::uuid,${event}::uuid)`;
    return row;
  }

  async function snapshot(tx:Tx,r:Row) {
    if(!allowed(r) || await tx.buildRoutingAttempt.findFirst({where:{projectId,eventId:r.event},select:{sequence:true}})) return;
    const [gate]=await tx.$queryRaw<{expires:bigint|null}[]>`
      SELECT dearbuild_destination.wait_window(${generation}::uuid,${signer},false) AS expires`;
    if(!gate?.expires) return;
    const event={projectId,editionKey,eventId:r.event} as const;
    const {versions,note}=await deferredOwner(tx,r.author,r.event);
    if(hash(JSON.stringify(versions))!==r.authority) return;
    const current=await currentRequest(tx,{...event,authorId:r.author},note);
    const selection=await currentRoutingSelection(tx,event,r.author);
    if(!current?.target || current.revision!==r.revision || selection?.disposition!=="request" ||
        selection.selection.revision!==r.revision) return;
    const subject=selection.selection.subject;
    if(subject.app!==editionKey || subject.id!==current.target.id || subject.revision!==current.target.revision) return;
    const work=await projectRoutingWork(tx,event,selection.selection);
    if(work.status!=="observed") return;
    const basis:RoutingBasis={bindings:work.bindings,versions:work.versions,authority:versions,
      delivery:{state:"unknown",reason:"held"},input:{
        receipt:{...event,recordedAt:note.recordedAt,status:"accepted"},
        association:{...selection.selection,disposition:"request",outcome:"unclear"},
        delivery:{...event,state:"unknown"},snapshot:work.snapshot}};
    const selected=()=>queueCandidates(basis,r.author,readers)?.find(c=>c.talkId===r.talk);
    const item=selected(),talk=work.snapshot.conversations.find(c=>c.talkId===r.talk);
    if(!item || !talk || !item.assignment.profile.enabled || talk.state==="waiting" || talk.state==="error" ||
       talk.work.some(stage=>stage==="blocked" || stage==="awaiting-review")) return;
    const scope=Object.freeze(permit(r.author,basis,item));
    if(routingPermitDigest(scope)!==r.binding) return;
    const control=await lockedInspection(tx,projectId,r.talk,{...subject,app:editionKey},talk.state,item.assignment);
    if(control.paused) return;
    const fresh=()=>allowed(r) && same(selected(),item);
    if(!fresh()) return;
    return {item,scope,event,note,fresh,inspection:{state:talk.state,work:talk.work,versions:[...versions,...control.versions]}};
  }

  async function defer(owner:PinnedLibraryOwner,input:RoutingPreviewRequest,selection:Selection) {
    const {comparison,talkId}=selection;
    const item=comparison.purposes.find(c=>c.assignment.talkId===talkId);
    if(!item || !live() || comparison.sessionId!==owner.entry.sessionId ||
       comparison.basis.input.snapshot.eventId!==input.eventId ||
       comparison.basis.input.snapshot.classificationRevision!==input.classificationRevision) return null;
    return owner.run(input.eventId,true,async(tx,_note,author,project)=>{
      if(author!==comparison.authorId || project!==projectId || await outstanding(tx,input.eventId)) return null;
      const [gate]=await tx.$queryRaw<{expires:bigint|null}[]>`
        SELECT dearbuild_destination.wait_window(${generation}::uuid,${signer},true) AS expires`;
      if(!gate?.expires) return null;
      const data={id:randomUUID(),generation,event:input.eventId,author,talk:talkId,revision:input.classificationRevision,
        session_digest:sessionDigest(comparison.sessionId),authority:hash(JSON.stringify(comparison.basis.authority)),
        binding:routingPermitDigest(permit(author,comparison.basis,item)),expires:gate.expires};
      const signature=sign(null,bytes(data),policy.signing).toString("base64url");
      const state=await snapshot(tx,{...data,signature});
      if(!state || !same(item.assignment,state.item.assignment)) return null;
      const [saved]=await tx.$queryRaw<{ok:boolean}[]>`
        SELECT dearbuild_destination.wait_once(${generation}::uuid,${signer},${data.id}::uuid,${data.event}::uuid,
          ${author},${talkId},${data.revision}::integer,${data.session_digest},${data.authority},${data.binding},
          ${data.expires},${signature}) AS ok`;
      if(!saved?.ok) return null;
      if(!state.fresh()) throw new Error("Queue enrollment changed");
      return {advice:"deferred" as const,id:data.id,until:Number(data.expires),revision:data.revision};
    });
  }

  async function status(owner:PinnedLibraryOwner,input:RoutingPreviewRequest,cancel?:string) {
    if(!live()) return;
    return owner.run(input.eventId,!!cancel,async(tx,_note,author,project)=>{
      const row=await outstanding(tx,input.eventId);
      if(!row || project!==projectId || row.author!==author || !live()) return;
      if(cancel){
        if(row.id!==cancel) return;
        await finish(tx,row,"cancelled");
        return "cancelled" as const;
      }
      return {advice:"deferred" as const,id:row.id,until:Number(row.expires),revision:row.revision};
    });
  }

  async function finish(tx:Tx,row:Row,state:"held"|"cancelled"|"accepted",attempt?:string){
    const [saved]=await tx.$queryRaw<{ok:boolean}[]>`
      SELECT dearbuild_destination.end_wait(${generation}::uuid,${row.id}::uuid,${state},${attempt??null}::uuid) AS ok`;
    if(!saved?.ok) throw new Error("Wait already resolved");
  }
  async function locked(row:Row,run:(tx:Tx)=>Promise<void>){
    await db.$transaction(async tx=>{
      await lockBuildLedger(tx);
      await tx.$queryRaw`SELECT 1 FROM public."BuildProject" WHERE id=${projectId} FOR UPDATE`;
      const held=await outstanding(tx,row.event);
      if(!held || !same(held,row) || !live()) return;
      await run(tx);
    },{isolationLevel:"ReadCommitted",timeout:10000});
  }

  async function deliver(row:Row) {
    // All external reads happen outside of the transaction that appends.
    const read=()=>db.$transaction(tx=>snapshot(tx,row),{isolationLevel:"RepeatableRead"});
    const before=await read();
    if(!before) return locked(row,tx=>finish(tx,row,"held"));
    const {item,scope}=before;
    const inspect=inspectTalkDestination(item.local,row.talk,async a=>{
      const state=await read();
      if(!state || !same(a,state.item.assignment)) throw new Error("Assignment changed");
      return state.inspection;
    },item.probe);
    // A missing metadata reply must not stall every other owner. This deadline
    // wraps only the observation. Never race an append against a timer.
    let timer:ReturnType<typeof setTimeout> | undefined;
    const timeout=new Promise<"unavailable">(resolve=>{
      timer=setTimeout(()=>resolve("unavailable"),5000);
    });
    const availability=await Promise.race([inspect,timeout]).finally(()=>clearTimeout(timer));
    if(availability==="busy") return;
    if(availability!=="idle") return locked(row,tx=>finish(tx,row,"held"));
    const grant=await destination.authorize(scope);
    if(!grant) return locked(row,tx=>finish(tx,row,"held"));
    await locked(row,async tx=>{
      const state=await snapshot(tx,row);
      const {historyProofId,expires,limitPerDay}=grant;
      const [usage]=await tx.$queryRaw<{total:number}[]>`SELECT count(*)::int AS total FROM public."BuildRoutingAttempt"
        WHERE "projectId"=${projectId} AND "recordedAt">clock_timestamp()-interval '24 hours'`;
      if(!state || !same(state.inspection,before.inspection) || !same(item.assignment,state.item.assignment) ||
        state.inspection.state!=="idle" || state.inspection.work.length || usage.total>=limitPerDay ||
        !(expires>Date.now() && expires<=Number(row.expires))) return finish(tx,row,"held");
      const attemptId=randomUUID();
      const operation={...state.event,recordedAt:scope.recordedAt,action:"attempt",history:"verified-unsent",
        attempt:{attemptId,classificationRevision:row.revision,policyRevision:scope.policyRevision,workerId:scope.workerId,
          talkId:row.talk,threadDigest:hash(scope.threadId),previousReceiptId:null,historyProofId}} as const;
      const reference=JSON.stringify({kind:"library-request-reference",...state.event,classificationRevision:row.revision});
      const staged=await firstReference(tx,state.note,row.author,projectId,operation,async()=>{
        if(!state.fresh()) return false;
        const result=await destination.stage(tx,scope,operation,reference,expires);
        return result===true && state.fresh();
      });
      if(!staged) throw new Error("Routing attempt changed");
      await finish(tx,row,"accepted",attemptId);
      if(!state.fresh() || expires<=Date.now()) throw new Error("Consent expired");
    });
  }

  async function drain() {
    if(!live()) return;
    const rows=await db.$queryRaw<Row[]>`SELECT * FROM dearbuild_destination.waiting(${generation}::uuid,NULL)`;
    for(const row of rows) {
      if(!live()) return;
      try { await deliver(row); }
      catch { await locked(row,tx=>finish(tx,row,"held")); }
    }
  }
  async function summary(tx:Pick<Tx,"$queryRaw">,event:string,author:string) {
    if(!live()) return;
    const [row]=await tx.$queryRaw<{revision:number;state:string;until_ms:bigint}[]>`
      SELECT * FROM dearbuild_destination.wait_summary(${generation}::uuid,${event}::uuid,${author})`;
    if(!row || !live() || row.state==="accepted") return;
    return {state:row.state,revision:row.revision,until:Number(row.until_ms)};
  }
  return {defer,status,drain,summary,pending:async(tx:Tx,event:string)=>!!await outstanding(tx,event)};
}
