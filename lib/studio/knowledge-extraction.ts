import { clearAgentTriage, confirmAgentTriage, runAgentTriage } from "./knowledge-triage";
import "server-only";
import { resolveStudioTextCommand } from "./text-route";
import { auth } from "@clerk/nextjs/server";
import { getStudioAccess, type StudioAccess } from "./access";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { StudioDbError } from "./db";
import { Prisma } from "@prisma/client";
import { studioDb } from "./studio-db";
import type { StudioTextRun } from "./idea-review";
import { enqueueKnowledgeIntake } from "./knowledge-curator";
import { StudioCommandError } from "./command-error";
import { readKnowledgeExtractionCommand, type ExtractionMode, type KnowledgeExtractionResult,
  type KnowledgeExtractionSnapshot } from "./knowledge-extraction-policy";
import { readKnowledgeOutlineCommand, type KnowledgeOutline } from "./knowledge-outline";
import { libraryPresentation } from "./library-presentation";
import { isLibraryVideo } from "./video-destination-policy";

const reviewUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export interface ExtractionInputs {source:{id:string;version:number;title:string};inputs:Array<{mode:ExtractionMode;inputId:string;label:string;totalUnits:number}>}
export interface ExtractionState {stale:boolean;findings:Array<{findingIndex:number;insightId:string;reused:boolean;status:string}>}
export async function getKnowledgeExtractionInputs(locationId:string,sourceId:string){
 const access=await getStudioAccess(locationId);if(!access||!reviewUuid.test(sourceId))return null;
 try {
 const inputs=await studioDb.call<ExtractionInputs>("studio_knowledge_extraction_inputs",{p_location_id:access.locationId,p_actor_app:access.app,p_clerk_user_id:access.userId,p_source_id:sourceId});
 return inputs;
 } catch(error) { if(error instanceof StudioDbError && ["22023","42501"].includes(error.code??""))return null;throw error; }
}
export function readStudioKnowledgeCommand(value: unknown) {
  if (value && typeof value === "object" && "action" in value && ["enqueueOutline", "synthesizeVideo", "retryBatch", "annotate", "approve", "triage", "curate", "intake", "confirmAgent", "clearAgent", "agentTriage"].includes(String(value.action))) {
    return readKnowledgeOutlineCommand(value as Record<string, unknown>);
  }
  return readKnowledgeExtractionCommand(value);
}

async function isVideoTakeawaySource(access: StudioAccess, sourceId: string) {
  const record = await studioDb.one<Parameters<typeof libraryPresentation>[0]>(Prisma.sql`
    select source_url, null as summary, jsonb_build_object(
      'url',payload->'url','sourceUrl',payload->'sourceUrl','source_url',payload->'source_url',
      'format',payload->'format','mediaType',payload->'mediaType','media_type',payload->'media_type',
      'transcriptionId',payload->'transcriptionId') as payload
    from studio.studio_records
    where location_id=${access.locationId} and id=${sourceId}::uuid and kind='reference' and deleted_at is null`);
  return record !== null && isLibraryVideo(libraryPresentation(record).url, record.payload);
}

type OutlineStart = Extract<ReturnType<typeof readKnowledgeOutlineCommand>, { action: "enqueueOutline" }>;

async function recoverVideoTakeawayStart(access: StudioAccess, command: OutlineStart) {
  // Match the exact admitted subscription command, without resolving a fresh route.
  const { requestId, ...intent } = command;
  const request = JSON.stringify({ ...intent, provider: "location_order", confirmRoute: true, app: access.app, actor: access.userId });
  return studioDb.one<{ outlineId: string }>(Prisma.sql`
    select o.id as "outlineId"
    from studio.studio_knowledge_outlines o
    where o.location_id=${access.locationId} and o.actor_app=${access.app} and o.actor_id=${access.userId}
      and o.source_id=${command.sourceId}::uuid and o.source_version=${command.expectedVersion}::bigint
      and (o.request-'requestId')=${request}::jsonb
      and exists (select from studio.studio_location_members m
        where (m.location_id,m.location_app,m.clerk_user_id)=(o.location_id,o.actor_app,o.actor_id))
      and (o.request_id=${requestId}::uuid or exists (
        select from studio.studio_idea_reviews r
        join studio.studio_jobs j on (j.location_id,j.id)=(r.location_id,r.job_id)
        where r.location_id=o.location_id and r.workflow='knowledge_extract' and r.snapshot->>'mode'='outline'
          and r.snapshot->>'inputId'=o.id::text and j.execution_target='device' and j.status in ('queued','running')))
    order by (o.request_id=${requestId}::uuid) desc, o.created_at desc, o.id`);
}

