import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import test from "node:test";
import { knowledgeAgentCompletion, knowledgeAgentVersion } from "../knowledge-agent/tools";
import { StudioJobError } from "../worker/handlers";
import { InvalidProviderResult } from "./cli-events";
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
  const traces: unknown[] = [];
  const section = { partId: id, ordinal: 2, startByte: 65_536, endByte: 70_000, sourceBytes: 120_000, text: "The current section.", coverage: "partial" };
  const subjectInstructions = {
    goal: "Teach orchard care", lenses: ["how_to"], outline: [{ id, parentId: id, name: "Planting and soil" }],
  };
  const handler = createKnowledgeAgentHandler({
    ...base,
    trace: trace => traces.push(trace),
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
          request.onCliEvents?.({ count: 1, events: [{ type: "turn.failed", phase: "turn", message: "[redacted]" }] });
          const outcome = await run(call);
          assert.deepEqual(calls, ["read_source_chunk"], "Coverage must wait for the provider outcome");
          return request.validate(outcome);
        } finally {
          socket.destroy();
        }
      },
    }),
  });
  return { calls, traces, result: handler({ ...job, payload: { ...job.payload, subjectInstructions } }, context) };
}

const skip = { processedPartIds: [id], proposalIds: [], skipReason: "No new change." };

test("a status word wrapped in a label or markup still counts, and other text never does", async () => {
  for (const reply of ["status: section_ready", "`section_ready`", "**section_ready**.", "Outcome - section_ready"]) {
    const { result } = await pasteFixture(async call => {
      assert.equal((await call("complete_intake", skip)).completionPending, true);
      return reply;
    });
    assert.ok(await result, reply);
  }
  const rejected = await pasteFixture(async call => {
    assert.equal((await call("complete_intake", skip)).completionPending, true);
    return "I staged the section, so section_ready.";
  });
  await assert.rejects(rejected.result);
});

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

test("a provider harness failure keeps a redacted trace and shows the reason in Jobs", async () => {
  const { calls, traces, result } = await pasteFixture(async call => {
    await call("complete_intake", skip);
    throw new InvalidProviderResult("turn_failed");
  });
  await assert.rejects(result, error => error instanceof StudioJobError && error.code === "invalid_provider_result"
    && error.message === "invalid_provider_result: turn_failed");
  assert.deepEqual(calls, ["read_source_chunk"]);
  assert.deepEqual(traces, [{
    jobId: id, calls: [{ tool: "read_source_chunk" }, { tool: "complete_intake" }],
    failure: "invalid_provider_result: turn_failed",
    cli: { count: 1, events: [{ type: "turn.failed", phase: "turn", message: "[redacted]" }] },
  }]);
});

test("a successful reply without complete_intake fails without recording coverage", async () => {
  const { calls, result } = await pasteFixture(async () => "section_ready");
  await assert.rejects(result, error => error instanceof StudioJobError && error.code === "knowledge_comparison_incomplete");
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

for (const propose of [true, false]) {
  test(propose ? "outline setup sends the goal, lenses and topics through one proposal tool" : "outline setup requires an accepted proposal", async () => {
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
            const call = async (name: string, args: object) => {
              const response = once(socket, "data");
              socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
              const [bytes] = await response;
              const result = JSON.parse(String(bytes)).result;
              assert.equal(result.isError, false);
            };
            if (propose) await call("propose_setup", { goal: "Teach orchard care", lenses: ["how_to"], reason: "Synthetic setup", outline: [{ name: "Orchard care" }] });
            await call("complete_intake", { processedPartIds: [id], proposalIds: [], skipReason: "Subject setup." });
            return request.validate("Setup proposed.");
          } finally {
            socket.destroy();
          }
        },
      }),
      fetcher: async (_url, init) => Response.json({
        ok: true, data: JSON.parse(String(init?.body)).tool === "propose_setup" ? { proposalId: id } : { completeRequested: true, coverage: "complete" },
      }),
    });
    const result = handler({
      ...job,
      payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id, promptVersion: knowledgeAgentVersion,
        setup: true, answerOnly: true, setupOutlineVersion: 1 },
    }, context);
    if (!propose) {
      await assert.rejects(result, error => error instanceof StudioJobError && error.code === "knowledge_comparison_incomplete");
      return;
    }
    const completion = await result;
    assert.ok(captured);
    assert.match(JSON.parse(captured.prompt).goal, /Call propose_setup once with the goal, lenses and outline/);
    assert.match(captured.skill, /parentIndex/);
    assert.ok(captured.tools.includes("propose_setup"));
    assert.ok(captured.tools.includes("suggest_sources"));
    assert.ok(!captured.tools.includes("propose_change"));
    assert.equal("reply" in completion && completion.reply, "Setup proposed.");
  });
}

