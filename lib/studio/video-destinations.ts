import "server-only";
import { Prisma } from "@prisma/client";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { importRecordVisible } from "./import-results";
import { subjectTemplates } from "./knowledge-subject-templates";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import type { ImportResultReader } from "./import-results";
import type { VideoDestination, VideoDestinationConfirmation, VideoDestinationLink } from "./video-destination-policy";
import type { VideoQueueResult } from "./video-transcription";

export async function searchVideoDestinations(locationId: string, query: string, recordId: string | null,
  duplicate?: { name: string; parentId: string | null }) {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (recordId && !(await studioDb.one<{ visible: boolean }>(Prisma.sql`SELECT (${importRecordVisible(access, recordId)}) AS visible`))?.visible) {
    throw new StudioCommandError("This video is unavailable.", 404);
  }
  return studioDb.rows<VideoDestination & { suggested: boolean }>(Prisma.sql`
    WITH input AS (
      SELECT ${query}::text AS query,
        to_tsvector('english',concat_ws(' ',r.title,r.payload->>'description',r.payload->>'aiSummary')) AS evidence
      FROM (SELECT 1) seed LEFT JOIN studio.studio_records r ON
        (r.location_id,r.id)=(${access.locationId},${recordId}::uuid)
    ), matches AS (
      SELECT t.*,matches.coverage,
        (input.query='' AND tsvector_to_array(to_tsvector('english',t.name)) <> '{}'
          AND tsvector_to_array(input.evidence) @> tsvector_to_array(to_tsvector('english',t.name))) AS suggested
      FROM studio.studio_knowledge_destination_paths(${access.locationId}) t CROSS JOIN input
      CROSS JOIN LATERAL (
        SELECT count(*) AS coverage FROM unnest(tsvector_to_array(to_tsvector('english',t.path))) word
        WHERE word=ANY(tsvector_to_array(input.evidence))
      ) matches
      WHERE EXISTS (
        SELECT FROM studio.studio_location_members m
        WHERE (m.location_id,m.location_app,m.clerk_user_id)=(${access.locationId},${access.app},${access.userId})
          AND (t.scope=0 OR m.role IN ('owner','admin'))
      )
        ${duplicate ? Prisma.sql`AND t.parent_id IS NOT DISTINCT FROM ${duplicate.parentId}::uuid
          AND studio.studio_knowledge_topic_key(t.name)=studio.studio_knowledge_topic_key(${duplicate.name})`
          : Prisma.sql`AND NOT EXISTS (SELECT FROM unnest(regexp_split_to_array(lower(input.query),'[[:space:]/]+')) word
            WHERE strpos(lower(t.path),word)=0)`}
    )
    SELECT id,subject_id AS "subjectId",name,path,
      (suggested AND dense_rank() OVER (ORDER BY suggested DESC,coverage DESC)=1
        AND count(*) OVER (PARTITION BY suggested,coverage)=1) AS suggested,
      studio.studio_video_destination_mode(${access.locationId},${recordId}::uuid,subject_id) AS mode
    FROM matches
    ORDER BY suggested DESC,lower(path),id
    LIMIT 40`);
}

export async function confirmVideoDestination(locationId: string, recordId: string, input: VideoDestinationConfirmation, transcription?: VideoQueueResult) {
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    const choice = input.choice.kind === "subject"
      ? { ...input.choice, lenses: subjectTemplates[input.choice.template].lenses }
      : input.choice;
    const result = await studioDb.call<{ state: "started" | "waiting" | "unlinked"; bindingId: string; subjectId: string; destinationId: string; path: string }>(
      "studio_confirm_video_destination", {
        p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_source: recordId,
        p_request: input.requestId, p_choice: choice, p_mode: input.mode,
        p_transcription: transcription && transcription.status !== "not_queued" ? transcription.transcriptionId : null,
        p_wait: transcription?.status === "not_queued" ? transcription.reason : null,
      });
    if (result.state === "unlinked") {
      throw new StudioCommandError("This destination was unlinked. Choose and confirm a destination again.", 409);
    }
    return { ...result, state: result.state };
  } catch (error) {
    if (error instanceof StudioDbError) {
      if (error.code === "23505") throw new StudioCommandError("This name already exists. Search for the existing path.", 409);
      if (error.code === "40001") throw new StudioCommandError("The destination or review setting changed. Search again to confirm.", 409);
      if (error.code === "P0002" || error.code === "42501") throw new StudioCommandError("This video or destination is unavailable for Knowledge.", 409);
    }
    throw error;
  }
}

