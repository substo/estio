import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { getStudioAccess, type StudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { StudioDbError } from "./db";
import { readSourceDetailsCount, readSourceDetailsMeta, readSourceDetailsOutcome, readSourceDetailsRows, type SourceDetailsMode, type SourceDetailsState } from "./source-details-policy";
import { sourceDetailsAutomationHold, sourceDetailsMacWait, type SourceDetailsMac } from "./source-details-readiness";
import { studioDb } from "./studio-db";
import { canonicalYoutubeVideo } from "./video-transcription-policy";

async function source(locationId: string, recordId: string) {
  const access = await getStudioAccess(locationId);
  if (!access) throw new StudioCommandError("Studio access denied.", 403);
  const record = await studioDb.one<{ source_url: string | null }>(Prisma.sql`
    select source_url from studio.studio_records where location_id=${access.locationId}
     and id=${recordId}::uuid and kind='reference' and not archived`);
  const video = canonicalYoutubeVideo(record?.source_url);
  if (!record?.source_url || !video) throw new StudioCommandError("This YouTube source is unavailable.", 404);
  return { access, sourceUrl: record.source_url, video };
}

export async function readSourceDetails(access: StudioAccess, recordId: string, sourceUrl: string): Promise<SourceDetailsState> {
  const video = canonicalYoutubeVideo(sourceUrl);
  const data = await studioDb.one<{ mode: SourceDetailsMode; automation_bucket: string | null; status: SourceDetailsState["status"]; error: string | null; result: Record<string, unknown> | null; meta: unknown; rows: unknown; mac: SourceDetailsMac | null; reported_count: unknown }>(Prisma.sql`
    with matching as not materialized (
      select status, last_error_message, lease_expires_at, result, created_at, id, device_id, payload->>'mode' as mode, payload->>'automationBucket' as automation_bucket
      from studio.studio_jobs where location_id=${access.locationId} and kind='studio.source_details'
       and payload->>'recordId'=${recordId} and payload->>'sourceUrl'=${sourceUrl}
    ), latest as (
      select * from matching order by created_at desc,id desc limit 1
    ), saved as (
      select c.data,c.position from studio.studio_source_details_comments c
      where (c.location_id,c.record_id,c.video_id)=(
        ${access.locationId},${recordId}::uuid,${video?.videoId ?? null})
      union all
      select c.data,c.position from studio.studio_source_details_comments c
      where c.job_id=(select m.id from matching m where exists (
        select 1 from studio.studio_source_details_comments old
        where old.job_id=m.id and old.item_key ~ '^thread-[0-9]+$' and old.location_id is null
      ) order by m.created_at desc,m.id desc limit 1)
        and c.location_id is null
        and (c.item_key ~ '^thread-[0-9]+(:reply-[0-9]+)?$' or c.data->>'parentId' ~ '^thread-[0-9]+$')
    )
    select mode, automation_bucket, case when latest.status='running' and lease_expires_at<=clock_timestamp() then 'failed' else latest.status end as status,
      case when latest.status='running' and lease_expires_at<=clock_timestamp() then 'The Mac stopped before finishing.'
           when latest.status in ('failed','cancelled') then last_error_message end as error,
      case when d.id is not null then jsonb_build_object('seenAt',d.seen_at,'paused',d.paused,
        'processingEnabled',d.processing_enabled,'allowedKinds',d.allowed_kinds,'report',d.report) end as mac,
      result - 'meta' as result,
      (select result->'meta' from matching where result ? 'meta' order by created_at desc,id desc limit 1) as meta,
      (select coalesce(result->'reportedCommentCount',result#>'{meta,commentCount}') from matching
        where jsonb_typeof(coalesce(result->'reportedCommentCount',result#>'{meta,commentCount}'))='number'
        order by created_at desc,id desc limit 1) as reported_count,
      (select jsonb_agg(data order by position) from saved) as rows
      from (values (1)) seed(n) left join latest on true
      left join studio.studio_devices d on latest.status='queued' and d.id=latest.device_id
        and d.location_id=${access.locationId} and d.revoked_at is null`);
  const rows = Array.isArray(data?.rows) ? readSourceDetailsRows(data.rows, data.rows.length) ?? [] : [];
  const latest = data?.result;
  // Count only rows from this run, even when displaying a previous fetch while the Mac gets started.
  const fetchedComments = typeof latest?.comments === "number" ? latest.comments : 0;
  const fetchedReplies = typeof latest?.replies === "number" ? latest.replies : 0;
  const mode = data?.mode === "comments" ? "comments" : "details";
  const waitingForMac = data?.status === "queued" ? sourceDetailsMacWait(data.mac, mode) : null;
  return {
    mode,
    status: data?.status ?? "idle", error: data?.error ?? null, meta: readSourceDetailsMeta(data?.meta), rows,
    waitingForMac,
    automationHold: data?.status === "queued" && !waitingForMac ? sourceDetailsAutomationHold(data.mac, mode, undefined, data.automation_bucket === "background") : null,
    reportedCommentCount: readSourceDetailsCount(data?.reported_count),
    fetchedComments, fetchedReplies, outcome: readSourceDetailsOutcome(latest?.outcome),
    reason: typeof latest?.reason === "string" ? latest.reason : null,
  };
}

export async function getSourceDetails(locationId: string, recordId: string) {
  const { access, sourceUrl } = await source(locationId, recordId);
  return readSourceDetails(access, recordId, sourceUrl);
}

export async function requestSourceDetails(locationId: string, recordId: string, requestId: string, mode: SourceDetailsMode) {
  const [{ access, sourceUrl, video }, { actor }] = await Promise.all([source(locationId, recordId), auth()]);
  if (actor || access.role !== "ADMIN") throw new StudioCommandError("A Studio admin can start this fetch on their paired Mac.", 403);
  try {
    await studioDb.call("studio_request_source_details", {
      p_location_id: access.locationId, p_app: access.app, p_user: access.userId, p_record_id: recordId,
      p_source_url: sourceUrl, p_url: video.url, p_request_id: requestId, p_mode: mode,
    });
  } catch (error) {
    const code = error instanceof StudioDbError ? error.code : undefined;
    if (code === "SD001") throw new StudioCommandError("This fetch needs an updated paired Mac with processing on, Chrome and yt-dlp installed.", 409);
    if (code === "SD002") throw new StudioCommandError("A fetch is already running for this source.", 409);
    if (code === "42501") throw new StudioCommandError("A Studio admin can start this fetch on their paired Mac.", 403);
    if (code === "P0002") throw new StudioCommandError("This YouTube source changed. Reload and try again.", 404);
    throw error;
  }
  return readSourceDetails(access, recordId, sourceUrl);
}