test("Ask attaches an on-device embedding outside the captured model tool arguments", async () => {
  const vector = [1, ...Array(383).fill(0)];
  for (const ready of [true, false]) {
    const captures: Record<string, unknown>[] = [];
    const handler = createKnowledgeAgentHandler({
      ...base,
      encodeQuery: async query => {
        assert.equal(query, "archive window");
        if (!ready) throw new Error("offline");
        return vector;
      },
      adapter: () => ({
        provider: "codex",
        readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
        generate: async request => {
          assert.doesNotMatch(request.knowledgeAgent!.skill, /queryEmbedding|_queryEmbedding/);
          const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
          try {
            for (const [name,args] of [["search_knowledge", { query: "archive window" }], ["propose_change", {}]]) {
              const response = once(socket, "data");
              socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })+"\n");
              const [bytes] = await response;
              assert.equal(JSON.parse(String(bytes)).result.isError, name === "propose_change");
            }
            assert.deepEqual(request.knowledgeAgent!.tools, ["search_knowledge", "read_section"]);
            assert.match(request.knowledgeAgent!.skill, /capability contract for knowledge_answer/);
            assert.match(request.prompt, /How long is the archive window/);
            assert.throws(() => request.validate('{"outcome":"known","claims":[],"reply":"60 days"}'));
            return request.validate('{"outcome":"unknown","claims":[]}');
          } finally { socket.destroy(); }
        },
      }),
      fetcher: async (_url, init) => {
        const input = JSON.parse(String(init?.body));
        captures.push(input);
        return Response.json({ ok: true, data: input.tool === "search_knowledge" ? { items: [] } : { completeRequested: true } });
      },
    });
    const completion = await handler({ ...job, payload: { subjectId: id, topicId: id, sourceRevisionId: id,
      capability: id, promptVersion: knowledgeAgentVersion, answerOnly: true, answerVersion: 1,
      question: "How long is the archive window?", answerScope: "subject" } }, context);
    assert.deepEqual(completion.answer, { outcome: "unknown", claims: [] });
    assert.equal(captures.length, 1);
    assert.deepEqual(captures[0].input, { query: "archive window" });
    assert.deepEqual(captures[0].queryEmbedding, ready ? { profile: "e5-onnx-cpu-v1", vector } : undefined);
  }
});

test("the context answer contract classifies the saved message and offers only read tools", async () => {
  const cases = [
    { question: "What if loans lasted nine days?", outcome: { outcome: "unknown", claims: [] } },
    { question: "A visitor said “Loans last nine days.”", outcome: { outcome: "unknown", claims: [] } },
    { question: "How long is the loan, and what is the late fee?", outcome: { outcome: "uncertain", claims: [], missing: "the late fee" } },
    { question: "Which passage supports the sleeve colour?", discussionId: id,
      outcome: { outcome: "known", claims: [], discussionQuotes: ["Borrowed maps come in blue sleeves."] } },
  ];
  for (const fixture of cases) {
    const handler = createKnowledgeAgentHandler({
      ...base,
      adapter: () => ({
        provider: "codex",
        readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
        generate: async request => {
          assert.equal(JSON.parse(request.prompt).question, fixture.question);
          assert.deepEqual(request.knowledgeAgent!.tools, fixture.discussionId ? ["read_section"] : ["search_knowledge", "read_section"]);
          assert.match(request.knowledgeAgent!.skill, /actual settled decision by the speaker/);
          assert.match(request.knowledgeAgent!.skill, /hypotheticals, examples, reports or quotations/);
          assert.match(request.knowledgeAgent!.skill, /missing, one exact phrase from the question/);
          assert.doesNotMatch(request.knowledgeAgent!.skill, /propose_change/);
          if (fixture.discussionId) {
            assert.equal(JSON.parse(request.prompt).discussionId, fixture.discussionId);
            assert.match(request.knowledgeAgent!.skill, /Leave decision absent/);
          }
          return request.validate(JSON.stringify(fixture.outcome));
        },
      }),
    });
    const completion = await handler({ ...job, payload: { subjectId: id, topicId: id, sourceRevisionId: id,
      capability: id, promptVersion: knowledgeAgentVersion, answerOnly: true, answerVersion: 2,
      question: fixture.question, answerScope: "subject", discussionId: fixture.discussionId } }, context);
    assert.deepEqual(completion.answer, fixture.outcome);
  }
});
