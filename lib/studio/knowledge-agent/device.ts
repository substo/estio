import { StudioDbError, type StudioDb } from "../db";
import { redactEvidenceSecrets } from "../companion/knowledge-conversation-redaction";

const errors: Record<string, [string, string]> = {
  KA001: ["denied_scope", "The requested ID is unavailable in this run's subject or source scope."],
  KA002: ["stale_revision", "A base version is stale, or this run has not yet searched Knowledge or read that statement in full. Search the subject, call read_section with each statement ID you compare, then retry with the revision it returned in baseVersions."],
  KA003: ["invalid_evidence", "Read the cited part and copy an exact quote or use an available approved citation."],
  KA004: ["invalid_input", "Check the cursor, target count, destination, change fields or request key for this operation."],
  KA014: ["invalid_evidence", "This quote occurs more than once in the cited part. Copy a longer exact passage that occurs only once, then retry."],
  KA005: ["unavailable", "The pinned source revision or requested part is unavailable."],
  KA006: ["budget_exhausted", "The staged proposal limit has been reached."],
  KA007: ["incomplete_coverage", "Use staged receipts and include all source parts, with a reason for each uncovered part."],
  KA009: ["knowledge_budget_limit", "This run reached its Knowledge allowance. See Jobs for the stopped unit."],
  KA008: ["lease_lost", "The run capability or job lease is no longer active."],
  "42501": ["denied_scope", "The device or authorizing Account no longer has access."],
  "22007": ["invalid_input", "The provided date is not a valid calendar date."],
};

const proseKeys = new Set(["text", "reason", "name", "quote", "query", "headline", "snippet", "title", "requestKey", "skipReason"]);
function visitProse(input: unknown, map: (text: string) => string, prose = false): unknown {
  if (typeof input === "string") return prose ? map(input) : input;
  if (Array.isArray(input)) return input.map(value => visitProse(value, map, prose));
  if (input && typeof input === "object") return Object.fromEntries(Object.entries(input)
    .map(([key, value]) => [key, visitProse(value, map, prose || proseKeys.has(key) || key === "skipReasons")]));
  return input;
}

export function hasKnowledgeSecret(input: unknown) {
  let secret = false;
  visitProse(input, value => {
    if (redactEvidenceSecrets(value) !== value) secret = true;
    return value;
  });
  return secret;
}

export async function executeKnowledgeAgentTool(
  db: StudioDb, tokenHash: string, app: "estio" | "substo", actor: string | null, body: Record<string, unknown>,
) {
  if (hasKnowledgeSecret(body.input)) return { error: "secret_material", message: "Remove credentials and personal contact details. Cite an exact passage free of redactions." };
  // An empty supersede list means nothing to supersede; the server accepts that key only on named-thread runs, so a paste run must not carry it.
  const input = body.input as Record<string, unknown> | undefined;
  if (body.tool === "complete_intake" && Array.isArray(input?.supersededProposalIds) && input.supersededProposalIds.length === 0) {
    const { supersededProposalIds: _empty, ...rest } = input;
    body = { ...body, input: rest };
  }
  try {
    const result = await db.call<Record<string, unknown>>("studio_knowledge_agent_device_command", {
      p_token_hash: tokenHash, p_app: app, p_operation: "knowledge_agent_tool", p_body: body, p_estio_authorized_by: actor,
    });
    if (body.tool === "project_access") return result;
    const { scanText, startChar, ...response } = result;
    if (typeof scanText === "string" && typeof startChar === "number" && typeof response.text === "string") {
      // Scan the full source so credentials crossing a part boundary are masked before the broker sees either half.
      const clean = Array.from(redactEvidenceSecrets(scanText, true));
      response.text = clean.slice(startChar, startChar + Array.from(response.text).length).join("");
    }
    if (typeof scanText === "string" && Array.isArray(response.parts)) {
      const cleaned = Array.from(redactEvidenceSecrets(scanText, true));
      response.parts = response.parts.map(({ startChar, text, ...part }) => ({
        ...part, text: cleaned.slice(startChar, startChar + Array.from(text).length).join(""),
      }));
    }
    // The pinned position applies to the whole batch. Send it on the first page.
    if (body.tool === "read_thread" && input?.cursor) delete response.readHead;
    const clean = visitProse(response, redactEvidenceSecrets) as Record<string, unknown>;
    if (body.tool === "search_knowledge" && Array.isArray(clean.items)) {
      for (const item of clean.items) if (typeof item.snippet === "string") item.snippet = item.snippet.slice(0, 420);
    }
    return clean;
  } catch (error) {
    const known = error instanceof StudioDbError && error.code ? errors[error.code] : undefined;
    if (known) return { error: known[0], message: known[1] };
    throw error;
  }
}
