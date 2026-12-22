import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { publishedLookup } from "./chat-task-server";
import { activePlanner, linkedFilingPlan } from "./owner-chat-store";
import type { ChatRequest } from "./owner-chat-api";
import { ownerMode, type BuildAdmin } from "./project-access";
import { lockedPlanningNote, type PinnedLibraryOwner, type SavedNote } from "./review-note-history";
import { currentRoutingSelection } from "./routing-association";
import { planningOffer } from "./routing-clarification-api";
import { verified, type ClarificationReaders } from "./routing-outcome-choice";
import type { RoutingPreviewRequest } from "./routing-owner-preview-api";
import { currentRequest } from "./routing-owner-status";
import { projectRoutingWork } from "./routing-work-evidence";

type Tx = Prisma.TransactionClient;
type Send = Extract<ChatRequest,{action:"send"}>;
type Readers = Pick<ClarificationReaders,"coverage"|"history"> & {planning(eventId:string):unknown};
const permit = z.object({
  mode:z.literal("review"), worker:z.literal("online"),
  policyRevision:z.number().int().positive().safe(), limitPerDay:z.number().int().min(1).max(100),
}).strict();

// Local absence alone never means that no discussion exists. Require the
// independent history, complete inventory and explicit planning policy too.
async function basis(tx:Tx, note:SavedNote, authorId:string, projectId:string, input:RoutingPreviewRequest,
  readers:Readers, phase:"preview"|"submit") {
  const { eventId, classificationRevision } = input;
  if (projectId !== "estio-pilot" || note.edition !== "estio" || note.eventId !== eventId) return;
  const event = { projectId, editionKey:"estio", eventId } as const;
  const filing = await currentRequest(tx,{...event,authorId},note);
  if (!filing?.target || filing.revision !== classificationRevision) return;
  const selected = await currentRoutingSelection(tx,event,authorId);
  if (selected?.disposition !== "request" || selected.selection.revision !== classificationRevision) return;
  const { subject } = selected.selection;
  if (subject.id !== filing.target.id || subject.revision !== filing.target.revision) return;
  const work = await projectRoutingWork(tx,event,selected.selection,true);
  if (work.status !== "observed" || work.bindings.length || work.snapshot.conversations.length) return;
  const scope = {...event, authorId, classificationRevision, subject, recordedAt:note.recordedAt};
  const policy = () => {
    if (verified(readers.history(eventId),scope) !== "verified-unsent" ||
        !same(verified(readers.coverage(eventId),scope), {complete:true,open:[]})) return;
    const result = permit.safeParse(verified(readers.planning(eventId),scope));
    return result.success ? result.data : undefined;
  };
  const grant = policy();
  if (!grant || !await activePlanner(tx,projectId)) return;
  const control=await tx.buildControl.findUnique({where:{id:"build"},select:{projectId:true,paused:true,revision:true}});
  if (!control || control.projectId!==projectId || control.paused || control.revision!==grant.policyRevision) return;
  if (phase==="submit") {
    // The Mac can take the row just before expiry. Wait for its claim before
    // the next READ COMMITTED statement judges the queue. Lock fresh rows
    // too, since the two-minute boundary can pass between statements.
    await tx.$queryRaw`SELECT 1 FROM "BuildChatTurn"
      WHERE "projectId"=${projectId} AND app='estio' AND "productId"=${subject.id}
        AND ordinal=1 AND status='queued' AND workflow IS NOT NULL
      ORDER BY id FOR SHARE`;
  }
  // Include other owners without exposing their tasks. Count all project
  // plans against the cap. A completed release never removes its budget cost.
  const [check] = await tx.$queryRaw<{busy:boolean; capped:boolean; requested:string[] | null}[]>`
    WITH latest AS (
      SELECT DISTINCT ON ("threadId") status, workflow, ordinal, created, claim, "t3Thread", "t3Run" FROM "BuildChatTurn"
      WHERE "projectId"=${projectId} AND app='estio' AND "productId"=${subject.id}
      ORDER BY "threadId",ordinal DESC
    ), outstanding AS (
      SELECT CASE WHEN status='answered' AND workflow @> '{"stage":"ship","result":{"ok":true}}'
             THEN workflow->>'head' END AS requested
      FROM latest WHERE workflow IS NOT NULL AND NOT (
        workflow @> '{"declined":true}' OR workflow @> '{"cancelled":true}' OR
        (status='uncertain' AND workflow @> '{"interrupt":"stopped","paused":true}'
          AND "t3Thread" IS NOT NULL AND "t3Run" IS NOT NULL) OR
        (ordinal=1 AND "t3Thread" IS NULL AND "t3Run" IS NULL AND
          (status='blocked' OR (status='queued' AND claim IS NULL AND created<clock_timestamp()-interval '2 minutes'))))
    )
    SELECT EXISTS (SELECT 1 FROM outstanding WHERE requested IS NULL) AS busy,
      (SELECT array_agg(DISTINCT requested) FROM outstanding WHERE requested IS NOT NULL) AS requested,
      (SELECT count(*) FROM "BuildChatTurn" WHERE "projectId"=${projectId}
      AND ordinal=1 AND workflow->>'stage'='plan' AND created >= clock_timestamp()-interval '24 hours')
      >= ${grant.limitPerDay} AS capped`;
  if (!check || check.busy || check.capped) return;
  // A keeper handoff can still be waiting for publication. Match the same
  // accepted release history used by Work, including an earlier publication.
  if (check.requested?.length) {
    const published = await publishedLookup();
    if (!check.requested.every(head => published(head))) return;
  }
  if (!same(grant,policy())) return;
  return { scope, grant, current:()=>same(grant,policy()) };
}

