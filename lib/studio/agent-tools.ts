import "server-only";
import { Prisma } from "@prisma/client";
import type { StudioAccess } from "./access";
import { studioDb } from "./studio-db";
import { runAgentToolOn, type LayeredKnowledge, type AgentToolData } from "./agent-tool-core";
import type { AgentObservation, AgentToolCall } from "./agent-policy";
import { isKnowledgeId } from "./knowledge-policy";

type SourceRow = { id: string; title: string; text: string; version: number };
type FindingRow = { evidence_id: string; statement: string; quote: string; start: string | null; source_id: string; title: string };

/** Sources this draft is linked to are the only ones the tools may read (same authority as the snapshot). */
async function linkedSources(access: StudioAccess, recordId: string) {
  return studioDb.rows<SourceRow>(Prisma.sql`
    SELECT s.id,s.title,s.version,
      left(btrim(coalesce(nullif(btrim(s.payload->>'transcript'),''),s.payload->>'description',s.payload->>'sourceDescription','')),200000) AS text
    FROM studio.studio_record_links l JOIN studio.studio_records s ON s.location_id=l.location_id AND s.id=l.target_id
    WHERE l.location_id=${access.locationId} AND l.source_id=${recordId}::uuid AND s.kind='reference' AND NOT s.archived AND s.deleted_at IS NULL
    ORDER BY s.id LIMIT 5`);
}

/** Authority and data access for one turn: every query is bound to the caller's Location and the draft's own links. */
export async function agentToolData(access: StudioAccess, recordId: string, stageText: (stage: string) => string): Promise<AgentToolData> {
  const sources = await linkedSources(access, recordId);
  const ids = sources.map(s => s.id);
  async function readFindings(sourceIds: string[] | null, patterns: string[] | null, limit: number) {
    const rows = await studioDb.rows<FindingRow>(Prisma.sql`
      SELECT * FROM studio.studio_knowledge_research_findings(
        ${access.locationId},${sourceIds}::uuid[],${patterns}::text[],${limit}::integer)`);
    return rows.map(r => ({ evidenceId: r.evidence_id, statement: r.statement, quote: r.quote, start: r.start === null ? null : Number(r.start), sourceId: r.source_id, title: r.title }));
  }
  return {
    sources,
    stageText,
    async findings(sourceId, limit) {
      if (!ids.length || (sourceId && !ids.includes(sourceId))) return [];
      return readFindings(sourceId ? [sourceId] : ids, null, limit);
    },
    async layers(query, subjectId, lens) {
      return studioDb.call<LayeredKnowledge>("studio_search_knowledge", {
        p_location: access.locationId, p_query: query, p_subject: subjectId, p_lens: lens,
      });
    },
    async topicBrief(topicId) {
      if (!isKnowledgeId(topicId)) return null;
      return studioDb.one<{ brief: string; stale: boolean }>(Prisma.sql`
        SELECT brief,stale FROM studio.studio_knowledge_briefs
        WHERE (location_id,topic_id)=(${access.locationId},${topicId}::uuid)
          AND studio.studio_knowledge_research_brief_current(location_id,topic_id)`);
    },
    async knowledge(patterns, limit) {
      if (!patterns.length) return [];
      return readFindings(null, patterns, limit);
    },
    async library(limit) {
      return studioDb.rows<{ id: string; title: string; description: string }>(Prisma.sql`
        SELECT id,left(title,160) AS title,left(coalesce(payload->>'description',payload->>'sourceDescription',''),160) AS description
        FROM studio.studio_records WHERE location_id=${access.locationId} AND kind='reference' AND NOT archived AND id<>ALL(${ids}::uuid[])
        ORDER BY updated_at DESC,id LIMIT ${limit}`);
    },
  };
}

export async function runAgentTool(access: StudioAccess, recordId: string, call: AgentToolCall, stageText: (stage: string) => string, version: string): Promise<AgentObservation> {
  return runAgentToolOn(await agentToolData(access, recordId, stageText), call, version);
}