async function videoTakeawayQueueState(access: StudioAccess, outline: KnowledgeOutline) {
  if (!outline.batches.length) return null;
  type Reason = NonNullable<KnowledgeOutline["waitReason"]>;
  return studioDb.one<{ usesMac: boolean; waitReason: Reason | null }>(Prisma.sql`
    with batches as (
      select j.status, j.execution_target='device' and j.kind='studio.text_run'
        and r.execution_provider is not distinct from 'subscription' as uses_mac, case
        when j.status<>'queued' or j.execution_target<>'device' then null
        when d.id is null or d.seen_at is null or d.seen_at>statement_timestamp()
          or d.seen_at<=statement_timestamp()-interval '90 seconds' or d.report->>'draining'='true' then 'offline'
        when d.paused then 'paused'
        when d.report->>'knowledgeResourceVersion'='1'
          and d.report->>'knowledgeBackgroundWait' in ('memory_pressure','cpu_pressure','resource_check')
          then d.report->>'knowledgeBackgroundWait'
        when d.report#>>array['capacity',j.payload->>'provider']='false'
          or (j.last_error_code='subscription_capacity' and j.run_after>statement_timestamp()) then 'capacity'
        when exists (
          select from studio.studio_jobs active
          where active.device_id=d.id and active.status='running' and active.lease_expires_at>statement_timestamp()
        ) or exists (
          select from studio.studio_knowledge_embedding_work work
          where work.location_id=d.location_id and work.device_id=d.id and work.state='leased'
            and work.lease_expires_at>statement_timestamp()
        ) then 'busy'
      end as reason
      from studio.studio_knowledge_outlines o
      join studio.studio_idea_reviews r on r.location_id=o.location_id and r.workflow='knowledge_extract'
        and r.snapshot->>'mode'='outline' and r.snapshot->>'inputId'=o.id::text
      join studio.studio_jobs j on (j.location_id,j.id)=(r.location_id,r.job_id)
      left join studio.studio_devices d on (d.location_id,d.app,d.created_by,d.id)=(o.location_id,o.actor_app,o.actor_id,j.device_id)
        and d.revoked_at is null
      where o.location_id=${access.locationId} and o.id=${outline.id}::uuid and o.actor_app=${access.app}
        and o.actor_id=${access.userId} and j.created_by_clerk_user_id=o.actor_id
        and r.id in (${Prisma.join(outline.batches.map(batch => Prisma.sql`${batch.reviewId}::uuid`))})
        and exists (select from studio.studio_location_members m
          where (m.location_id,m.location_app,m.clerk_user_id)=(o.location_id,o.actor_app,o.actor_id))
    )
    select bool_and(uses_mac) as "usesMac",
      case when bool_and(status='queued' and reason is not null) filter (where status in ('queued','running'))
        and count(distinct reason)=1 then min(reason) end as "waitReason"
    from batches having count(*)>0`);
}

