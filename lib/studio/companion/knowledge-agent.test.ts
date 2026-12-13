import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import test from "node:test";
import { knowledgeAgentCompletion, knowledgeAgentVersion } from "../knowledge-agent/tools";
import { StudioJobError } from "../worker/handlers";
import { createKnowledgeAgentHandler } from "./knowledge-agent";

const id = "ac000000-0000-4000-8000-000000000001";
const job = {
  id, location_id: "fixture", kind: "studio.knowledge_agent", lease_token: id, attempts: 1, max_attempts: 5,
  payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id, pasteSubmissionId: id, pasteProposalVersion: 1, promptVersion: knowledgeAgentVersion },
  route: { candidates: [{ kind: "device_codex" }] },
};
const context = { workerId: "test", signal: new AbortController().signal };
const base = {
  credentials: { origin: "http://localhost", token: "studio_device_" + "a".repeat(43) }, deviceId: id,
  enabled: () => true, usage: async () => ({ codex: { remaining: 80, windows: [], at: new Date().toISOString() } }),
};

async function pasteFixture(run: (call: (name: string, args: object) => Promise<Record<string, unknown>>) => Promise<string>) {
  const calls: string[] = [];
  const section = { partId: id, ordinal: 2, startByte: 65_536, endByte: 70_000, sourceBytes: 120_000, text: "The current section.", coverage: "partial" };
  const subjectInstructions = {
    goal: "Teach orchard care", lenses: ["how_to"], outline: [{ id, parentId: id, name: "Planting and soil" }],
  };
  const handler = createKnowledgeAgentHandler({
    ...base,
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.leaseToken, job.lease_token);
      calls.push(body.tool);
      return Response.json({ ok: true, data: body.tool === "read_source_chunk" ? section : { completeRequested: true, coverage: "partial" } });
    },
    adapter: () => ({
      provider: "codex",
      readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
      generate: async request => {
        assert.match(request.prompt, /current stored paste section/);
        assert.doesNotMatch(request.prompt, /The current section/);
        assert.deepEqual(JSON.parse(request.prompt).subjectInstructions, subjectInstructions);
        assert.match(JSON.parse(request.prompt).placement, /Read the current outline/);
        assert.ok(request.knowledgeAgent!.tools.includes("propose_paste_change"));
        const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
        try {
          const call = async (name: string, args: object) => {
            const response = once(socket, "data");
            socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
            const [bytes] = await response;
            return JSON.parse(JSON.parse(String(bytes)).result.content[0].text);
          };
          assert.deepEqual(await call("read_source_chunk", { sourceRevisionId: id }), section);
          const outcome = await run(call);
          assert.deepEqual(calls, ["read_source_chunk"], "Coverage must wait for the provider outcome");
          return request.validate(outcome);
        } finally {
          socket.destroy();
        }
      },
    }),
  });
  return { calls, result: handler({ ...job, payload: { ...job.payload, subjectInstructions } }, context) };
}

const skip = { processedPartIds: [id], proposalIds: [], skipReason: "No new change." };

test("a lease saves a legitimate pure Skip after the provider confirms success", async () => {
  const { calls, result } = await pasteFixture(async call => {
    assert.equal((await call("complete_intake", skip)).completionPending, true);
    return "section_ready";
  });
  const completion = knowledgeAgentCompletion.parse(await result);
  assert.equal("provider" in completion && completion.provider, "codex");
  assert.deepEqual(calls, ["read_source_chunk", "complete_intake"]);
});

for (const [outcome, code] of [
  ["required_tool_unavailable", "knowledge_tool_unavailable"],
  ["tool_error", "knowledge_tool_error"],
  ["The proposal tool was unavailable.", "knowledge_tool_error"],
] as const) {
  test(`a paste agent outcome of ${outcome} fails without recording coverage`, async () => {
    const { calls, result } = await pasteFixture(async call => {
      await call("complete_intake", skip);
      return outcome;
    });
    await assert.rejects(result, error => error instanceof StudioJobError && error.code === code);
    assert.deepEqual(calls, ["read_source_chunk"]);
  });
}

test("a missing MCP tool fails even if the agent claims success", async () => {
  const { calls, result } = await pasteFixture(async call => {
    assert.equal((await call("propose_change", {})).error, "unknown_tool");
    await call("complete_intake", skip);
    return "section_ready";
  });
  await assert.rejects(result, error => error instanceof StudioJobError && error.code === "knowledge_tool_unavailable");
  assert.deepEqual(calls, ["read_source_chunk"]);
});

test("a provider harness failure after requesting completion records no coverage", async () => {
  const { calls, result } = await pasteFixture(async call => {
    await call("complete_intake", skip);
    throw new Error("invalid_provider_result");
  });
  await assert.rejects(result, error => error instanceof StudioJobError && error.code === "knowledge_comparison_failed");
  assert.deepEqual(calls, ["read_source_chunk"]);
});

test("recovery after the final acknowledged section skips provider generation", async () => {
  const handler = createKnowledgeAgentHandler({
    ...base,
    adapter: () => assert.fail("A final checkpoint must avoid generation"),
    fetcher: async () => Response.json({ ok: true, data: { completeRequested: true, coverage: "complete" } }),
  });
  assert.deepEqual(knowledgeAgentCompletion.parse(await handler(job, context)), { knowledgeAgent: true, capability: id, checkpointOnly: true });
});

test("an outline setup prompt sends the goal, lenses and topics through one proposal tool", async () => {
  let captured: { prompt: string; skill: string; tools: readonly string[] } | undefined;
  const handler = createKnowledgeAgentHandler({
    ...base,
    adapter: () => ({
      provider: "codex",
      readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
      generate: async request => {
        captured = { prompt: request.prompt, skill: request.knowledgeAgent!.skill, tools: request.knowledgeAgent!.tools };
        const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
        try {
          const response = once(socket, "data");
          socket.write(JSON.stringify({
            jsonrpc: "2.0", id: 1, method: "tools/call", params: {
              name: "complete_intake", arguments: { processedPartIds: [id], proposalIds: [], skipReason: "Subject setup." },
            },
          }) + "\n");
          await response;
          return request.validate("Setup proposed.");
        } finally {
          socket.destroy();
        }
      },
    }),
    fetcher: async () => Response.json({ ok: true, data: { completeRequested: true, coverage: "complete" } }),
  });
  const result = await handler({
    ...job,
    payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id, promptVersion: knowledgeAgentVersion,
      setup: true, answerOnly: true, setupOutlineVersion: 1 },
  }, context);
  assert.ok(captured);
  assert.match(JSON.parse(captured.prompt).goal, /Call propose_setup once with the goal, lenses and outline/);
  assert.match(captured.skill, /parentIndex/);
  assert.ok(captured.tools.includes("propose_setup"));
  assert.ok(captured.tools.includes("suggest_sources"));
  assert.ok(!captured.tools.includes("propose_change"));
  assert.equal("reply" in result && result.reply, "Setup proposed.");
});
