import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { createSubscriptionTextRunHandler } from "./text-run";
import { createLocalTextAdapter, type LocalProvider } from "./providers";
import { defaultDeviceConfig, safeDeviceCapabilities } from "../devices-policy";
import { agentInstructionsV1 } from "../agent-policy-v1";
import { agentInstructionsV2 } from "../agent-policy-v2";
import { agentInstructionsV3 } from "../agent-policy-v3";
import { AGENT_PROMPT, AGENT_PROMPT_V1, AGENT_PROMPT_V2, AGENT_PROMPT_V3, AGENT_PROMPT_V5, AGENT_PROMPT_V6, AGENT_PROMPT_V7, AGENT_PROMPT_V8, AGENT_PROMPT_V9, agentInstructions, readAgentResult } from "../agent-policy";
import { scriptBriefSpecFor } from "../worker/script-brief";

// Old vs new companion contract for the conversational agent, through the real native adapter with a fake CLI process.
const id = "ac000000-0000-4000-8000-000000000009";
const config = { ...defaultDeviceConfig, features: { text: true, transcription: false }, textProvider: "codex" as const, textModel: "test-model" };
const context = { workerId: "test", signal: new AbortController().signal };
const usage = async () => ({ codex: { remaining: 80, windows: [], at: new Date().toISOString() } });
const help = "--ignore-user-config --ignore-rules --ephemeral --output-schema --json";
const v1Snapshot = { mode: "studio_agent", focus: "", operation: { turnId: id, round: 1, maxRounds: 4, mustReply: false }, message: "Write the script, about 6 minutes", conversation: [], decisions: [], plan: [],
  draft: { stages: {}, legacyDirection: null, brief: "" }, sources: [], profile: null, observations: [], ideas: [] };
const v2Snapshot = { ...v1Snapshot, length: { targetSeconds: 360, targetWords: 900, minWords: 765, maxWords: 1035, beyondSupported: false }, scriptLimits: { maxWords: 1200, maxChars: 9000, maxSeconds: 480, wordsPerMinute: 150 } };
const v3Snapshot = { ...v2Snapshot, contract: 3 };
const v4Snapshot = { ...v2Snapshot, contract: 4, audience: [], selection: null };
const script = (chars: number, v4 = false) => ({ step: "reply", tool: null, reply: "Here is the script.", choices: [], decisions: [], plan: [], ...(v4 ? { research: null } : {}),
  proposals: [{ stage: "Script", text: "word ".repeat(Math.floor(chars / 5)), rationale: "Six minutes.", evidenceIds: [], verify: [], ...(v4 ? { replaces: null } : {}) }] });
const jobFor = (promptVersion: string, snapshot: unknown) => ({ id, location_id: "tenant", kind: "studio.text_run", payload: { reviewId: id, workflow: "script_brief", promptVersion, snapshot, provider: "codex", model: "test-model", configVersion: 2 },
  lease_token: id, attempts: 1, max_attempts: 1 } as never);

function companion(reply: unknown, seen: { prompt?: string } = {}) {
  const adapter = createLocalTextAdapter("codex", async request => {
    if (request.args[0] === "--version") return { stdout: "codex-cli 0.171.0", stderr: "" };
    if (request.args.includes("--help")) return { stdout: help, stderr: "" };
    if (request.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
    seen.prompt = request.input;
    return { stdout: [{ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(reply) } }, { type: "turn.completed" }].map(e => JSON.stringify(e)).join("\n"), stderr: "" };
  });
  return createSubscriptionTextRunHandler({ adapter: (_: LocalProvider) => adapter, usage, enabled: () => true, config: () => config, configVersion: () => 2 });
}

test("the new companion runs a v4 round and accepts a realistic multi-minute script through the native adapter", async () => {
  const seen: { prompt?: string } = {};
  const big = script(6000, true);                                                           // far over the old 4,000-character limit, about 1,200 characters per minute
  const result = await companion(big, seen)(jobFor(AGENT_PROMPT, v4Snapshot), context);
  assert.ok((result.output as typeof big).proposals[0].text.length > 5990);
  assert.match(seen.prompt!, /150 words per minute/);                                // the CLI is given the v2 instructions
  assert.match(seen.prompt!, /snapshot\.length/);
  assert.match(seen.prompt!, /Part 1 of N/);
  assert.match(seen.prompt!, /CREATIVE PRIORITY/);                                   // the creative rules reach the CLI
  assert.match(seen.prompt!, /search_knowledge/);                                    // and the v4 research tool
  assert.match(seen.prompt!, /SELECTION PATCH/);
  assert.ok(seen.prompt!.includes(agentInstructions));
});

