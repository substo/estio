import { Prisma } from "@prisma/client";
import type { StudioDb } from "./db";
import { redactConversation } from "./companion/knowledge-conversation-redaction";
import { isKnowledgeId } from "./knowledge-policy";

export function validKnowledgeContextLookup(value: string) {
  return value.trim().length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value);
}

/** Resolve a topic by ID, name or product route, and read approved takeaways from its branch. */
export async function getApprovedKnowledgeContext(db: StudioDb, locationId: string, lookup: string, subject?: string) {
  if (!validKnowledgeContextLookup(lookup) || (subject && !isKnowledgeId(subject))) return null;
  const path = lookup.trim().replace(/^[\w-]+:(?=\/)/, "").split("/").filter(Boolean);
  const names = [...path.reverse().map(part => part.replace(/[-_]/g, " ").toLowerCase()), lookup.trim().toLowerCase()];
  if (names.includes("knowledge")) names.splice(names.indexOf("knowledge"), 0, "knowledge base");
  const body = await db.one<{
    name: string; summary: string | null; brief: string | null;
    items: { statement: string; topic: string; citation: string | null }[];
  }>(Prisma.sql`
    WITH RECURSIVE selected AS (
      SELECT t.id,t.subject_id,t.payload->>'name' AS name
      FROM studio.studio_knowledge_topics t
      WHERE t.location_id=${locationId}
        AND (${subject ?? null}::uuid IS NULL OR t.subject_id=${subject ?? null}::uuid)
        AND (t.id=${isKnowledgeId(lookup) ? lookup : null}::uuid
          OR lower(t.payload->>'name')=ANY(${names}::text[])
          OR (t.id=t.subject_id AND t.payload#>>'{subject,is_our_business}'='true'))
      ORDER BY (t.id=${isKnowledgeId(lookup) ? lookup : null}::uuid) DESC NULLS LAST,
        coalesce(array_position(${names}::text[],lower(t.payload->>'name')),999),t.id
      LIMIT 1
    ), branch AS (
      SELECT id,subject_id,name FROM selected
      UNION ALL
      SELECT t.id,t.subject_id,t.payload->>'name' FROM studio.studio_knowledge_topics t JOIN branch b ON b.id=t.parent_id
      WHERE t.location_id=${locationId} AND t.subject_id=b.subject_id
    )
    SELECT s.name,CASE WHEN NOT b.stale THEN left(b.summary,600) END summary,
      CASE WHEN NOT b.stale THEN left(b.brief,3000) END brief,
      coalesce((SELECT jsonb_agg(to_jsonb(items)) FROM (
        SELECT left(i.statement,650) AS statement,t.name AS topic,
          (SELECT e.payload->>'pathLine' FROM studio.studio_knowledge_statement_evidence e WHERE e.location_id=i.location_id
            AND e.statement_id=i.id AND e.revision_no=i.version AND e.payload ? 'pathLine' ORDER BY e.evidence_id LIMIT 1) AS citation
        FROM studio.studio_knowledge_statement_heads i JOIN branch t ON t.id=i.topic_id
        WHERE i.location_id=${locationId} AND i.subject_id=s.subject_id AND i.status='approved'
          AND i.superseded_by IS NULL AND studio.studio_knowledge_code_current(i.location_id,i.id)
        ORDER BY i.topic_id=s.id DESC, i.valid_from DESC NULLS LAST,i.id LIMIT 30
      ) items),'[]') AS items
    FROM selected s LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=${locationId} AND b.topic_id=s.id`);
  if (!body) return null;
  return redactConversation([body.name, body.summary, body.brief, ...body.items.map(item =>
    `- ${item.topic}: ${item.statement}${item.citation ? ` (${item.citation})` : ""}`)].filter(Boolean).join("\n")).text;
}
