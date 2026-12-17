import "server-only";
import type { StudioAccess } from "./access";
import { Prisma } from "@prisma/client";
import { recordLinkId } from "./record-link-policy";
import { studioDb } from "./studio-db";
import { listStudioRecordUploads } from "./uploads";

/** Call only after resolving the record within this authorized Location. */
export async function getStudioRecordRelations(access: StudioAccess, recordId: string, includeIncoming = false, preferredId?: unknown) {
  if (!recordLinkId(recordId)) throw new Error("Invalid Studio record identifier.");
  const locationId = access.locationId;
  // The preference only sorts already-authorized links. Keep an older explicit draft inside the 100-row window.
  const preferred = typeof preferredId === "string" && recordLinkId(preferredId) ? preferredId : null;
  const links = await studioDb.rows<{
    id: string; title: string; kind: string; archived: boolean; hasScriptEvidence: boolean;
    updatedAt: string; briefPreview: string | null; hasScript: boolean;
  }>(Prisma.sql`
    select * from (
      select distinct r.id, r.title, r.kind, r.archived, r.updated_at AS "updatedAt",
        case when r.kind = 'content' then left(nullif(btrim(r.payload#>>'{creation,brief}'),''),100) end AS "briefPreview",
        nullif(btrim(r.payload->>'script'),'') is not null AS "hasScript",
        btrim(left(coalesce(nullif(r.payload->>'transcript',''),nullif(r.payload->>'notes',''),r.summary,''),600)) <> '' as "hasScriptEvidence"
      from studio.studio_record_links l
      join studio.studio_records r on r.id = case when ${includeIncoming} and l.target_id = ${recordId}::uuid then l.source_id else l.target_id end and r.location_id = l.location_id
      where l.location_id = ${locationId} and r.deleted_at is null and r.payload->'knowledgeSetup' is distinct from 'true'::jsonb
        and (l.source_id = ${recordId}::uuid or (${includeIncoming} and l.target_id = ${recordId}::uuid))
    ) linked order by (id = ${preferred}::uuid) desc, archived, "updatedAt" desc, id limit 100`);
  const files = await studioDb.rows<{ id: string; payload: Record<string, unknown>; media_object_id: string | null }>(Prisma.sql`
    select id, payload, media_object_id from studio.studio_legacy_files
    where location_id = ${locationId} and record_id = ${recordId}::uuid order by id asc`);
  const uploads = await listStudioRecordUploads(locationId, recordId);
  return { links, files, uploads };
}