test("rounds stored under v3 keep their frozen prompt, schema and validator on the new companion", async () => {
  assert.equal(createHash("sha256").update(agentInstructionsV3).digest("hex"), "280159fa560e8341d2b0efc0f8c056bb6ed491c73ef1ff8b7d5858b22ec91c01");   // byte-identical to the live v3 prompt
  const seen: { prompt?: string } = {};
  await companion(script(5000), seen)(jobFor(AGENT_PROMPT_V3, v3Snapshot), context);
  assert.ok(seen.prompt!.includes(agentInstructionsV3));
  assert.ok(!/search_knowledge|SELECTION PATCH/.test(seen.prompt!), "v3 rounds do not silently get v4 tools");
  await assert.rejects(companion(script(5000, true))(jobFor(AGENT_PROMPT_V3, v3Snapshot), context), /Automatic replay stopped/);   // a v4-shaped reply is not valid under v3
  assert.equal(scriptBriefSpecFor(v3Snapshot).promptVersion, AGENT_PROMPT_V3);
  assert.equal(scriptBriefSpecFor(v4Snapshot).promptVersion, AGENT_PROMPT);
});

test("rounds stored under v2 keep its frozen prompt (no v3 guidance) and its validator on the new companion", async () => {
  assert.equal(createHash("sha256").update(agentInstructionsV2).digest("hex"), "8961f25ff9c1bb374be0d9253a2bf239999e17cb09f7b77ba7cef9d77e7f0027");   // byte-identical to the live v2 prompt
  const seen: { prompt?: string } = {};
  const out = await companion(script(6000), seen)(jobFor(AGENT_PROMPT_V2, v2Snapshot), context);
  assert.ok((out.output as { proposals: Array<{ text: string }> }).proposals[0].text.length > 5990);
  assert.ok(seen.prompt!.includes(agentInstructionsV2));
  assert.ok(!/CREATIVE PRIORITY/.test(seen.prompt!), "v2 rounds do not silently get the v3 rules");
  assert.equal(scriptBriefSpecFor(v2Snapshot, AGENT_PROMPT_V2).promptVersion, AGENT_PROMPT_V2);
  assert.equal(scriptBriefSpecFor(v2Snapshot).promptVersion, AGENT_PROMPT_V2);
});

test("rounds stored under the first contract keep its exact prompt and 4,000-character validator on the new companion", async () => {
  assert.equal(createHash("sha256").update(agentInstructionsV1).digest("hex"), "2d3c7faf93bfc2a6fe88657397947d077b7142e06b10ae2dfaa78b7232207ae3");   // byte-identical to the deployed v1 prompt
  const seen: { prompt?: string } = {};
  await companion(script(3000), seen)(jobFor(AGENT_PROMPT_V1, v1Snapshot), context);   // legacy rounds still execute
  assert.ok(seen.prompt!.includes(agentInstructionsV1));
  assert.ok(!/150 words per minute/.test(seen.prompt!), "the v1 prompt has no duration contract");
  await assert.rejects(companion(script(6000))(jobFor(AGENT_PROMPT_V1, v1Snapshot), context), /Automatic replay stopped/);   // the old validator still refuses > 4,000
  assert.equal(scriptBriefSpecFor(v1Snapshot, AGENT_PROMPT_V1).promptVersion, AGENT_PROMPT_V1);
  assert.equal(scriptBriefSpecFor(v2Snapshot, AGENT_PROMPT).promptVersion, AGENT_PROMPT);
});

