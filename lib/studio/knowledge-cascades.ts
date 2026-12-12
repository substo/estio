import "server-only";
import { Prisma } from "@prisma/client";
import { cleanReadingLevels, type ReadingLevels } from "./knowledge-reading-levels-policy";
import { studioDb } from "./studio-db";
import type { CascadeChain, CascadeStep } from "./knowledge-cascades-policy";

type Row = Omit<CascadeStep, "before" | "proposal"> & { chainId: string; current: unknown; proposal: { levels?: unknown } | null; sourceStatement: string | null };

/** Chains that are still running, waiting for review, stopped, or finished in the last quarter hour. */
export async function listSubjectCascades(locationId: string, subjectId: string): Promise<CascadeChain[]> {
  const rows = await studioDb.rows<Row>(Prisma.sql`
    SELECT c.id,c.chain_id AS "chainId",c.step,c.step_kind AS kind,c.target_kind AS "targetKind",c.target_id AS "targetId",
      CASE WHEN c.status='queued' AND j.status IN ('failed','cancelled') THEN 'failed' ELSE c.status END AS status,
      c.decision,CASE WHEN c.status='queued' AND j.status IN ('failed','cancelled') THEN 'The Mac could not finish this step.' ELSE c.reason END AS reason,
      c.job_id AS "jobId",j.status AS "jobStatus",c.insight_id AS "insightId",c.updated_at::text AS "updatedAt",
      CASE WHEN c.step_kind='subject' THEN s.payload->>'name' WHEN c.target_kind='topic' THEN t.payload->>'name' END AS name,
      CASE WHEN c.target_kind='takeaway' THEN i.levels ELSE l.levels END AS current,l.updated_at::text AS revision,
      CASE WHEN c.status='review' THEN j.result->'output' END AS proposal,
      left(coalesce(i.statement,c.after_text,c.before_text),240) AS "sourceStatement"
    FROM studio.studio_knowledge_cascades c
    LEFT JOIN studio.studio_jobs j ON j.id=c.job_id
    LEFT JOIN studio.studio_knowledge_topics t ON t.location_id=c.location_id AND t.id=c.target_id AND c.target_kind='topic'
    LEFT JOIN studio.studio_knowledge_topics s ON s.location_id=c.location_id AND s.id=c.subject_id
    LEFT JOIN studio.studio_knowledge_reading_levels l ON l.location_id=c.location_id AND l.target_kind=c.target_kind AND l.target_id=c.target_id
    LEFT JOIN studio.studio_knowledge_statement_heads i ON i.location_id=c.location_id AND i.id=c.insight_id AND c.target_kind='takeaway'
    WHERE c.location_id=${locationId} AND c.subject_id=${subjectId}::uuid AND c.chain_id IN (
      SELECT chain_id FROM studio.studio_knowledge_cascades
      WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid
      GROUP BY chain_id HAVING bool_or(status IN ('waiting','queued','review','failed')) OR max(updated_at)>clock_timestamp()-interval '15 minutes')
    ORDER BY c.created_at,c.chain_id,c.step`);
  const chains = new Map<string, CascadeChain>();
  for (const { chainId, current, proposal, sourceStatement, ...step } of rows) {
    const chain = chains.get(chainId) ?? { id: chainId, insightId: step.insightId, source: sourceStatement, steps: [] };
    const levels = (value: unknown): ReadingLevels | null => cleanReadingLevels(value);
    chain.steps.push({ ...step, before: levels(current), proposal: levels(proposal?.levels) });
    chains.set(chainId, chain);
  }
  return [...chains.values()];
}