export async function unlinkVideoDestination(locationId: string, recordId: string, bindingId: string, confirmationId: string) {
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    await studioDb.call("studio_revoke_video_destination", {
      p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_source: recordId, p_binding: bindingId,
      p_confirmation: confirmationId,
    });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "55P03") {
      throw new StudioCommandError("A comparison is still settling. Try unlinking again shortly.", 409);
    }
    if (error instanceof StudioDbError && error.code === "40001") {
      throw new StudioCommandError("This link changed. Close this dialog and open Unlink again.", 409);
    }
    throw error;
  }
  return { unlinked: true };
}

export function listVideoDestinations(access: ImportResultReader & { role: string }, recordId: string) {
  return studioDb.rows<VideoDestinationLink>(Prisma.sql`
    SELECT i.id,coalesce(i.confirmation_id,i.id) AS "confirmationId",i.subject_id AS "subjectId",i.destination_id AS "topicId",
      coalesce(t.path,i.destination_label) AS path,studio.studio_video_destination_current(i) AS current,
      (i.actor=${access.userId} OR ${access.role === "ADMIN"}) AS "canUnlink",
      pass.status,pass.last_error_code AS "errorCode",
      CASE WHEN pass.status IN ('failed','dead','cancelled')
        AND pass.last_error_code IS DISTINCT FROM 'knowledge_source_inactive'
        AND studio.studio_video_destination_current(i)
        AND studio.studio_knowledge_video_claim_current(pass)
        AND (pass.execution_target='hosted' OR (${access.role === "ADMIN"} AND d.id IS NOT NULL AND d.revoked_at IS NULL))
        THEN pass.id END AS "retryJobId",
      studio.studio_video_allowance_status(i,${access.userId}) AS allowance,
      coalesce(i.transcription_wait,CASE WHEN body.id IS NULL THEN studio.studio_import_knowledge_wait_reason(i) END) AS wait
    FROM studio.studio_knowledge_imports i
    LEFT JOIN studio.studio_knowledge_destination_paths(${access.locationId}) t ON t.id=i.destination_id
    LEFT JOIN studio.studio_jobs body ON (body.location_id,body.id)=(i.location_id,i.body_job_id)
    LEFT JOIN studio.studio_jobs pass ON (pass.location_id,pass.id)=(i.location_id,
      coalesce(CASE WHEN body.status='succeeded' THEN i.slides_job_id END,i.body_job_id,i.slides_job_id))
    LEFT JOIN studio.studio_devices d ON (d.location_id,d.id)=(pass.location_id,pass.device_id)
    WHERE (i.location_id,i.app,i.record_id)=(${access.locationId},${access.app},${recordId}::uuid)
      AND i.destination_id IS NOT NULL AND i.revoked_at IS NULL
      AND (${access.role === "ADMIN"} OR t.scope=0)
      AND (${importRecordVisible(access, recordId)})
    ORDER BY i.requested_at,i.id`);
}


export async function authorizeVideoAllowance(locationId: string, recordId: string, bindingId: string, version: string, requestId: string) {
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    return await studioDb.call<{ jobId: string; bindingId: string; paidMicros: 0 }>("studio_authorize_video_allowance", {
      p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_source: recordId,
      p_binding: bindingId, p_version: version, p_request: requestId,
    });
  } catch (error) {
    if (error instanceof StudioDbError) {
      if (["40001", "KA005", "KA008", "KA012"].includes(error.code ?? "")) {
        throw new StudioCommandError("The evidence or allowance changed. Close this dialog and refresh the page.", 409);
      }
      if (error.code === "55P03") throw new StudioCommandError("A comparison is still settling. Try again shortly.", 409);
      if (error.code === "42501" || error.code === "P0002") {
        throw new StudioCommandError("Only the current destination requester can renew this allowance.", 403);
      }
    }
    throw error;
  }
}