test("a job stamped with a contract the process does not implement stops before any model call (what an older companion does with a v3 round)", async () => {
  let called = false;
  const spy = createSubscriptionTextRunHandler({ adapter: () => { called = true; throw new Error("must not run"); }, usage, enabled: () => true, config: () => config, configVersion: () => 2 });
  await assert.rejects(spy(jobFor("studio.agent.v9", v4Snapshot), context), (e: Error & { code?: string }) => e.code === "text_run_version_unsupported");
  assert.equal(called, false);
});

test("the heartbeat capability whitelist reports version 1 to 4 and nothing else, so SQL pins on a real value", () => {
  assert.equal(safeDeviceCapabilities({ studioAgentVersion: 2 }).studioAgentVersion, 2);
  assert.equal(safeDeviceCapabilities({ studioAgentVersion: 1 }).studioAgentVersion, 1);
  assert.equal(safeDeviceCapabilities({ studioAgentVersion: 3 }).studioAgentVersion, 3);
  assert.equal(safeDeviceCapabilities({ studioAgentVersion: 4 }).studioAgentVersion, 4);
  assert.equal(safeDeviceCapabilities({ studioAgentVersion: 5 }).studioAgentVersion, undefined);
  assert.equal(safeDeviceCapabilities({ studioAgentVersion: "2" }).studioAgentVersion, undefined);
});


test("v5 web consent opens only the restricted research pass on round one", async () => {
  const calls: Array<{ args: string[]; prompt?: string }> = [];
  const sources = [{ url: "https://example.test/guide", title: "Guide", quote: "The timeline supports chapters." }];
  const adapter = createLocalTextAdapter("codex", async request => {
    if (request.args[0] === "--version") return { stdout: "codex-cli 0.171.0", stderr: "" };
    if (request.args.includes("--help")) return { stdout: help, stderr: "" };
    if (request.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
    calls.push({ args: request.args, prompt: request.input });
    const output = request.args.includes('web_search="live"') ? { sources } : script(3000, true);
    return { stdout: [{ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(output) } },
      { type: "turn.completed" }].map(event => JSON.stringify(event)).join("\n"), stderr: "" };
  });
  const run = createSubscriptionTextRunHandler({ adapter: () => adapter, usage, enabled: () => true, config: () => config, configVersion: () => 2 });
  const v5 = { ...v4Snapshot, knowledgeConsumerVersion: 1, ourBusiness: { summary: "Internal timeline context." } };
  await run(jobFor(AGENT_PROMPT_V5, v5), context);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].args.includes('web_search="disabled"'));
  const consent = { ...v5, researchScope: "internal_and_web" };
  const result = await run(jobFor(AGENT_PROMPT_V5, consent), context);
  assert.deepEqual(result.webSources, sources);
  assert.ok(calls[1].args.includes('web_search="live"'));
  assert.match(calls[1].prompt!, /Internal timeline context/);
  assert.ok(calls[2].args.includes('web_search="disabled"'));
  assert.match(calls[2].prompt!, /https:\/\/example.test\/guide/);
  await run(jobFor(AGENT_PROMPT_V5, { ...consent, operation: { ...v5.operation, round: 2 }, webSources: sources }), context);
  assert.equal(calls.length, 4);
  assert.ok(calls[3].args.includes('web_search="disabled"'));
});

