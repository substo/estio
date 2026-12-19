import { Prisma } from "@prisma/client";
import type { StudioAccess } from "./access";
import { knowledgeReader } from "./knowledge-reader-sql";
import { automationJobLimit, automationMacLimit } from "./automation-dashboard";

// Only fetch the columns needed for the poll. In particular, never select titles,
// job payloads, results, errors, command displays, or full device configurations.
export function automationDashboardQuery(access: StudioAccess) {
  const { app, locationId } = access;
  return Prisma.sql`
    with active as materialized (
      select j.id, j.device_id, j.status, j.created_at, j.run_after,
        j.status='running' and j.lease_expires_at<=statement_timestamp() as expired
      from studio.studio_jobs j
      where j.location_id=${locationId} and not j.knowledge_subject_binned
        and j.execution_target='device' and j.status in ('queued','running')
        and (j.kind='studio.source_details' or
          (j.kind='studio.video_transcribe' and j.payload->>'correctionOnly' is distinct from 'true'))
    ), page as (
      select * from active where not expired
      order by status desc,run_after,created_at,id limit ${automationJobLimit}
    ), jobs as (
      select p.id,p.device_id,p.status,p.created_at,p.run_after,j.kind,
        j.payload->>'mode' as mode,j.payload->>'automationBucket' as marker,
        starts_with(j.idempotency_key,'source-details:'||(j.payload->>'recordId')||':') as manual,
        j.payload->>'origin'='paste' as pasted, jsonb_typeof(j.payload->'gate')='object' as gated,
        j.payload->>'pass'='slides' as slides, r.id as source_id
      from page p join studio.studio_jobs j on j.id=p.id and j.location_id=${locationId}
      left join studio.studio_records r on r.location_id=j.location_id
        and r.id=case when j.payload->>'recordId' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
          then (j.payload->>'recordId')::uuid end
        and r.kind='reference' and r.deleted_at is null and not r.archived
        and coalesce(j.payload->>'visibility','') not in ('private','restricted')
        and exists(select from (${knowledgeReader(access)}) reader
          where reader."canReadPrivate" or coalesce(r.payload->>'visibility','') not in ('private','restricted'))
        and (case when j.kind='studio.source_details' then r.source_url=j.payload->>'sourceUrl'
          else studio.studio_video_id_of(r.source_url)=j.payload->>'videoId' end)
    ), macs as (
      select d.id,d.name,d.created_at,d.seen_at,d.paused,d.processing_enabled,d.allowed_kinds,
        d.desired_config#>'{resources,workingHours}' as hours,
        d.desired_config#>>'{features,transcription}'='true' as transcription,
        d.config_version=0 or (d.config_status='applied' and d.applied_config_version=d.config_version) as setup_applied,
        jsonb_build_object('automation',d.report->'automation','draining',d.report->'draining',
          'handlers',d.report->'handlers','processingBlocked',d.report->'processingBlocked',
          'sourceDetailsReady',d.report->'sourceDetailsReady','sourceCommentsVersion',d.report->'sourceCommentsVersion',
          'knowledgeResourceVersion',d.report->'knowledgeResourceVersion','knowledgeBackgroundWait',d.report->'knowledgeBackgroundWait',
          'videoReady',d.report#>'{video,ready}') as report,
        exists(select from studio.studio_jobs b where b.location_id=d.location_id and b.device_id=d.id
          and b.status='running' and b.lease_expires_at>statement_timestamp() and not b.knowledge_subject_binned) as busy
      from studio.studio_devices d
      where d.location_id=${locationId} and d.app=${app} and d.revoked_at is null
        and lower(coalesce(d.platform,d.report->>'platform')) in ('darwin','macos','mac')
      order by exists(select from page p where p.device_id=d.id) desc,d.seen_at desc nulls last,d.id
      limit ${automationMacLimit + 1}
    )
    select floor(extract(epoch from statement_timestamp())*1000) as "asOf",
      count(*) filter(where status='queued') as queued,
      count(*) filter(where status='running' and not expired) as running,
      count(*) filter(where expired) as expired,
      coalesce((select jsonb_agg(j order by status desc,run_after,created_at,id) from jobs j),'[]') as jobs,
      coalesce((select jsonb_agg(m) from macs m),'[]') as macs
    from active`;
}
