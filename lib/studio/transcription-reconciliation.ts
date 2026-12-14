import { Prisma } from "@prisma/client";
import { studioDb } from "@/lib/studio/studio-db";
import "server-only";
import { getPlatformProfile } from "../platform/profile";
import { getStudioAccess } from "./access";
import { canReviewTranscription, ReconciliationError, type ReconciliationCommand } from "./transcription-reconciliation-policy";

async function requireManager(locationId: string) {
  const [profile, access] = await Promise.all([getPlatformProfile(), getStudioAccess(locationId)]);
  if (!profile || !access || !canReviewTranscription(profile, access)) {
    throw new ReconciliationError("Only a workspace AI manager, signed in as themselves, can review paid attempts.", 403);
  }
  return access;
}

export async function reviewStudioTranscription(locationId: string, command: ReconciliationCommand) {
  const access = await requireManager(locationId);
  return studioDb.call(command.kind === "synthesis" ? "studio_review_synthesis_charge" : "studio_review_ai_attempt", {
    p_location_id: access.locationId, p_actor_app: access.app, p_clerk_user_id: access.userId,
    p_attempt_id: command.attemptId, p_request_id: command.requestId, p_expected_version: command.expectedVersion,
    p_action: command.action, p_evidence: command.evidence, p_cost_micros: command.costMicros, p_confirm_paid: command.confirmPaid });
}

export interface ReviewedTranscriptionAttempt {
  id: string; job_id: string; operation: string; idea_review_id: string | null; upload_id: string | null; chunk_index: number | null; duration_seconds: number | null; status: string;
  review_version: number; billing_outcome: "no_charge" | "billed" | null; replacement_authorized: boolean;
  created_at: string; usage_id: string;
  can_replace: boolean; active_lease: boolean; provider: string; model: string | null;
}
export interface TranscriptionReviewEvent {
  id: string; attempt_id: string; actor_clerk_user_id: string; action: string; evidence: string;
  cost_micros: number | null; created_at: string; version: number;
}

export async function listStudioTranscriptionReviews(locationId: string, page: number) {
  let access;
  try { access = await requireManager(locationId); }
  catch (error) { if (error instanceof ReconciliationError) return null; throw error; }
  const workspace = access.locationId;
  const rows = await studioDb.rows<ReviewedTranscriptionAttempt>(Prisma.sql`
    select * from (
      select a.id,a.job_id,a.operation,a.idea_review_id,a.upload_id,a.chunk_index,a.duration_seconds,
        a.status,a.review_version,a.billing_outcome,a.replacement_authorized,a.created_at,a.usage_id,
        true as can_replace,false as active_lease,u.provider,u.model
      from studio.studio_ai_attempts a
      join studio.studio_ai_usage u on (u.location_id,u.id)=(a.location_id,a.usage_id)
      where a.location_id=${workspace} and a.status in ('started','uncertain')
      union all
      select u.id,j.id,'knowledge_synthesis',null,null,null,null,u.status,u.synthesis_review_version,
        case when u.status='settled' then case when u.cost_micros=0 then 'no_charge' else 'billed' end end,
        u.synthesis_replacement_authorized,u.reserved_at,u.id,
        j.payload ? 'topicId' and (j.status<>'succeeded' or coalesce(j.result->>'staleAtCompletion'='true',false)),
        coalesce(j.status='running' and j.lease_expires_at>statement_timestamp(),false),u.provider,u.model
      from studio.studio_ai_usage u
      join studio.studio_jobs j on (j.location_id,j.id)=(u.location_id,u.dispatch_key)
      where u.location_id=${workspace} and u.operation='crm.knowledge_synthesis' and j.kind='studio.knowledge_synthesize'
        and (u.status='reserved' or u.synthesis_review_version>1 or u.status='settled' and
          (j.status<>'succeeded' or j.result->>'staleAtCompletion'='true'))
    ) attempts order by created_at desc,id asc limit 26 offset ${page * 25}`);
  const attempts = rows.slice(0, 25);
  if (!attempts.length) return { attempts, events: [], usage: [], hasMore: false };
  const ids = attempts.map(a => a.id).join(",");
  const [events, usage] = await Promise.all([
    studioDb.rows<TranscriptionReviewEvent>(Prisma.sql`
      select * from (
        select id,attempt_id,actor_clerk_user_id,action,evidence,cost_micros,created_at,version
        from studio.studio_ai_attempt_reviews where location_id=${workspace}
          and attempt_id=any(string_to_array(${ids}, ',')::uuid[])
        union all
        select request_id,(request->>'attemptId')::uuid,request->>'actor',request->>'outcome',
          request->>'evidence',(request->>'costMicros')::bigint,created_at,(result->>'version')::bigint
        from studio.studio_knowledge_commands where location_id=${workspace} and request->>'action'='reviewSynthesisCharge'
          and request->>'attemptId'=any(string_to_array(${ids}, ','))
      ) reviews order by created_at asc,id asc limit 100`),
    studioDb.rows<{ id: string; status: string; reserved_micros: number; cost_micros: number | null; usage_month: string }>(Prisma.sql`
      select id,status,reserved_micros,cost_micros,usage_month from studio.studio_ai_usage
      where location_id=${workspace} and id=any(string_to_array(${attempts.map(a => a.usage_id).join(",")}, ',')::uuid[]) limit 25`),
  ]);
  return { attempts, events, usage, hasMore: rows.length > 25 };
}