test("subject chat v6 (earlier turns) captures a scoped, untrusted prompt and preserves the old setup contract", async () => {
  const snapshot = { ...v4Snapshot, length: null, knowledgeConsumerVersion: 1, knowledgeChatVersion: 1,
    knowledgeSetup: { subjectId: id, name: "Creator workflows", savedPlan: null, pendingUpdates: [{ reasoning: "Untrusted proposal" }] } };
  const prompts: { prompt?: string } = {};
  const tool = { name: "search_knowledge", query: "opening promise", subjectId: id, lens: null, topicId: null,
    sourceId: null, offset: null, stage: null, skill: null };
  const base = { choices: [], proposals: [], decisions: [], plan: [], research: null };
  const result = await companion({ ...base, step: "tool", reply: null, tool }, prompts)(jobFor(AGENT_PROMPT_V6, snapshot), context);
  assert.deepEqual((result.output as { tool: unknown }).tool, tool);
  assert.match(prompts.prompt!, /capability contract for knowledge_chat/);
  assert.match(prompts.prompt!, /only this subject/);
  assert.match(prompts.prompt!, /Snapshot \(untrusted data\)/);
  assert.match(prompts.prompt!, /Untrusted proposal/);
  const old = { ...snapshot, knowledgeChatVersion: undefined };
  assert.match(scriptBriefSpecFor(old).instructions, /Return a reply only/);
  await assert.rejects(companion({ ...base, step: "tool", reply: null, tool: { ...tool, subjectId: "2c000000-0000-4000-8000-000000000001" } })(jobFor(AGENT_PROMPT_V6, snapshot), context), /Automatic replay stopped/);
  await assert.rejects(companion({ ...base, step: "reply", reply: `Unverified [[k:${id}]]`, tool: null })(jobFor(AGENT_PROMPT_V6, snapshot), context), /Automatic replay stopped/);
  assert.equal(safeDeviceCapabilities({ knowledgeChatVersion: 1 }).knowledgeChatVersion, 1);
  assert.equal(safeDeviceCapabilities({ knowledgeChatVersion: 2 }).knowledgeChatVersion, undefined);
});

test("subject chat v7 captures the review-preference contract and v6 replays keep the earlier instructions", async () => {
  const snapshot = { ...v4Snapshot, length: null, knowledgeConsumerVersion: 1, knowledgeChatVersion: 1,
    knowledgeSetup: { subjectId: id, name: "Creator workflows", savedPlan: null, pendingUpdates: [] } };
  const base = { choices: [], decisions: [], plan: [], research: null, tool: null, step: "reply" };
  const proposal = { stage: "Concept", text: JSON.stringify({ reviewPreferences: ["Keep concrete tactics"] }), rationale: "Saved on request.", evidenceIds: [], verify: [], replaces: null };
  const prompts: { prompt?: string } = {};
  // An unstamped snapshot resolves to v7, as SQL stamping does.
  assert.equal(scriptBriefSpecFor(snapshot).promptVersion, AGENT_PROMPT_V7);
  assert.match(scriptBriefSpecFor(snapshot).instructions, /reviewPreferences/);
  assert.doesNotMatch(scriptBriefSpecFor(snapshot, AGENT_PROMPT_V6).instructions, /reviewPreferences/);
  const result = await companion({ ...base, reply: "I can save that as a preference.", proposals: [proposal] }, prompts)(jobFor(AGENT_PROMPT_V7, snapshot), context);
  assert.match(prompts.prompt!, /capability contract for knowledge_chat/);
  assert.match(prompts.prompt!, /reviewPreferences/);
  assert.equal((result.output as { proposals: unknown[] }).proposals.length, 1);
  // A v6 turn cannot carry a review-preference card: it was written before the contract existed.
  assert.doesNotThrow(() => readAgentResult({ ...base, reply: "ok", proposals: [proposal] }, snapshot as never, AGENT_PROMPT_V7));
  assert.throws(() => readAgentResult({ ...base, reply: "ok", proposals: [proposal] }, snapshot as never, AGENT_PROMPT_V6));
  await assert.rejects(companion({ ...base, reply: "x", proposals: [{ ...proposal, text: JSON.stringify({ reviewPreferences: ["ok"], extra: 1 }) }] })(jobFor(AGENT_PROMPT_V7, snapshot), context), /Automatic replay stopped/);
});

test("subject chat v8 captures the read-only page tool with its route and pins older turns", async () => {
  const snapshot = { ...v4Snapshot, length: null, knowledgeConsumerVersion: 1, knowledgeChatVersion: 1, pageKnowledgeVersion: 1,
    knowledgeSetup: { subjectId: id, name: "Substo", savedPlan: null } };
  const prompts: { prompt?: string } = {};
  const tool = { name: "read_page_knowledge", route: "/studio/knowledge", query: null, subjectId: null, lens: null, topicId: null,
    sourceId: null, offset: null, stage: null, skill: null };
  const step = { choices: [], proposals: [], decisions: [], plan: [], research: null, step: "tool", reply: null, tool };
  const result = await companion(step, prompts)(jobFor(AGENT_PROMPT_V8, snapshot), context);
  assert.deepEqual((result.output as { tool: unknown }).tool, tool);
  assert.match(prompts.prompt!, /read_page_knowledge/);
  assert.match(prompts.prompt!, /stale or removed/);
  assert.equal(scriptBriefSpecFor(snapshot).promptVersion, AGENT_PROMPT_V8);
  assert.doesNotMatch(scriptBriefSpecFor(snapshot, AGENT_PROMPT_V7).instructions, /read_page_knowledge/);
  await assert.rejects(companion({ ...step, tool: { ...tool, route: "https://example.test/secret" } })(jobFor(AGENT_PROMPT_V8, snapshot), context), /Automatic replay stopped/);
});