type Proof = NonNullable<Awaited<ReturnType<typeof basis>>>;
type Held = Pick<Proof,"scope"|"grant"> & { authority:string; expires:number; input:RoutingPreviewRequest };

// One enrolled host owns these short-lived offers. Losing the process or
// withdrawing the enrollment requires another preview. Never retain note text.
export function planningReview(readers:Readers) {
  const held = new Map<string,Held>();
  return {
    async lookup(owner:PinnedLibraryOwner,input:RoutingPreviewRequest) {
      if (ownerMode() !== "lookup") return null;
      const {eventId, classificationRevision} = input;
      return owner.run(eventId,false,async(tx,note,author,project)=>{
        if (project!=="estio-pilot" || note.edition!=="estio" || note.eventId!==eventId) return null;
        const selected=await currentRoutingSelection(tx,{projectId:project,eventId,editionKey:"estio"},author);
        if (selected?.disposition!=="request" || selected.selection.revision!==classificationRevision) return null;
        const {id,revision}=selected.selection.subject;
        const product={id,revision};
        const linked=await linkedFilingPlan(tx,owner.actor,project,eventId,classificationRevision,product);
        return linked ? {kind:"filing-plan",classificationRevision,product,...linked} : null;
      });
    },
    async offer(owner:PinnedLibraryOwner,input:RoutingPreviewRequest) {
      if (ownerMode() !== "lookup") return;
      const result = await owner.run(input.eventId,false,(tx,note,author,project)=>
        basis(tx,note,author,project,input,readers,"preview"));
      if (!result || !result.current()) return;
      const now=Date.now();
      for (const [id,item] of held) if (item.expires<=now) held.delete(id);
      if (held.size>=256) return;
      const {scope,grant}=result;
      const offer=randomUUID();
      held.set(offer,{authority:owner.authority,scope,grant,input,expires:now+5*60_000});
      return planningOffer.parse({advice:"plan",offer,classificationRevision:input.classificationRevision,
        product:{id:scope.subject.id,revision:scope.subject.revision}});
    },
    async consume(tx:Tx,request:Request,actor:BuildAdmin,input:Send) {
      const offer=input.fromFiling;
      if (!offer) return;
      const saved=held.get(offer);
      if (!saved || saved.expires<=Date.now() || saved.scope.authorId!==actor.internalUserId ||
          input.product?.id!==saved.scope.subject.id || input.product.revision!==saved.scope.subject.revision) return;
      held.delete(offer);
      const note=await lockedPlanningNote(tx,request,actor,saved.scope.eventId,saved.authority);
      if (!note) return;
      const next=await basis(tx,note,actor.internalUserId,saved.scope.projectId,saved.input,readers,"submit");
      if (!next || !same(next.scope,saved.scope) || !same(next.grant,saved.grant)) return;
      return {
        valid:()=>saved.expires>Date.now() && next.current(),
        // Invoked only after a new insert, in the same transaction. The
        // browser supplies neither the source identifiers nor a prior task.
        async link() {
          const {projectId,eventId,classificationRevision}=next.scope;
          await tx.$executeRaw`INSERT INTO public."BuildReviewPlanLink"
            ("turnId","projectId","eventId","classificationRevision")
            VALUES (${input.turnId}::uuid,${projectId},${eventId},${classificationRevision})`;
        },
      };
    },
  };
}
