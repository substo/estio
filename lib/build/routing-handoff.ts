import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { Prisma } from "@prisma/client";
import type { ReviewHistoryEntry } from "./review-note-history";
import { createRoutingReview, type ClarificationReaders } from "./routing-outcome-choice";
import type { RoutingPreviewRequest } from "./routing-owner-preview-api";
import { stageRoutingReference, type RoutingOperation } from "./routing-inbox";
import { currentRoutingSelection } from "./routing-association";
import { lockedInspection } from "./routing-inspection";
import { projectRoutingWork } from "./routing-work-evidence";

type Tx=Prisma.TransactionClient;
type Attempt=Extract<RoutingOperation,{action:"attempt"}>;
export type Permit={
  projectId:string; eventId:string; classificationRevision:number; recordedAt:string;
  assignmentId:string; admission:string; purposeRevision:number; purposeDigest:string;
  policyRevision:number; workerId:string; talkId:string; threadId:string; previousRun:string;
  environment:string; remoteProject:string; profile:string; authorId:string;
};
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");

// An enrolled destination has to verify history and ownership independently,
// enforce its budget and atomically compare the exact expected run on consume.
// Stage stores the binding or appends to a native host in this tx. No
// direct T3 send, network calls, approval or new conversation is allowed here.
export type ConditionalDestination={
  authorize(scope:Readonly<Permit>):Promise<{historyProofId:string;expires:number;limitPerDay:number}|null>;
  stage(tx:Tx,scope:Readonly<Permit>,operation:Attempt,reference:string,expires:number):
    Promise<boolean | { release():Promise<void> }>;
};

export function reviewHandoff(readers:ClarificationReaders,destination:ConditionalDestination,
  pending?:(tx:Tx,event:string)=>Promise<boolean>) {
  const review=createRoutingReview(readers);
  return {compare:review.compare,choose:review.choose,waiting:review.waiting,
    async confirm(input:RoutingPreviewRequest,entry:ReviewHistoryEntry,raw:unknown) {
      const approved=await review.consume(input,entry,raw);
      if(!approved) return "held";
      const {purpose,basis,authorId,sessionId,currentEvidence}=approved;
      const {projectId,eventId,classificationRevision}=basis.input.snapshot;
      const {recordedAt}=basis.input.receipt;
      if(projectId!=="estio-pilot" || basis.input.snapshot.editionKey!=="estio") return "held";
      const a=purpose.assignment;
      const {policyRevision,talkId,threadId,assignmentId,admissionId,latestRunId,binding}=a;
      const {workerId,environmentId,t3ProjectId}=binding;
      const scope=Object.freeze({projectId,eventId,classificationRevision,recordedAt,authorId,
        purposeRevision:purpose.revision,purposeDigest:hash(purpose.text),assignmentId,admission:admissionId,
        policyRevision,talkId,threadId,workerId,previousRun:latestRunId,environment:environmentId,
        remoteProject:t3ProjectId,profile:a.profile.id});
      const grant=await destination.authorize(scope);
      if(!grant || !Number.isSafeInteger(grant.expires) || grant.expires<=Date.now() || !currentEvidence()) return "held";
      const {historyProofId,expires,limitPerDay}=grant;
      if(!Number.isSafeInteger(limitPerDay) || limitPerDay<1 || limitPerDay>100) return "held";
      const event={projectId:"estio-pilot",eventId,editionKey:"estio"} as const;
      const operation:Attempt={...event,recordedAt,action:"attempt",history:"verified-unsent",attempt:{
        attemptId:randomUUID(),classificationRevision,policyRevision,workerId,talkId,threadDigest:hash(threadId),
        previousReceiptId:null,historyProofId}};
      const expected=JSON.stringify([entry.actor.clerkUserId,sessionId,basis.authority]);
      const reference=JSON.stringify({kind:"library-request-reference",...event,classificationRevision});
      // This callback belongs to one confirmation, never to the shared view.
      const committed:{release?:()=>Promise<void>}={};
      const staged=await stageRoutingReference(entry.request,operation,expected,async tx=>{
        if(await pending?.(tx,eventId)) return false;
        const current=await currentRoutingSelection(tx,event,authorId);
        if(!current || current.disposition!=="request" || current.selection.revision!==classificationRevision) return false;
        const work=await projectRoutingWork(tx,event,current.selection);
        if(work.status!=="observed" || !same(work.snapshot,basis.input.snapshot) ||
            !same(work.versions,basis.versions) || !same(work.bindings,basis.bindings)) return false;
        const talk=work.snapshot.conversations.find(row=>row.talkId===talkId);
        if(!talk || current.selection.subject.app!=="estio") return false;
        const control=await lockedInspection(tx,projectId,talkId,{...current.selection.subject,app:"estio"},talk.state,a);
        if(control.paused || !a.profile.enabled) return false;
        // The project ledger lock serializes staging. Count the new attempt too.
        const [usage]=await tx.$queryRaw<{total:number}[]>`
          SELECT count(*)::int AS total FROM public."BuildRoutingAttempt"
          WHERE "projectId"=${projectId} AND "recordedAt">clock_timestamp()-interval '24 hours'`;
        if(usage.total>limitPerDay || !currentEvidence() || Date.now()>=expires) return false;
        const result=await destination.stage(tx,scope,structuredClone(operation),reference,expires);
        if(!result || !currentEvidence() || Date.now()>=expires) return false;
        if(result!==true) committed.release=result.release;
        return true;
      });
      if(!staged) return "held";
      if(!committed.release) return "queued";
      // From this point on the attempt is durable. Even if the connection
      // drops or an authority expires, recovery may only read its receipt.
      try {
        if(!currentEvidence() || Date.now()>=expires) return "uncertain";
        await committed.release();
        return "queued";
      } catch {
        return "uncertain";
      }
    }};
}
