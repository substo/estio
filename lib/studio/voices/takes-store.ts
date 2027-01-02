import "server-only";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { studioDb } from "../studio-db";
import { getStudioAccess } from "../access";
import { canManageStudioAi } from "../ai-settings-policy";
import type { Beat } from "../video-assembly/script";
import { getVoiceFinish } from "./sources-store";
import { resolveVoiceKey } from "./keys";
import type { Take, RecordingSetup } from "./takes";

export function beatKey(b: Beat) {
  return createHash("sha256").update(JSON.stringify([b.index, b.speaker ?? "", b.narration])).digest("hex");
}

export async function recordingSetup(locationId: string): Promise<RecordingSetup> {
  const access = await getStudioAccess(locationId);
  if (!access) throw Error("Access denied.");
  const [device, finish, key] = await Promise.all([
    studioDb.one<{ installed: boolean }>(Prisma.sql`
      select report#>>'{videoAssembly,reuse}'='1' as installed from studio.studio_devices
      where location_id=${locationId} and app=${access.app} and created_by=${access.userId}
      and revoked_at is null and processing_enabled and not paused and 'studio.video_assemble'=any(allowed_kinds)
      and report->'handlers' ? 'studio.video_assemble' and report#>>'{videoAssembly,ready}'='true'
      and report#>>'{videoAssembly,recordings}'='1' and coalesce(report->>'draining','false')='false'
      and seen_at between now()-interval '90 seconds' and now()
      order by (report#>>'{videoAssembly,reuse}'='1') desc nulls last, seen_at desc limit 1`),
    getVoiceFinish(locationId), canManageStudioAi(access) ? resolveVoiceKey(locationId, "elevenlabs") : null,
  ]);
  return { installed: !!device?.installed, ready: !!device, hosted: !!key, finish };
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