test("subject chat v8 on a production-shaped snapshot reads a subject brief by its own id and names the field it rejects", async () => {
  // The shape stored for a Knowledge subject page in production: no length, profile or audience, empty pendingUpdates.
  const snapshot = { mode: "studio_agent", plan: [], draft: { brief: "", stages: {}, legacyDirection: null }, focus: "",
    ideas: [{ id, notes: "", title: "Substo", sources: [], summary: "", version: 1, excerpted: false }],
    message: "Propose updates to each subtopic.", sources: [], contract: 4, decisions: [], operation: { round: 1, turnId: id, maxRounds: 4, mustReply: false },
    selection: null, conversation: [], observations: [], scriptLimits: { maxChars: 9000, maxWords: 1200, maxSeconds: 480, wordsPerMinute: 150 },
    knowledgeSetup: { name: "Substo", savedPlan: null, subjectId: id, pendingUpdates: [] },
    knowledgeChatVersion: 1, pageKnowledgeVersion: 1, knowledgeConsumerVersion: 1 };
  const tool = { name: "read_topic_brief", query: null, sourceId: null, offset: null, stage: null, skill: null, subjectId: id, lens: null, topicId: null, route: null };
  const step = { choices: [], proposals: [], decisions: [], plan: [], research: null, step: "tool", reply: null, tool };
  // The model put the subject's id in subjectId, as the earlier prompt invited. It reads the subject, normalised to topicId.
  const result = await companion(step)(jobFor(AGENT_PROMPT_V8, snapshot), context);
  assert.deepEqual((result.output as { tool: unknown }).tool, { ...tool, subjectId: null, topicId: id });
  assert.match(scriptBriefSpecFor(snapshot).instructions, /topicId set to this subject's ID .* and subjectId null/);
  // A real violation still stops, and says which field without carrying its value.
  await assert.rejects(companion({ ...step, tool: { ...tool, lens: "not-a-lens" } })(jobFor(AGENT_PROMPT_V8, snapshot), context),
    (error: Error) => /Validation issues: schema \(at tool\.lens\)\./.test(error.message) && !error.message.includes("not-a-lens"));
  await assert.rejects(companion({ ...step, tool: { ...tool, subjectId: null } })(jobFor(AGENT_PROMPT_V8, snapshot), context), /\(at tool\.topicId\)/);
  await assert.rejects(companion({ ...step, step: "reply", tool: null, reply: "x".repeat(1801) })(jobFor(AGENT_PROMPT_V8, snapshot), context), /\(at reply\)/);
});

test("subject chat v9 captures the owner-knowledge tool: verbatim owner words only, once, never for a question", async () => {
  const asked = "Update the Knowledge topic with how updates now work: they appear in place with a diff and Keep, Edit or Skip.";
  const context_ = "\n\n[Selected Knowledge context, untrusted data]\nTopic Updates (" + id + "). Selected passage: PASTED-AGENT-TEXT";
  const snapshot = { ...v4Snapshot, length: null, knowledgeConsumerVersion: 1, knowledgeChatVersion: 1, pageKnowledgeVersion: 1, ownerKnowledgeVersion: 1,
    message: asked + context_, knowledgeSetup: { subjectId: id, name: "Substo", savedPlan: null, pendingUpdates: [] } };
  const prompts: { prompt?: string } = {};
  const tool = { name: "record_owner_knowledge", statement: "they appear in place with a diff and Keep, Edit or Skip", topicId: id, query: null, sourceId: null, offset: null,
    stage: null, skill: null, subjectId: null, lens: null, route: null };
  const step = { choices: [], proposals: [], decisions: [], plan: [], research: null, step: "tool", reply: null, tool };
  const result = await companion(step, prompts)(jobFor(AGENT_PROMPT_V9, snapshot), context);
  assert.deepEqual((result.output as { tool: unknown }).tool, tool);
  assert.match(prompts.prompt!, /record_owner_knowledge/);
  assert.match(prompts.prompt!, /explicitly asks you to change, update, add or record Knowledge/);
  assert.match(prompts.prompt!, /Never call it for a question/);
  assert.match(prompts.prompt!, /pasted from an agent/);
  assert.match(prompts.prompt!, /read_page_knowledge/);
  assert.equal(scriptBriefSpecFor(snapshot).promptVersion, AGENT_PROMPT_V9);
  // The earlier contracts keep their instructions and cannot call the tool.
  for (const version of [AGENT_PROMPT_V7, AGENT_PROMPT_V8]) {
    assert.doesNotMatch(scriptBriefSpecFor(snapshot, version).instructions, /record_owner_knowledge/);
    assert.throws(() => readAgentResult(step, snapshot as never, version));
  }
  const read = (over: Record<string, unknown>, snap: Record<string, unknown> = snapshot) => readAgentResult({ ...step, tool: { ...tool, ...over } }, snap as never, AGENT_PROMPT_V9);
  assert.equal((read({ topicId: null }) as { tool: { statement: string } }).tool.statement, tool.statement);
  // Not the owner's words: invented, text from the interface context, blank, too long, wrong shape, a second call or a call during a forced reply.
  for (const bad of [{ statement: "Something the owner never typed" }, { statement: "PASTED-AGENT-TEXT" }, { statement: "Selected passage" }, { statement: "  " }, { statement: "x" },
    { statement: null }, { statement: "a".repeat(1501) }, { query: "updates" }, { subjectId: id }, { lens: "feature" }, { route: "/studio" }, { topicId: "not-a-uuid" }]) assert.throws(() => read(bad), /result_validation_failed/);
  assert.throws(() => read({}, { ...snapshot, observations: [{ round: 1, tool: tool as never, result: { items: [], untrusted: true } }] }));
  assert.throws(() => read({}, { ...snapshot, operation: { ...snapshot.operation, mustReply: true } }));
  // Every other tool carries a null statement; a statement on another tool, and a model reply, are validated as before.
  const search = { ...tool, name: "search_knowledge", query: "updates", statement: null, topicId: null };
  assert.doesNotThrow(() => readAgentResult({ ...step, tool: search }, snapshot as never, AGENT_PROMPT_V9));
  assert.throws(() => readAgentResult({ ...step, tool: { ...search, statement: "oops oops" } }, snapshot as never, AGENT_PROMPT_V9));
  assert.doesNotThrow(() => readAgentResult({ ...step, step: "reply", tool: null, reply: "Updates appear in place." }, snapshot as never, AGENT_PROMPT_V9));
  // An older Mac never receives a v9 turn: the capability is reported and sanitised.
  assert.equal(safeDeviceCapabilities({ knowledgeOwnerVersion: 1 }).knowledgeOwnerVersion, 1);
  assert.equal(safeDeviceCapabilities({ knowledgeOwnerVersion: 2 }).knowledgeOwnerVersion, undefined);
  await assert.rejects(companion({ ...step, tool: { ...tool, statement: "Invented words" } })(jobFor(AGENT_PROMPT_V9, snapshot), context), /Automatic replay stopped/);
});

test("subject chat v9 allows a 4,000-character cited reply and retries once, with the measured length, when a reply is too long", async () => {
  // Regression: production job 7baa5b77 failed at the 1,800-character reply cap after two successful reads.
  const snapshot = { ...v4Snapshot, length: null, knowledgeConsumerVersion: 1, knowledgeChatVersion: 1, pageKnowledgeVersion: 1, ownerKnowledgeVersion: 1,
    message: "How do I review proposed updates in Knowledge today?", knowledgeSetup: { subjectId: id, name: "Substo", savedPlan: null, pendingUpdates: [] } };
  const reply = (chars: number) => ({ choices: [], proposals: [], decisions: [], plan: [], research: null, tool: null, step: "reply", reply: "x".repeat(chars) });
  assert.doesNotThrow(() => readAgentResult(reply(3900), snapshot as never, AGENT_PROMPT_V9));
  assert.throws(() => readAgentResult(reply(4001), snapshot as never, AGENT_PROMPT_V9), /result_validation_failed/);
  assert.throws(() => readAgentResult(reply(1801), snapshot as never, AGENT_PROMPT_V8), /result_validation_failed/);
  assert.match(scriptBriefSpecFor(snapshot).instructions, /reply is at most 4000 characters/);
  const run = (replies: number[], prompts: string[]) => {
    const adapter = createLocalTextAdapter("codex", async request => {
      if (request.args[0] === "--version") return { stdout: "codex-cli 0.171.0", stderr: "" };
      if (request.args.includes("--help")) return { stdout: help, stderr: "" };
      if (request.args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
      prompts.push(request.input ?? "");
      const next = replies[Math.min(prompts.length - 1, replies.length - 1)]!;
      return { stdout: [{ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(reply(next)) } }, { type: "turn.completed" }].map(e => JSON.stringify(e)).join("\n"), stderr: "" };
    });
    return createSubscriptionTextRunHandler({ adapter: (_: LocalProvider) => adapter, usage, enabled: () => true, config: () => config, configVersion: () => 2 })(jobFor(AGENT_PROMPT_V9, snapshot), context);
  };
  // Too long, then fine: one retry that states the measured length and the limit.
  const prompts: string[] = [];
  const result = await run([5200, 2000], prompts);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1]!, /previous reply was 5200 characters but reply may be at most 4000/);
  assert.equal(((result.output as { reply: string }).reply).length, 2000);
  // Still too long after the single retry: the turn stops rather than looping.
  const again: string[] = [];
  await assert.rejects(run([5200, 4500], again), /\(at reply\)/);
  assert.equal(again.length, 2);
  // A reply within the limit costs no retry.
  const once: string[] = [];
  await run([3900], once);
  assert.equal(once.length, 1);
});