export async function executeKnowledgeExtraction(locationId:string,command:ReturnType<typeof readStudioKnowledgeCommand>){
 const access=await requireOwnStudioCommandLocation(locationId);
 if (command.action === "synthesizeVideo") {
   try {
     return await studioDb.call<{ outlineId: string; jobId: string | null }>("studio_start_video_synthesis", {
       p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_command: command,
     });
   } catch (error) {
     if (error instanceof StudioDbError) {
       if (error.code === "P0002") throw new StudioCommandError("Choose a current, completed Library video read.", 409);
       if (error.code === "P2020") throw new StudioCommandError("Use Studio Companion 103 or later with Text work and a ready subscription in this Location’s AI order.", 409);
       if (error.code === "P2012") throw new StudioCommandError("Wait for a video synthesis to finish and try again.", 409);
       if (error.code === "23505") throw new StudioCommandError("This request was already used. Reload and try again.", 409);
     }
     throw error;
   }
 }
 if (command.action === "intake") {
   try {
     const jobId = await enqueueKnowledgeIntake({
       locationId: access.locationId, recordId: command.sourceId, subjectId: command.subjectId, authority: "community",
     }, { db: studioDb, app: access.app, actorId: access.userId });
     if (!jobId) throw new StudioCommandError("Your paired Mac is not ready to read this source. Open Studio on the Mac and try again.", 409);
     return { jobId };
   } catch (error) {
     if (error instanceof StudioDbError && error.code === "P0002") {
       throw new StudioCommandError("Choose an available subject and a saved source with evidence.", 409);
     }
     throw error;
   }
 }
 if (command.action === "confirmAgent") return confirmAgentTriage(access.locationId, command.requestId, command.outlineId, command.keys);
 if (command.action === "clearAgent") return clearAgentTriage(access.locationId, command.outlineId, command.keys);
 if (command.action === "agentTriage") return runAgentTriage(access.locationId, command.outlineId, command.subjectId);
 if (command.action === "curate") {
   try {
     const jobId = await studioDb.call<string>("studio_queue_knowledge_curate", {
       p_location: access.locationId, p_app: access.app, p_actor: access.userId,
       p_outline: command.outlineId, p_subject: command.subjectId, p_watch: null, p_authority: "community", p_apply_now: command.applyNow,
     });
     return { jobId };
   } catch (error) {
     if (error instanceof StudioDbError && error.code === "P0002") {
       throw new StudioCommandError("Choose an available subject and a current, completed review.", 409);
     }
     if (error instanceof StudioDbError && error.code === "42501" && command.applyNow) {
       throw new StudioCommandError("A Location owner or admin can use Apply now.", 403);
     }
     throw error;
   }
 }
 if (command.action === "enqueueOutline" || command.action === "retryBatch" || command.action === "annotate" || command.action === "approve" || command.action === "triage") {
   const rpc = command.action === "enqueueOutline" ? "studio_enqueue_knowledge_outline" : command.action === "retryBatch" ? "studio_retry_knowledge_outline_batch" : "studio_change_knowledge_outline";
   try {
     return await studioDb.call(rpc, { p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_command: command.action === "enqueueOutline" ? await resolveStudioTextCommand(access, "knowledge_extract", command) : command });
   } catch (error) {
     if (command.action === "enqueueOutline" && command.provider === "subscription") {
       const code = error instanceof StudioDbError ? error.code : undefined;
       const macUnavailable = code === "P2011" || code === "P2020" || (error instanceof StudioCommandError && error.status === 409);
       const uncertain = error instanceof StudioDbError && (!code || code.startsWith("08") || code === "57014");
       if ((macUnavailable || uncertain || code === "P2012" || code === "40P01")
         && await isVideoTakeawaySource(access, command.sourceId).catch(() => false)) {
         const existing = await recoverVideoTakeawayStart(access, command).catch(() => null);
         if (existing) return existing;
         if (macUnavailable) {
           throw new StudioCommandError("Your paired Mac is not ready. Open Studio Companion on your Mac and try again. If this keeps happening, check Text work and your AI sign-in.", 409);
         }
       }
     }
     if (error instanceof StudioDbError) {
       if (error.code === "P2010") throw new StudioCommandError("This evidence exceeds the full extraction limit. Save it as shorter sources and try again.");
       if (error.code === "P2020" && command.action === "enqueueOutline" && command.provider === "subscription") {
         throw new StudioCommandError("Use a ready paired Mac running Studio Companion 26 or newer to extract knowledge.", 409);
       }
       if (error.code === "P2011") throw new StudioCommandError("Your updated paired Mac must be online with Text work, subscription sign-in and capacity.");
       if (error.code === "40001" && command.action === "retryBatch") throw new StudioCommandError("This batch already changed. Reload to see its current state.", 409);
       if (error.code === "P2012") throw new StudioCommandError("Extraction is already processing for this source, or the Location queue is full.", 409);
     }
     throw error;
   }
 }
 const authority={p_location_id:access.locationId,p_actor_app:access.app,p_clerk_user_id:access.userId,p_request_id:command.requestId,p_expected_version:command.expectedVersion};
 if(command.action==="enqueue")return studioDb.call("studio_enqueue_routed_text_run",{p_location_id:access.locationId,p_actor_app:access.app,p_clerk_user_id:access.userId,p_workflow:"knowledge_extract",p_command:await resolveStudioTextCommand(access, "knowledge_extract", command)});
 return studioDb.call("studio_apply_knowledge_extraction",{...authority,p_review_id:command.reviewId,p_finding_indexes:command.findingIndexes,p_confirm_pending:command.confirmPending});
}
export async function getKnowledgeExtraction(locationId:string,reviewId:string){
 const access=await getStudioAccess(locationId);if(!access||!reviewUuid.test(reviewId))return null;
 const review=await studioDb.one<StudioTextRun<KnowledgeExtractionResult,KnowledgeExtractionSnapshot>>(Prisma.sql`
  select id,job_id,model,prompt_version,snapshot,result,created_at,completed_at,stale_at_completion
  from studio.studio_idea_reviews where location_id=${access.locationId} and id=${reviewId}::uuid and workflow='knowledge_extract' and snapshot->>'mode' in ('outline','record_text','source_units','upload_transcript')`);
 if(!review)return null;
 const [state,jobs]=await Promise.all([
  studioDb.call<ExtractionState>("studio_knowledge_extraction_state",{p_location_id:access.locationId,p_actor_app:access.app,p_clerk_user_id:access.userId,p_review_id:reviewId}),
  studioDb.rows<{status:string;last_error_message:string|null}>(Prisma.sql`
   select status,last_error_message from studio.studio_jobs where location_id=${access.locationId} and id=${review.job_id}::uuid limit 1`),
 ]);
 return {review,state,job:jobs[0]};
}

