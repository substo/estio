import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { knowledgeReader, sharedStatement } from "./knowledge-reader-sql";
import { studioDb } from "./studio-db";

export type KnowledgeSearchHit = {
  kind: "Subject" | "Topic" | "Statement";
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
      WHERE t.location_id=${access.locationId} AND t.merged_into IS NULL
        AND (reader."canReadPrivate" OR studio.studio_knowledge_topic_scope(t.location_id,t.subject_id,t.id)=0)
    ), readable AS MATERIALIZED (
      SELECT h.id,h.subject_id,named.subject_name,h.statement,rev.levels
      FROM studio.studio_knowledge_current_facts h
      JOIN named ON (named.subject_id,named.id)=(h.subject_id,h.topic_id)
      JOIN studio.studio_knowledge_statement_revisions rev
        ON (rev.location_id,rev.statement_id,rev.revision_no)=(h.location_id,h.id,h.version)
      CROSS JOIN (${knowledgeReader(access)}) reader
      WHERE h.location_id=${access.locationId} AND (reader."canReadPrivate" OR (${sharedStatement}))
        AND studio.studio_knowledge_code_revision_current(h.location_id,h.id,h.version)
    ), statement_text AS (
      SELECT r.*,
        coalesce(nullif(r.levels->>'headline',''),left(r.statement,120)) AS title,
        coalesce(bullets.text,'') AS bullets
      FROM readable r CROSS JOIN LATERAL (
        SELECT string_agg(CASE jsonb_typeof(value) WHEN 'string' THEN value#>>'{}' ELSE value->>'text' END,' ' ORDER BY ord)
          AS text
        FROM jsonb_array_elements(CASE jsonb_typeof(r.levels->'bullets') WHEN 'array' THEN r.levels->'bullets' ELSE '[]' END)
          WITH ORDINALITY AS lines(value,ord)
      ) bullets
    ), matches AS (
      SELECT CASE WHEN id=subject_id THEN 'Subject' ELSE 'Topic' END AS kind,id,subject_id,subject_name,title,
        NULL::text AS snippet,CASE WHEN lower(title)=input.literal THEN 4.0 ELSE 2.0 END AS score
      FROM named CROSS JOIN input
      WHERE strpos(lower(title),input.literal)>0
        OR to_tsvector('pg_catalog.english',title) @@ input.terms
      UNION ALL
      SELECT 'Statement',id,subject_id,subject_name,title,left(
        CASE WHEN strpos(lower(bullets),input.literal)>0 THEN bullets ELSE statement END,240),
        ts_rank(setweight(to_tsvector('pg_catalog.english',title),'A')
          || setweight(to_tsvector('pg_catalog.english',bullets),'B')
          || setweight(to_tsvector('pg_catalog.english',statement),'C'),input.terms) AS score
      FROM statement_text CROSS JOIN input
      WHERE strpos(lower(title||' '||bullets||' '||statement),input.literal)>0
        OR to_tsvector('pg_catalog.english',title||' '||bullets||' '||statement) @@ input.terms
    )
    SELECT kind,id,subject_id,subject_name,title,snippet
    FROM matches ORDER BY score DESC,lower(title),kind,id
    LIMIT ${PAGE_SIZE + 1} OFFSET ${page * PAGE_SIZE}`);
  return { matches: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}
