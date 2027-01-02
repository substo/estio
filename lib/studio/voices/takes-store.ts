import "server-only";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { studioDb } from "../studio-db";
import { getStudioAccess } from "../access";
import { canManageStudioAi } from "../ai-settings-policy";
import type { Beat } from "../video-assembly/script";
import { getVoiceFinish } from "./sources-store";
import { resolveVoiceKey } from "./keys";
import { recordingReadiness, type RecordingDevice } from "./recording-readiness";
import type { Enhancement, Take, RecordingSetup } from "./takes";

export function beatKey(b: Beat) {
  return createHash("sha256").update(JSON.stringify([b.index, b.speaker ?? "", b.narration])).digest("hex");
}

export async function recordingSetup(locationId: string): Promise<RecordingSetup> {
  const access = await getStudioAccess(locationId);
  if (!access) throw Error("Access denied.");
  const [devices, finish, key] = await Promise.all([
    studioDb.rows<RecordingDevice>(Prisma.sql`
      select processing_enabled and not paused and 'studio.video_assemble'=any(allowed_kinds)
               and coalesce(report->'handlers' ? 'studio.video_assemble',false) as enabled,
             'studio.voice_preview'=any(allowed_kinds) as preview,
             coalesce(report->>'subscriptionProfile'='true',false) as subscription,
             report->'videoAssembly' as tools,
             jsonb_build_object('knowledgeResourceVersion',report->'knowledgeResourceVersion',
               'knowledgeBackgroundWait',report->'knowledgeBackgroundWait',
               'processingBlocked',report->'processingBlocked') as conditions
      from studio.studio_devices
      where location_id=${locationId} and app=${access.app} and created_by=${access.userId}
      and revoked_at is null and coalesce(report->>'draining','false')='false'
      and seen_at between now()-interval '90 seconds' and now()
      order by seen_at desc`),
    getVoiceFinish(locationId), canManageStudioAi(access) ? resolveVoiceKey(locationId, "elevenlabs") : null,
  ]);
  const preferenceKey = "studio.take." + createHash("sha256").update(JSON.stringify([access.app,locationId,access.userId])).digest("hex");
  const editors = devices.filter(d => d.enabled && d.preview && !d.subscription && d.tools?.enhance === 1);
  const models: Enhancement[] = [];
  if (canManageStudioAi(access)) {
    if (editors.some(d => d.tools?.reuse === 1)) models.push("restore");
    if (editors.length) models.push("level");
    if (key) models.push("isolated");
  }
  return { ...recordingReadiness(devices), hosted: !!key, finish, preferenceKey, models };
}

export async function currentTakes(locationId: string, recordId: string, beats: Beat[]): Promise<Take[]> {
  const access = await getStudioAccess(locationId);
  if (!access || !beats.length) return [];
  return studioDb.rows<Take>(Prisma.sql`
    select distinct on (t.beat) u.id, t.original, t.beat, t.finish
    from studio.studio_voice_takes t join studio.studio_uploads u on u.id=t.upload_id
    join studio.studio_uploads o on o.id=t.original
    where u.location_id=${locationId} and u.record_id=${recordId}::uuid and u.created_by_clerk_user_id=${access.userId}
      and u.status='uploaded' and u.deleted_at is null and o.deleted_at is null and o.status='uploaded'
      and t.beat_key=any(${beats.map(beatKey)}::text[])
    order by t.beat, t.saved_at desc, u.id desc`);
}
