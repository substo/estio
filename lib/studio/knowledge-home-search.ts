import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { currentKnowledgeStatement, currentKnowledgeTopic, knowledgeReader, revisionReadingText } from "./knowledge-reader-sql";
import { studioDb } from "./studio-db";

export type KnowledgeSearchHit = (
  | { kind: "Subject" | "Topic"; revision: null }
  | { kind: "Statement"; revision: number }
) & {
  id: string;
  subject_id: string;
  subject_name: string;
  title: string;
  snippet: string | null;
};

const PAGE_SIZE = 25;

export async function searchKnowledgeHome(locationId: string, search: string, page: number) {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const rows = await studioDb.rows<KnowledgeSearchHit>(Prisma.sql`
    WITH input AS (
      SELECT lower(${search}) AS literal,
        websearch_to_tsquery('pg_catalog.english',${search}) AS terms
    ), named AS MATERIALIZED (
      SELECT t.id,t.subject_id,t.payload->>'name' AS title,root.payload->>'name' AS subject_name
      FROM studio.studio_knowledge_topics t
      JOIN studio.studio_knowledge_topics root ON (root.location_id,root.id,root.subject_id)=(t.location_id,t.subject_id,t.subject_id)
      CROSS JOIN (${knowledgeReader(access)}) reader
      WHERE t.location_id=${access.locationId} AND ${currentKnowledgeTopic}
    ), readable AS MATERIALIZED (
      SELECT h.id,h.subject_id,named.subject_name,h.statement,h.version AS revision,
        coalesce(reading.headline,left(h.statement,120)) AS title,array_to_string(reading.bullets,' ') AS bullets
      FROM studio.studio_knowledge_current_facts h
      JOIN named ON (named.subject_id,named.id)=(h.subject_id,h.topic_id)
      JOIN studio.studio_knowledge_statement_revisions rev
        ON (rev.location_id,rev.statement_id,rev.revision_no)=(h.location_id,h.id,h.version)
      CROSS JOIN (${knowledgeReader(access)}) reader
      ${revisionReadingText}
      WHERE h.location_id=${access.locationId} AND ${currentKnowledgeStatement}
    ), matches AS (
      SELECT CASE WHEN id=subject_id THEN 'Subject' ELSE 'Topic' END AS kind,id,subject_id,subject_name,title,
        NULL::text AS snippet,NULL::bigint AS revision,CASE WHEN lower(title)=input.literal THEN 4.0 ELSE 2.0 END AS score
      FROM named CROSS JOIN input
      WHERE strpos(lower(title),input.literal)>0
        OR to_tsvector('pg_catalog.english',title) @@ input.terms
      UNION ALL
      SELECT 'Statement',id,subject_id,subject_name,title,left(
        CASE WHEN strpos(lower(bullets),input.literal)>0 THEN bullets ELSE statement END,240),revision,
        ts_rank(setweight(to_tsvector('pg_catalog.english',title),'A')
          || setweight(to_tsvector('pg_catalog.english',bullets),'B')
          || setweight(to_tsvector('pg_catalog.english',statement),'C'),input.terms) AS score
      FROM readable CROSS JOIN input
      WHERE strpos(lower(title||' '||bullets||' '||statement),input.literal)>0
        OR to_tsvector('pg_catalog.english',title||' '||bullets||' '||statement) @@ input.terms
    )
    SELECT kind,id,subject_id,subject_name,title,snippet,revision
    FROM matches ORDER BY score DESC,lower(title),kind,id
    LIMIT ${PAGE_SIZE + 1} OFFSET ${page * PAGE_SIZE}`);
  return { matches: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}
