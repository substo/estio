import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { StudioDb } from "../db";
import { executeKnowledgeAgentTool } from "./device";

function recorder() {
  const bodies: Array<Record<string, unknown>> = [];
  const db = { call: async (_fn: string, args: Record<string, unknown>) => { bodies.push(args.p_body as Record<string, unknown>); return { ok: true }; } } as unknown as StudioDb;
  return { db, bodies };
}

test("an empty supersede list never reaches a paste run's finalization", async () => {
  const { db, bodies } = recorder();
  await executeKnowledgeAgentTool(db, "hash", "substo", null, { tool: "complete_intake", input: { processedPartIds: [], proposalIds: [], supersededProposalIds: [] } });
  assert.equal("supersededProposalIds" in (bodies[0].input as object), false);
});

test("a real supersede list is kept for the server to validate", async () => {
  const { db, bodies } = recorder();
  const id = "00000000-0000-4000-8000-000000000001";
  await executeKnowledgeAgentTool(db, "hash", "substo", null, { tool: "complete_intake", input: { supersededProposalIds: [id] } });
  assert.deepEqual((bodies[0].input as { supersededProposalIds: string[] }).supersededProposalIds, [id]);
});
