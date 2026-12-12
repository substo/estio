import { Prisma } from "@prisma/client";
import type { StudioDb } from "./db";
import { evidenceAsRecords } from "./knowledge-evidence-sql";
import { CODE_LAYER_LENS, CODE_LAYERS, formatVerified, shortSha, validCodeLookup, type CodeFeature, type CodeFreshness } from "./knowledge-code-policy";
import { redactConversation } from "./companion/knowledge-conversation-redaction";

export type PageKnowledge = {
  feature: Omit<CodeFeature, "digest">;
  sha: string;
  date: string;
  removed: boolean;
  conversationLinks?: Array<{ sha: string; id: string; title: string }>;
  layers?: { headline: string; summary: string; brief: string; stale: boolean; citations: string[] } | null;
  takeaways: Array<{ id: string; statement: string; lens: string; state: CodeFreshness; sha: string; date: string }>;
};


export async function listCodePages(db: StudioDb, locationId: string, subjectId: string) {
  return db.rows<{ key: string; route: string; kind: "page" | "api" }>(Prisma.sql`
    SELECT DISTINCT f.feature_key AS key,f.feature->>'route' AS route,f.feature->>'kind' AS kind
    FROM studio.studio_knowledge_code_features f
    JOIN studio.studio_knowledge_watches w ON w.id=f.watch_id AND w.location_id=f.location_id
    WHERE f.location_id=${locationId} AND w.subject_id=${subjectId}::uuid AND NOT f.removed
    ORDER BY route,key LIMIT 3000`);
}

/** Callers supply the Location from the authenticated Studio access or pinned agent turn. */
export async function getPageKnowledge(db: StudioDb, locationId: string, lookup: string, subjectId?: string): Promise<PageKnowledge | null> {
  if (!validCodeLookup(lookup)) return null;
  const route = lookup.includes(":") || lookup.startsWith("/") ? lookup : `/${lookup}`;
  return db.one<PageKnowledge>(Prisma.sql`
    WITH RECURSIVE target AS (
      SELECT f.*,w.subject_id FROM studio.studio_knowledge_code_features f
      JOIN studio.studio_knowledge_watches w ON w.id=f.watch_id AND w.location_id=f.location_id
      WHERE f.location_id=${locationId} AND w.source_type='code_changes'
        AND (${subjectId ?? null}::uuid IS NULL OR w.subject_id=${subjectId ?? null}::uuid)
        AND (f.feature_key=${route} OR f.feature->>'route'=${route})
      ORDER BY f.removed,w.enabled DESC,(f.feature->>'kind'='page') DESC,w.last_checked_at DESC NULLS LAST,f.watch_id
      LIMIT 1
    ), route_parts AS (
      SELECT t.location_id,t.subject_id,
        CASE WHEN t.feature->>'route'='/' THEN ARRAY['Home'] ELSE string_to_array(trim(both '/' FROM t.feature->>'route'),'/') END AS parts FROM target t
    ), branch AS (
      SELECT location_id,subject_id AS id,parts,0 AS depth FROM route_parts
      UNION ALL
      SELECT b.location_id,t.id,b.parts,b.depth+1 FROM branch b JOIN studio.studio_knowledge_topics t
        ON t.location_id=b.location_id AND t.parent_id=b.id
        AND lower(t.payload->>'name')=lower(CASE WHEN b.depth=5 THEN array_to_string(b.parts[6:],'/') ELSE b.parts[b.depth+1] END)
      WHERE b.depth<6
    )
    SELECT coalesce((SELECT jsonb_agg(link) FROM (
      SELECT DISTINCT link FROM ${evidenceAsRecords} r
      CROSS JOIN LATERAL jsonb_array_elements(r.payload#>'{importEvidence,code,conversationLinks}') link
      WHERE r.location_id=t.location_id AND NOT r.archived AND r.deleted_at IS NULL
        AND r.payload#>>'{knowledgeWatch,id}'=t.watch_id::text AND r.payload#>>'{importEvidence,code,key}'=t.feature_key
      LIMIT 24
    ) links),'[]') AS "conversationLinks",t.feature,t.commit_sha AS sha,t.committed_at AS date,t.removed,
      (SELECT jsonb_build_object('headline',b.headline,'summary',b.summary,'brief',b.brief,'stale',b.stale,'citations',b.cited_insight_ids)
       FROM branch p JOIN studio.studio_knowledge_briefs b ON b.location_id=p.location_id AND b.topic_id=p.id
       WHERE p.depth=least(6,cardinality(p.parts)) LIMIT 1) AS layers,
      coalesce((SELECT jsonb_agg(to_jsonb(k)) FROM (
        SELECT DISTINCT ON (i.id) i.id,left(i.statement,600) AS statement,i.lens,
          CASE WHEN i.status='superseded' THEN 'superseded' ELSE c.state END AS state,c.commit_sha AS sha,c.committed_at AS date
        FROM studio.studio_knowledge_code_freshness c
        JOIN studio.studio_knowledge_statement_heads i ON i.location_id=c.location_id AND i.id=c.insight_id
        WHERE c.location_id=t.location_id AND c.watch_id=t.watch_id AND c.feature_key=t.feature_key
          AND i.status IN ('approved','superseded')
        ORDER BY i.id,(c.state='verified') DESC,c.committed_at DESC LIMIT 80
      ) k),'[]'::jsonb) AS takeaways
    FROM target t`);
}

export function codeContextPack(page: PageKnowledge) {
  const { feature, sha, date, takeaways } = page;
  const layers = CODE_LAYERS.flatMap(layer => {
    const statements = takeaways.filter(t => t.state === "verified" && t.lens === CODE_LAYER_LENS[layer]).slice(0, 3);
    return statements.length ? [layer, ...statements.map(t => `- ${t.statement}`)] : [];
  });
  const primary = feature.files.filter(file => /(?:^|\/)(?:page|route)\.[jt]sx?$/.test(file.path));
  const files = [...new Set([...primary, ...feature.files].map(file => file.path))].slice(0, 9);
  return redactConversation([
    feature.route, page.removed ? "Stale: code removed" : formatVerified(sha, date),
    ...(!page.removed ? [
      ...(!page.layers?.stale && page.layers?.summary ? ["Summary", page.layers.summary] : []),
      ...layers,
      ...(!layers.includes("Overview") ? ["Overview", `${feature.kind === "api" ? "API route" : "Next.js page"} served by ${primary.map(file => file.path).join(", ") || files[0]}.`] : []),
      ...(!layers.includes("How it works") ? ["How it works", `Mapped server actions: ${feature.actions.slice(0, 4).join(", ") || "none found"}. API routes: ${feature.apis.slice(0, 4).join(", ") || "none found"}.`] : []),
      ...(feature.operations?.length ? [`Observed calls: ${feature.operations.slice(0, 5).map(call => call.name).join(", ")}`] : []),
      "Key files and functions", ...files.map(file => `- ${file}`),
      ...feature.functions.slice(0, 8).map(fn => `- ${fn.name}(${fn.params}) [${fn.path}:${fn.from}]`),
      ...(feature.open.length ? ["Open items", ...feature.open.slice(0, 4).map(item => `- ${item.path}:${item.line} ${item.text}`)] : []),
      ...(feature.history.length ? ["Recent changes", ...feature.history.slice(0, 3).map(commit => `- ${shortSha(commit.sha)} ${commit.at.slice(0, 10)} ${commit.subject}`)] : []),
    ] : []),
    ...(takeaways.some(t => t.state === "stale" || t.state === "removed") ? ["Some prior takeaways are stale and awaiting re-verification."] : []),
  ].join("\n")).text;
}