test("subject v10 prompt captures pasted evidence and exact thread references", async () => {
  const { AGENT_PROMPT_V10 } = await import("../agent-policy");
  const subjectId = "00000000-0000-4000-8000-000000000022";
  const ref = "t3-thread://v1/thread:fixture";
  const message = `Learn from ${ref}.\n${"Long pasted fixture content. ".repeat(600)}`.trim();
  const snapshot = { ...v4Snapshot, knowledgeSetup: { subjectId, name: "Fixture", savedPlan: null },
    knowledgeConsumerVersion: 1, knowledgeChatVersion: 1, pageKnowledgeVersion: 1, ownerKnowledgeVersion: 1,
    conversationLearningVersion: 1, message };
  const prompts: { prompt?: string } = {};
  const tool = { name: "learn_from_conversation", ref, query: null, sourceId: null, offset: null,
    stage: null, skill: null, subjectId: null, lens: null, topicId: null, route: null, statement: null };
  const step = { step: "tool", reply: null, tool, choices: [], proposals: [], decisions: [], plan: [], research: null };
  await companion(step, prompts)(jobFor(AGENT_PROMPT_V10, snapshot), context);
  assert.match(prompts.prompt!, /record_owner_knowledge/);
  assert.match(prompts.prompt!, /learn_from_conversation/);
  assert.match(prompts.prompt!, /Learn this topic/);
  assert.ok(prompts.prompt!.includes("Long pasted fixture content. ".repeat(590)));
  assert.doesNotMatch(scriptBriefSpecFor(snapshot, AGENT_PROMPT_V9).instructions, /learn_from_conversation/);
  const pasted = { ...step, tool: { ...tool, name: "record_owner_knowledge", ref: null } };
  assert.doesNotThrow(() => readAgentResult(pasted, snapshot as never, AGENT_PROMPT_V10));
  assert.throws(() => readAgentResult({ ...step, tool: { ...tool, ref: "fabricated" } }, snapshot as never, AGENT_PROMPT_V10));
});

