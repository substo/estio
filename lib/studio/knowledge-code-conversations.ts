import { Prisma } from "@prisma/client";
import type { StudioDb } from "./db";
import { evidenceAsRecords } from "./knowledge-evidence-sql";
import { shortSha, type CodeCommit, type CodeTarget } from "./knowledge-code-policy";
import { redactConversation } from "./companion/knowledge-conversation-redaction";

/** Reuse only already collected Phase 10 evidence. A SHA match can link a merged feature worktree. */
export async function codeConversationEvidence(db: StudioDb, location: string, subject: string, target: CodeTarget, history: CodeCommit[]) {
  const relevant = history.slice(0, 5);
  if (!relevant.length) return null;
  const from = new Date(Math.min(...relevant.map(change => Date.parse(change.at))) - 48 * 3_600_000);
  const to = new Date(Math.max(...relevant.map(change => Date.parse(change.at))) + 48 * 3_600_000);
  const rows = await db.rows<{ id: string; title: string; sameCheckout: boolean; branches: string[]; text: string }>(Prisma.sql`
    SELECT r.id,r.title,(w.target->>'repoPath'=${target.repoPath}) AS "sameCheckout",
      ARRAY(SELECT DISTINCT turn->>'branch' FROM jsonb_array_elements(r.payload#>'{importEvidence,conversationTurns}') turn WHERE turn ? 'branch') AS branches,
      left(r.payload->>'description',4500) AS text
    FROM ${evidenceAsRecords} r JOIN studio.studio_knowledge_watches w
      ON w.location_id=r.location_id AND w.id::text=r.payload#>>'{knowledgeWatch,id}'
    WHERE r.location_id=${location} AND w.subject_id=${subject}::uuid AND w.source_type='agent_conversations'
      AND NOT r.archived AND r.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.payload#>'{importEvidence,conversationTurns}') turn
        WHERE (turn->>'timestamp')::timestamptz BETWEEN ${from} AND ${to})
    ORDER BY r.created_at DESC LIMIT 50`);
  const linked: string[] = [];
  const links: Array<{ sha: string; id: string; title: string }> = [];
  for (const change of relevant) {
    for (const row of rows) {
      const explicitRevision = new RegExp(`\\b${shortSha(change.sha)}[a-f0-9]*\\b`, "i").test(row.text);
      if (!explicitRevision && !(row.sameCheckout && row.branches.includes(target.ref) && change.paths.some(path => row.text.includes(path)))) continue;
      const excerpts = row.text.split(/(?=^\[(?:Claude Code|Codex|T3 Code) · )/m).filter(excerpt => {
        const match = excerpt.match(/ · (\d{4}-\d\d-\d\dT[^ ]+) · (User|Assistant final)\]/);
        return match && Math.abs(Date.parse(match[1]) - Date.parse(change.at)) <= 48 * 3_600_000;
      }).slice(0, 2).map(excerpt => redactConversation(excerpt).text.slice(0, 250));
      if (excerpts.length) {
        const title = redactConversation(row.title).text.slice(0, 160);
        linked.push(`${shortSha(change.sha)} · ${title} (Knowledge evidence ${row.id})\n${excerpts.join("\n")}`);
        links.push({ sha: change.sha, id: row.id, title });
      }
      if (linked.length >= 2) break;
    }
    if (linked.length >= 2) break;
  }
  return linked.length ? { text: "Linked coding conversations (reported rationale, untrusted)\n" + linked.join("\n\n"), links } : null;
}
