import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import test from "node:test";
import { knowledgeAgentCompletion, knowledgeAgentVersion } from "../knowledge-agent/tools";
import { StudioJobError } from "../worker/handlers";
import { InvalidProviderResult } from "./cli-events";
import { createLocalTextAdapter, type LocalProvider, type NativeUsage } from "./providers";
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

async function pasteFixture(run: (call: (name: string, args: object) => Promise<Record<string, unknown>>) => Promise<string>, limits?: { tokens: number; timeMs: number; usage?: NativeUsage }, editorialPreferences?: string[]) {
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
        if (limits) {
          assert.equal(JSON.parse(request.prompt).budget.unitTokens, limits.tokens);
          assert.ok(request.timeoutMs! <= limits.timeMs);
          if (limits.usage) request.onUsage?.(limits.usage);
        }
        assert.doesNotMatch(request.prompt, /The current section/);
        assert.deepEqual(JSON.parse(request.prompt).subjectInstructions, subjectInstructions);
        assert.deepEqual(JSON.parse(request.prompt).editorialPreferences, editorialPreferences);
        if (editorialPreferences) {
          assert.match(JSON.parse(request.prompt).editorialScope, /only to shape proposals/);
          assert.ok(Buffer.byteLength(JSON.stringify(JSON.parse(request.prompt).editorialPreferences)) <= 3000);
        }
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
          const { runBudgetRemaining, ...read } = await call("read_source_chunk", { sourceRevisionId: id });
          assert.deepEqual(read, section);
          if (limits) assert.ok(runBudgetRemaining);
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
  const budget = limits ? { runBudget: { deadline: new Date(Date.now() + limits.timeMs).toISOString(),
    remainingMs: limits.timeMs, remainingTokens: limits.tokens, unitMs: limits.timeMs, unitTokens: limits.tokens, paidMicros: 0 } } : {};
  return { calls, traces, result: handler({ ...job, payload: { ...job.payload, subjectInstructions, editorialPreferences, ...budget } }, context) };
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

test("the native paste prompt carries a bounded set of confirmed editorial preferences", async () => {
  const rules = Array.from({ length: 4 }, (_, i) => String(i) + "𐐀".repeat(179));
  const { result } = await pasteFixture(async call => {
    assert.equal((await call("complete_intake", skip)).completionPending, true);
    return "section_ready";
  }, undefined, rules);
  assert.ok(await result);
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

test("metered paste sends one whole checkpoint with the final receipt and preserves unknown usage", async () => {
  for (const usage of [undefined, { input: 0, cached: 0, output: 0 }]) {
    const { calls, result } = await pasteFixture(async call => {
      await call("complete_intake", skip);
      return "section_ready";
    }, { tokens: 96_000, timeMs: 2000, usage });
    const receipt = knowledgeAgentCompletion.parse(await result);
    assert.ok("pasteCheckpoint" in receipt);
    assert.deepEqual(receipt.pasteCheckpoint, skip);
    assert.deepEqual(receipt.usage, usage ?? null);
    assert.deepEqual(calls, ["read_source_chunk"]);
  }
});

test("short time, small context, and excess reported tokens cannot advance the paste", async () => {
  const finish = async (call: (name: string, args: object) => Promise<Record<string, unknown>>) => {
    await call("complete_intake", skip);
    return "section_ready";
  };
  const time = await pasteFixture(async call => {
    await finish(call);
    await new Promise(resolve => setTimeout(resolve, 120));
    return "section_ready";
  }, { tokens: 96_000, timeMs: 100 });
  await assert.rejects(time.result, { code: "knowledge_time_limit" });
  assert.deepEqual(time.calls, ["read_source_chunk"]);
  const context = await pasteFixture(async () => assert.fail("This context cannot launch the provider"), { tokens: 1, timeMs: 2000 });
  await assert.rejects(context.result, { code: "knowledge_context_limit" });
  const billed = await pasteFixture(finish, { tokens: 96_000, timeMs: 2000, usage: { input: 96_000, cached: 10, output: 1 } });
  await assert.rejects(billed.result, { code: "knowledge_token_limit" });
  assert.deepEqual(billed.calls, ["read_source_chunk"]);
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

const calibration = { statementId: id, evidenceId: id, revision: 1, text: "The observatory recalibrates the spectrograph every fourteen nights." };
const rejectedCalibration = { ...calibration, text: "The observatory recalibrates the spectrograph every four nights." };
const calibrationQuestion = "When is the instrument that separates incoming light due for another adjustment?";
const quote = "We have decided the observatory will recalibrate the spectrograph every seven nights instead of fourteen.";
const text = "The observatory recalibrates the spectrograph every seven nights.";
const decision = {
  quote, text, target: calibration, conflict: false,
  levels: { headline: "Spectrograph calibration every seven nights", bullets: [
    "**Calibration interval:** Recalibrate the spectrograph every seven nights.",
    "**Instrument scope:** The seven-night interval applies to the spectrograph.",
    "**Observatory schedule:** The observatory uses a seven-night calibration interval for the spectrograph.",
  ] },
};
const unknown = { outcome: "unknown", claims: [] };
const known = { outcome: "known", claims: [calibration] };
const discussionQuote = "The loading bay uses amber floor markers.";

for (const provider of ["codex", "claude"] as const) {
  test(`${provider} Answer, Discuss and decision receipts use the restricted typed tool and ignore trailing prose`, async () => {
    const cases = [
      { question: calibrationQuestion, receipt: known },
      { question: "How often is calibration due, and who signs the log?", receipt: { ...known, outcome: "uncertain", missing: "who signs the log" } },
      { question: "Which instrument do you mean?", receipt: { outcome: "uncertain", claims: [] } },
      { question: "What if we recalibrated every four nights?", receipt: unknown },
      { question: "A visitor said “Recalibrate every four nights.”", receipt: unknown },
      { question: "Who signs the log?", receipt: unknown },
      { question: "Which passage identifies the marker colour?", discussion: true,
        receipt: { outcome: "known", claims: [], discussionQuotes: [discussionQuote] } },
      { question: "What colour does the approved loading bay policy require?", discussion: true,
        receipt: { outcome: "uncertain", claims: [], discussionQuotes: [discussionQuote] } },
      { question: "Which passage identifies the marker colour, and who approved it?", discussion: true,
        receipt: { outcome: "uncertain", claims: [], discussionQuotes: [discussionQuote], missing: "who approved it" } },
      { question: "Who inspects the roof?", discussion: true,
        receipt: { outcome: "unknown", claims: [], discussionQuotes: [] } },
      { question: quote, receipt: { ...unknown, decision }, decision: true },
      { question: "We have decided to label the 🜨 calibration file Earth.", decision: true,
        receipt: { ...unknown, decision: { quote: "We have decided to label the 🜨 calibration file Earth.",
          text: "The 🜨 calibration file is labelled Earth.", target: null, conflict: false,
          levels: { headline: "Earth label", bullets: ["**Calibration label:** The file is labelled Earth.",
            "**File identifier:** The Earth label applies to the 🜨 calibration file.",
            "**Document name:** Use Earth for the 🜨 calibration file."] } } } },
    ];
    for (const fixture of cases) {
      const completion = await contextFixture(provider, fixture);
      if (fixture.decision) {
        const submitted = fixture.receipt.decision!;
        assert.deepEqual(completion.answer, { ...unknown, decision: { ...submitted, levels: {
          headline: submitted.levels.headline, bullets: submitted.levels.bullets.map(text => ({ text, citations: [0] })),
          sentenceSpans: [{ start: 0, end: Array.from(submitted.text).length, citations: [0] }],
        } } });
      } else assert.deepEqual(completion.answer, fixture.receipt);
      assert.equal(completion.reply, undefined);
    }
  });
}

test("bad coverage, altered evidence and malformed receipts fail without a second provider call", async () => {
  for (const fixture of [
    { question: calibrationQuestion, receipt: { ...known, outcome: "uncertain", missing: calibrationQuestion }, error: "invalid_answer_coverage" },
    { question: calibrationQuestion, receipt: { ...known, claims: [rejectedCalibration] }, error: "unread_answer_evidence" },
    { question: quote, receipt: { ...unknown, decision: { ...decision, quote: quote + " Invented." } }, error: "invalid_decision_passage" },
    { question: quote, receipt: { ...unknown, decision: { ...decision, target: rejectedCalibration } }, error: "unread_answer_evidence" },
    { question: quote, receipt: { ...unknown, decision: { ...decision, levels: { ...decision.levels, bullets: ["Loose words.", "More words.", "Other words."] } } }, error: "invalid_answer_receipt" },
    { question: quote, receipt: { ...unknown, decision: null }, error: "invalid_input" },
    { question: quote, discussion: true, receipt: { ...unknown, decision }, error: "invalid_answer_scope" },
    { question: "Which colour?", discussion: true, receipt: { ...unknown, discussionQuotes: [discussionQuote] }, error: "invalid_answer_receipt" },
    { question: "Which colour?", discussion: true, receipt: { outcome: "known", claims: [], discussionQuotes: ["Forged quote"] }, error: "unread_answer_evidence" },
  ]) {
    await assert.rejects(contextFixture("codex", fixture), error => error instanceof StudioJobError && error.message === "invalid_provider_result: missing_answer_receipt");
  }
  await assert.rejects(contextFixture("codex", { question: calibrationQuestion, receipt: known, failedTurn: true }),
    error => error instanceof StudioJobError && error.message === "invalid_provider_result: turn_failed");
});

test("dated evidence keeps the search date and exact revision through the typed broker receipt", async () => {
  const asOf = "2025-02-28";
  const evidence = { ...calibration, asOf };
  const question = "What was the calibration interval on 2025-02-28?";
  const result = await contextFixture("codex", { question, asOf, receipt: { ...known, claims: [evidence] } });
  assert.deepEqual(result.answer, { ...known, claims: [evidence] });
  await assert.rejects(contextFixture("codex", { question, asOf, receipt: known, error: "unread_answer_evidence" }),
    error => error instanceof StudioJobError && error.message === "invalid_provider_result: missing_answer_receipt");
});

async function contextFixture(provider: LocalProvider, fixture: {
  question: string; receipt: Record<string, unknown>; asOf?: string; discussion?: boolean; error?: string; failedTurn?: boolean;
}) {
  let runs = 0;
  const expectedTools = fixture.discussion ? ["read_section", "submit_answer"] : ["search_knowledge", "read_section", "submit_answer"];
  const calls: string[] = [];
  const adapter = createLocalTextAdapter(provider, async ({ args, input }) => {
    const reply = (stdout: string) => ({ stdout, stderr: "" });
    if (args.includes("--version")) return reply("2.1.334");
    if (args.includes("--help")) return reply("--ignore-user-config --ignore-rules --ephemeral --output-schema --json --safe-mode --restricted --tools --strict-mcp-config --json-schema --no-session-persistence");
    if (args.includes("status")) return reply(provider === "claude" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Logged in using ChatGPT");
    assert.equal(++runs, 1);
    const setting = (key: string) => JSON.parse(args.find(arg => arg.startsWith(key + "="))!.slice(key.length + 1));
    const skill = provider === "codex" ? setting("developer_instructions") : args[args.indexOf("--system-prompt") + 1];
    const endpoint = provider === "codex" ? setting("mcp_servers.knowledge.args").at(-1)
      : JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers.knowledge.args.at(-1);
    const prompt = JSON.parse(input!);
    assert.equal(prompt.question, fixture.question);
    assert.equal(prompt.discussionId, fixture.discussion ? id : undefined);
    assert.match(skill, /identify each fact it asks for/);
    assert.match(skill, /Use current accepted evidence for present-tense questions/);
    if (fixture.discussion) {
      assert.match(skill, /its exact quotes can provide complete coverage by themselves/);
      assert.match(skill, /only accepted claims establish the approved fact/);
      assert.match(skill, /partial coverage, ambiguity, or conflicting evidence/);
    }
    assert.match(skill, /Matching words are unnecessary/);
    assert.match(skill, /hypotheticals, examples, reports or quotations/);
    assert.match(skill, /Leave decision absent/);
    assert.doesNotMatch(skill, /propose_change|spectrograph|loading bay|lantern|sentenceSpans/);
    const socket = createConnection(endpoint);
    try {
      const rpc = async (method: string, params = {}) => {
        const response = new Promise<string>(resolve => {
          let line = "";
          const onData = (chunk: Buffer) => {
            line += String(chunk);
            if (line.endsWith("\n")) { socket.off("data", onData); resolve(line); }
          };
          socket.on("data", onData);
        });
        socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
        return JSON.parse(await response).result;
      };
      const inventory = await rpc("tools/list");
      assert.deepEqual(inventory.tools.map((item: { name: string }) => item.name), expectedTools);
      const answerTool = inventory.tools.at(-1);
      assert.deepEqual(answerTool.inputSchema.required, ["outcome", "claims"]);
      assert.deepEqual(answerTool.inputSchema.properties.decision.required, ["quote", "text", "target", "conflict", "levels"]);
      assert.match(skill, new RegExp('"discussionQuotes"'));
      const dated = fixture.asOf ? { asOf: fixture.asOf } : {};
      if (!fixture.discussion) await rpc("tools/call", { name: "search_knowledge", arguments: { query: "calibration interval", ...dated } });
      await rpc("tools/call", { name: "read_section", arguments: { id, ...dated, ...(fixture.asOf ? { revision: calibration.revision } : {}) } });
      const receipt = await rpc("tools/call", { name: "submit_answer", arguments: fixture.receipt });
      assert.equal(receipt.isError, !!fixture.error);
      const receiptResponse = JSON.parse(receipt.content[0].text);
      assert.equal(receiptResponse.error, fixture.error);
      if (!fixture.error) assert.equal(receiptResponse.answerStaged, true);
    } finally { socket.destroy(); }
    const events = provider === "codex" ? [
      { type: "turn.started" }, ...expectedTools.map(tool => ({ type: "item.completed", item: { type: "mcp_tool_call", server: "knowledge", tool } })),
      { type: "item.completed", item: { type: "agent_message", text: "Receipt ready." } }, { type: fixture.failedTurn ? "turn.failed" : "turn.completed" },
    ] : [
      { type: "system", subtype: "init", tools: expectedTools.map(tool => `mcp__knowledge__${tool}`), skills: [], mcp_servers: [{ name: "knowledge", status: "connected" }] },
      { type: "result", subtype: "success", is_error: false, result: "Receipt ready." },
    ];
    return reply(events.map(event => JSON.stringify(event)).join("\n"));
  }, () => true);
  const handler = createKnowledgeAgentHandler({ ...base, adapter: () => adapter,
    usage: async () => ({}), fetcher: async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      calls.push(request.tool);
      assert.equal(request.input.asOf, fixture.asOf);
      if (fixture.asOf && request.tool === "read_section") assert.equal(request.input.revision, calibration.revision);
      const data = request.tool === "search_knowledge" ? { items: [{ id }] } : fixture.discussion
        ? { proposal: discussionQuote, quotes: [discussionQuote], accepted: [] } : { claims: [fixture.asOf ? { ...calibration, asOf: fixture.asOf } : calibration] };
      return Response.json({ ok: true, data });
    },
  });
  try {
    return await handler({ ...job, route: { candidates: [{ kind: `device_${provider}` }] },
      payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id, promptVersion: knowledgeAgentVersion,
        answerOnly: true, answerVersion: 2, question: fixture.question, answerScope: "subject", discussionId: fixture.discussion ? id : undefined },
    }, context);
  } finally {
    assert.deepEqual(calls, fixture.discussion ? ["read_section"] : ["search_knowledge", "read_section"]);
  }
}

test("Library receipts require complete evidence and measured native usage within the lease", async () => {
  for (const mode of ["success", "before-launch", "large-read", "native-limit", "cumulative-limit", "token-limit", "missing-usage"] as const) {
    const calls: string[] = [];
    const unitTokens = mode === "before-launch" ? 1 : 96_000;
    const source = mode === "large-read" ? "𐐀".repeat(18_000) : mode === "cumulative-limit"
      ? "The seed tray has a serial plate for the storage rack. ".repeat(500) : "Seed trays have a serial plate.";
    const run = createKnowledgeAgentHandler({
      ...base,
      fetcher: async (_url, init) => {
        const { tool } = JSON.parse(String(init?.body));
        calls.push(tool);
        const data = tool === "read_thread" ? {
          parts: [{ partId: id, text: source }],
          related: [{ frameIndex: 1, text: "Serial plate dimensions" }], coverage: "complete", nextCursor: null,
        } : tool === "list_outline" ? { items: [], approvedCount: 0 } : { items: [] };
        assert.ok(["read_thread", "list_outline", "search_knowledge"].includes(tool));
        return Response.json({ ok: true, data });
      },
      adapter: () => ({
        provider: "codex",
        readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
        generate: async request => {
          assert.notEqual(mode, "before-launch");
          assert.match(request.knowledgeAgent!.skill, /Related speech or slide OCR is timed context only/);
          const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
          const lines = createInterface({ input: socket });
          try {
            const call = async (name: string, args: object) => {
              const response = once(lines, "line");
              socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
              const [bytes] = await response;
              return JSON.parse(JSON.parse(String(bytes)).result.content[0].text);
            };
            const checkpoint = { changes: [], coverage: { partId: id, skipReason: skip.skipReason } };
            if (mode === "cumulative-limit") {
              const opened = await call("open_library_section", {});
              assert.equal(opened.section.parts[0].text, source);
              let error: string | undefined;
              for (let index = 0; index < 5 && !error; index++) {
                const result = await call("read_library_context", { reads: [
                  { tool: "search_knowledge", input: { query: `rack section ${index}` } },
                ] });
                error = result.error;
              }
              assert.equal(error, "knowledge_context_limit");
              assert.equal((await call("stage_library_section", checkpoint)).error, "knowledge_context_limit");
              request.onUsage?.({ input: 1100, cached: 0, output: 100 });
              return request.validate("Finished the saved section.");
            }
            assert.equal((await call("read_source_chunk", { sourceRevisionId: id })).error, "unknown_tool");
            assert.equal((await call("stage_library_section", checkpoint)).error, "incomplete_coverage");
            const read = await call("open_library_section", {});
            if (mode === "large-read") {
              assert.equal(read.error, "knowledge_context_limit");
              assert.equal(read.section, undefined);
              throw new InvalidProviderResult("turn_failed");
            }
            assert.deepEqual(read.section.related, [{ frameIndex: 1, text: "Serial plate dimensions" }]);
            assert.equal((await call("stage_library_section", checkpoint)).error, "incomplete_coverage");
            assert.equal((await call("read_library_context", { reads: [{ tool: "search_knowledge", input: { query: "serial plate" } }] })).error, undefined);
            assert.equal((await call("stage_library_section", checkpoint)).completionPending, true);
            assert.deepEqual(calls, ["read_thread", "list_outline", "search_knowledge"]);
            if (mode === "native-limit") throw new InvalidProviderResult("context_limit");
            if (mode !== "missing-usage") request.onUsage?.({ input: mode === "token-limit" ? 96_000 : 1100, cached: 0, output: 100 });
            return request.validate("Finished the saved section.");
          } finally {
            lines.close();
            socket.destroy();
          }
        },
      }),
    });
    const result = run({ ...job, payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id,
      update: true, sourceKind: "watch", promptVersion: knowledgeAgentVersion, sourceIntakeVersion: 1, sourceSectionsVersion: 1,
      runBudget: { deadline: new Date(Date.now() + 10_000).toISOString(),
        remainingMs: 10_000, remainingTokens: unitTokens, unitMs: 10_000, unitTokens, paidMicros: 0 } } }, context);
    if (mode === "success") {
      const receipt = knowledgeAgentCompletion.parse(await result);
      assert.ok("sourceCheckpoint" in receipt);
      assert.deepEqual(receipt.sourceCheckpoint, skip);
      assert.deepEqual(receipt.usage, { input: 1100, cached: 0, output: 100 });
    } else await assert.rejects(result, { code: mode === "token-limit" ? "knowledge_token_limit"
      : mode === "missing-usage" ? "knowledge_usage_missing" : "knowledge_context_limit" });
    if (mode === "cumulative-limit") {
      assert.deepEqual(calls.slice(0, 2), ["read_thread", "list_outline"]);
      assert.ok(calls.length > 3 && calls.slice(2).every(tool => tool === "search_knowledge"));
    } else {
      assert.deepEqual(calls, mode === "before-launch" ? [] : mode === "large-read" ? ["read_thread"]
        : ["read_thread", "list_outline", "search_knowledge"]);
    }
  }
});

test("an exhausted direct video lease stops before tool or provider dispatch", async () => {
  const handler = createKnowledgeAgentHandler({
    ...base,
    fetcher: async () => assert.fail("A zero-budget lease exposed source evidence"),
    adapter: () => assert.fail("A zero-budget lease selected a provider"),
  });
  const runBudget = {
    deadline: new Date(Date.now() + 10_000).toISOString(),
    remainingMs: 10_000, unitMs: 10_000, remainingTokens: 0, unitTokens: 0, paidMicros: 0,
  };
  await assert.rejects(handler({ ...job, payload: {
    subjectId: id, topicId: id, sourceRevisionId: id, capability: id, videoDestinationId: id,
    sourceKind: "watch", update: true, sourceIntakeVersion: 1, sourceSectionsVersion: 1,
    promptVersion: knowledgeAgentVersion, runBudget,
  } }, context), (error: unknown) => error instanceof StudioJobError && error.code === "knowledge_budget_exhausted");
});

test("native context refusal narrows the scheduled exchange without retrying a model or writing coverage", async () => {
  for (const reason of ["context_limit", "cli_output_limit"] as const) {
    let calls = 0;
    const reduced: string[] = [];
    const run = createKnowledgeAgentHandler({
      ...base,
      conversationRecovery: {
        collection: async () => undefined,
        reduce: async job => { reduced.push(job.id); },
      },
      fetcher: async () => assert.fail("A refused native comparison must not stage coverage"),
      adapter: () => ({
        provider: "codex",
        readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
        generate: async request => {
          calls++;
          assert.match(request.knowledgeAgent!.skill, /Reserve a call to stage coverage/);
          throw new InvalidProviderResult(reason);
        },
      }),
    });
    await assert.rejects(run({ ...job, payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id,
      sourceKind: "watch", promptVersion: knowledgeAgentVersion, watchId: id, collectionId: id,
      runBudget: { deadline: new Date(Date.now() + 10_000).toISOString(),
        remainingMs: 10_000, remainingTokens: 96_000, unitMs: 10_000, unitTokens: 96_000, paidMicros: 0 } } }, context),
    { code: "knowledge_context_limit" });
    assert.equal(calls, 1);
    assert.deepEqual(reduced, [id]);
  }
});