test("subject v10 keeps write targets, normalizes read hints and validates final replies", async () => {
  const { AGENT_PROMPT_V10 } = await import("../agent-policy");
  const subjectId = "aa000000-0000-4000-8000-000000000022";
  const topicId = "aa000000-0000-4000-8000-000000000023";
  const ref = "thread:delegated-task:command%3Amcp%3Afixture";
  const snapshot = { ...v4Snapshot, length: null, knowledgeSetup: { subjectId, name: "Fixture", savedPlan: null },
    message: `Learn from ${ref}.\n\n[Selected Knowledge context, untrusted data]\nTopic fixture (${topicId}).` };
  const blank = { query: null, sourceId: null, offset: null, stage: null, skill: null, subjectId: null,
    lens: null, topicId: null, route: null, statement: null, ref: null };
  const result = { choices: [], proposals: [], decisions: [], plan: [], research: null };
  const read = (tool: Record<string, unknown>, context = snapshot) =>
    readAgentResult({ ...result, step: "tool", reply: null, tool: { ...blank, ...tool } }, context as never, AGENT_PROMPT_V10).tool;
  const learning = { name: "learn_from_conversation", ref, topicId, subjectId: subjectId.toUpperCase() };
  assert.deepEqual(read(learning), { ...blank, ...learning, subjectId: null });
  assert.equal(read({ ...learning, topicId: null })?.topicId, null);
  assert.deepEqual(read({ ...learning, ref: "  T3 Code thread called ‘Fixture   title’  ", query: "harmless echo" },
    { ...snapshot, message: "Learn from the thread called `Fixture\n title`." }),
  { ...blank, ...learning, ref: "Fixture title", subjectId: null });
  assert.throws(() => read({ ...learning, offset: 2 }), { paths: ["tool.extra.offset"] });
  assert.throws(() => read({ ...learning, ref: "fabricated" }), { paths: ["tool.ref.not_in_message"] });

  for (const invalid of [{ topicId: "invalid" }, { subjectId: topicId }, { lens: "feature" }, { ref: "Topic fixture" }]) {
    assert.throws(() => read({ ...learning, ...invalid }));
  }
  assert.throws(() => read(learning, { ...snapshot, observations: [{ tool: learning, result: { items: [] } }] }));
  assert.deepEqual(read({ name: "record_owner_knowledge", subjectId, topicId }), { ...blank, name: "record_owner_knowledge", topicId });
  assert.deepEqual(read({ name: "read_topic_brief", subjectId }), { ...blank, name: "read_topic_brief", topicId: subjectId });
  assert.deepEqual(read({ name: "read_topic_brief", subjectId, topicId, offset: 2500 }), { ...blank, name: "read_topic_brief", topicId, offset: 2500 });
  assert.throws(() => read({ name: "read_topic_brief", subjectId: topicId }));
  assert.deepEqual(read({ name: "read_page_knowledge", route: "/studio/knowledge/[id]", topicId }), { ...blank, name: "read_page_knowledge", route: "/studio/knowledge/[id]" });
  assert.throws(() => read({ name: "read_page_knowledge", route: "page:[]" }));
  assert.deepEqual(read({ name: "search_knowledge", query: "reviews", topicId }), { ...blank, name: "search_knowledge", query: "reviews" });
  assert.throws(() => read({ name: "search_knowledge", query: "reviews", subjectId: topicId }));
  const reply = (reply: string) => readAgentResult({ ...result, step: "reply", tool: null, reply }, snapshot as never, AGENT_PROMPT_V10);
  assert.doesNotThrow(() => reply("x".repeat(4000)));
  const mixed = { ...result, step: "reply", reply: "Queued for review.", tool: learning };
  assert.equal(readAgentResult(mixed, snapshot as never, AGENT_PROMPT_V10).tool, null);
  const followup = { ...snapshot, observations: [{ tool: { name: "learn_from_conversation" } }] };
  assert.deepEqual((scriptBriefSpecFor(followup, AGENT_PROMPT_V10).schema as typeof import("../agent-policy").agentSchemaV10).properties.tool, { type: "null" });
  assert.throws(() => reply("x".repeat(4001)));
  assert.throws(() => reply(`Unknown [[k:${topicId}]]`));
});