export async function getKnowledgeOutline(locationId: string, outlineId: string) {
  const access = await getStudioAccess(locationId);
  if (!access || !reviewUuid.test(outlineId)) return null;
  const outline = await studioDb.call<KnowledgeOutline | null>("studio_get_knowledge_outline", {
    p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_outline: outlineId,
  });
  if (!outline) return null;
  const impersonating = Boolean((await auth()).actor);
  const view = impersonating ? { ...outline, triage: {}, agentTriage: {} } : outline;
  if (!await isVideoTakeawaySource(access, outline.sourceId).catch(() => false)) return view;
  const queue = impersonating ? null : await videoTakeawayQueueState(access, outline).catch(() => null);
  const queued = outline.batches.some(batch => batch.status === "queued") && !outline.batches.some(batch => batch.status === "running");
  return {
    ...view,
    ...(queue ? { usesMac: queue.usesMac } : {}),
    ...(queued && queue?.waitReason ? { waitReason: queue.waitReason } : {}),
    batches: view.batches.map(batch => batch.error ? { ...batch, error: ["failed", "cancelled", "dead"].includes(batch.status)
      ? "Takeaway extraction stopped before Studio saved this batch."
      : null } : batch),
  };
}

export async function getLatestKnowledgeOutline(locationId: string, sourceId: string) {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  return studioDb.one<{ id: string }>(Prisma.sql`
    select id from studio.studio_knowledge_outlines
    where location_id=${access.locationId} and actor_app=${access.app} and source_id=${sourceId}::uuid
    order by created_at desc,id limit 1`);
}

export async function listKnowledgeExtractions(locationId: string, sourceId?: string) {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  return studioDb.rows<{ id: string; title: string; created_at: string; outline: boolean }>(Prisma.sql`
    select * from (
      select o.id, r.title, o.created_at, true as outline
      from studio.studio_knowledge_outlines o
      left join studio.studio_records r on r.location_id=o.location_id and r.id=o.source_id
      where o.location_id=${access.locationId} and o.actor_app=${access.app}
        ${sourceId ? Prisma.sql`and o.source_id=${sourceId}::uuid` : Prisma.empty}
      union all
      select id, snapshot#>>'{source,title}' as title, created_at, false as outline
      from studio.studio_idea_reviews where location_id=${access.locationId} and actor_app=${access.app} and workflow='knowledge_extract'
        and snapshot->>'mode' in ('record_text','source_units','upload_transcript')
        ${sourceId ? Prisma.sql`and snapshot#>>'{source,id}'=${sourceId}` : Prisma.empty}
    ) history order by created_at desc,id limit 30`);
}
