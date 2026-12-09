import { Prisma } from "@prisma/client";

/**
 * Knowledge evidence (watched pages, coding threads, pasted notes) lives in studio_knowledge_excerpts, not in the Library.
 * Readers that used to select it from studio_records select this instead: the same columns the readers use, from excerpts.
 */
export const evidenceAsRecords = Prisma.sql`(
  SELECT x.location_id,x.id,coalesce(nullif(x.meta->>'_title',''),'Evidence') AS title,
    x.meta||jsonb_build_object('description',x.content) AS payload,false AS archived,NULL::timestamptz AS deleted_at,x.created_at
  FROM studio.studio_knowledge_excerpts x)`;
