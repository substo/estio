import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { mcpReply, withKnowledgeAgentMcp } from "./broker";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { createLocalTextAdapter, type LocalProvider } from "../companion/providers";
import { readDeviceCommand, safeDeviceCapabilities } from "../devices-policy";
import { knowledgeAgentMcpTools, knowledgeAgentPrompt, knowledgeAgentTools, knowledgeAgentToolsFor, knowledgeAgentVersion } from "./tools";

test("the MCP client accepts every tool served by the companion", async () => {
  const names = Object.keys(knowledgeAgentTools) as (keyof typeof knowledgeAgentTools)[];
  const response = await mcpReply(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    names, async () => assert.fail("Listing must not dispatch a tool"));
  assert.ok(response && "result" in response);
  const result = ListToolsResultSchema.parse(response.result);
  assert.deepEqual(result.tools.map(tool => tool.name), names);
});

const skill = readFile(new URL("./skill.md", import.meta.url), "utf8");

for (const provider of ["codex", "claude"] as const) {
  test(`${provider} receives the versioned pilot skill and replicated MCP inventory in an empty workspace`, async () => {
    await capture(provider, false, false);
    await capture(provider, false, true);
    await capture(provider, false, false, true);
  });
}
test("Claude's live inventory check fails closed if a file tool is declared", async () => {
  await assert.rejects(capture("claude", true), /invalid_provider_result/);
});

test("Codex rejects a harness error even when the turn reports completion", async () => {
  await assert.rejects(capture("codex", true, false, true), /invalid_provider_result/);
});

async function capture(provider: LocalProvider, ambient: boolean, conversation = false, paste = false) {
  const names = knowledgeAgentToolsFor(conversation, false, false, paste);
  const pilot = { command: "/fixture/shim", args: ["/fixture/socket"], tools: names, skill: knowledgeAgentPrompt(await skill, names) };
  const expected = names.map(name => `mcp__knowledge__${name}`);
  const native = createLocalTextAdapter(provider, async ({ args, cwd, input }) => {
    const reply = (stdout: string) => ({ stdout, stderr: "" });
    if (args.includes("--version")) return reply(provider === "claude" ? "2.1.334" : "0.172.0");
    if (args.includes("--help")) return reply("--ignore-user-config --ignore-rules --ephemeral --output-schema --json --safe-mode --restricted --tools --strict-mcp-config --json-schema --no-session-persistence");
    if (args.includes("status")) return reply(provider === "claude" ? '{"loggedIn":true,"authMethod":"claude.ai"}' : "Logged in using ChatGPT");
    assert.deepEqual(await readdir(cwd), []);
    assert.equal(input, "fixture only");
    const prompt = provider === "claude" ? args[args.indexOf("--system-prompt") + 1]
      : JSON.parse(args.find(arg => arg.startsWith("developer_instructions="))!.slice("developer_instructions=".length));
    assert.ok(prompt.includes(knowledgeAgentVersion));
    if (paste) assert.ok(prompt.includes("## Learn from a stored paste"));
    for (const { name, inputSchema } of knowledgeAgentMcpTools.filter(tool => names.includes(tool.name))) {
      assert.ok(prompt.includes(name));
      assert.ok(prompt.includes(JSON.stringify(inputSchema)));
    }
    if (provider === "claude") {
      assert.equal(args[args.indexOf("--tools") + 1], "");
      assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
      assert.deepEqual(args[args.indexOf("--allowedTools") + 1].split(","), expected);
      assert.deepEqual(Object.keys(JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers), ["knowledge"]);
      return reply([
        { type: "system", subtype: "init", tools: ambient ? [...expected, "Read"] : expected,
          skills: [], mcp_servers: [{ name: "knowledge", status: "connected" }] },
        { type: "result", subtype: "success", is_error: false, result: "Done." },
      ].map(value => JSON.stringify(value)).join("\n"));
    }
    for (const arg of ["--ignore-user-config", "--ignore-rules", "--ephemeral", "read-only", 'approval_policy="never"',
      'web_search="disabled"', "features.shell_tool=false", "features.view_image=false", "features.hooks=false",
      "features.plugins=false", "features.skip_host_skill_discovery=true"]) assert.ok(args.includes(arg), arg);
    assert.ok(args.includes(`mcp_servers.knowledge.enabled_tools=${JSON.stringify(names)}`));
    const error = ambient ? '{"type":"item.completed","item":{"type":"error","message":"Required MCP tool unavailable"}}\n' : "";
    return reply('{"type":"turn.started"}\n' + error + '{"type":"item.completed","item":{"type":"agent_message","text":"Done."}}\n{"type":"turn.completed"}');
  }, version => version === (provider === "claude" ? "2.1.334" : "0.172.0"));
  assert.equal(await native.generate({ prompt: "fixture only", knowledgeAgent: pilot, signal: new AbortController().signal,
    jsonSchema: {}, validate: value => value }), "Done.");
}

test("Device capabilities and transport preserve only registered pilot tools", () => {
  assert.deepEqual(safeDeviceCapabilities({ knowledgeAgentVersion: 1, handlers: ["studio.knowledge_agent", "read_code"] }),
    { knowledgeAgentVersion: 1, handlers: ["studio.knowledge_agent"] });
  const id = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
  const request = { workerId: "kb-unit", jobId: id, leaseToken: id, capability: id, tool: "read_section", input: { id } };
  assert.deepEqual(readDeviceCommand("knowledge_agent_tool", request), request);
  assert.throws(() => readDeviceCommand("knowledge_agent_tool", { ...request, tool: "submit_answer", input: { outcome: "unknown", claims: [] } }));
  assert.throws(() => readDeviceCommand("knowledge_agent_tool", { ...request, tool: "read_code" }));
  assert.throws(() => readDeviceCommand("knowledge_agent_tool", {
    ...request, tool: "read_comparison", input: { reads: [{ tool: "read_section", input: { id } }] },
  }));
  assert.throws(() => readDeviceCommand("knowledge_agent_tool", { ...request, input: { id, locationId: "other" } }));
});

test("comparison batches cannot extend the MCP operation allowance", async () => {
  const reads = Array.from({ length: 4 }, () => ({ tool: "search_knowledge", input: { query: "orchard" } }));
  const schema = knowledgeAgentTools.read_comparison.input;
  assert.equal(schema.safeParse({ reads: [...reads, reads[0]] }).success, false);
  assert.equal(schema.safeParse({ reads: [{ tool: "propose_change", input: {} }] }).success, false);
  assert.ok(!knowledgeAgentToolsFor(true).includes("read_comparison"));
  const batch = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "read_comparison", arguments: { reads } } });
  let operations = 0;
  await withKnowledgeAgentMcp(async () => {
    operations += reads.length;
    return {};
  }, async (_connection, invoke) => {
    for (let index = 0; index < 14; index++) assert.ok(await invoke(batch));
    // Spend one transport slot, then try a batch that would cross the limit.
    await invoke(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
    const refusal = await invoke(batch);
    assert.ok(refusal && "result" in refusal && "isError" in refusal.result && refusal.result.isError);
    assert.equal(operations, 56);
  }, ["read_comparison"], undefined, undefined, undefined, true);
});

test("propose_change accepts levels in the bullet format and rejects a malformed set", async () => {
  const { knowledgeAgentTools } = await import("./tools");
  const base = { requestKey: "k", operation: "revise", targetTopicId: "0d8f01cc-5813-4e91-8d5d-6e2f2f8e0c11", evidenceRefs: [{ evidenceId: "0d8f01cc-5813-4e91-8d5d-6e2f2f8e0c12" }], reason: "r", text: "t" };
  const good = { headline: "Reviewing updates", bullets: [
    { text: "**Keep updates:** It applies at once.", citations: [0] },
    { text: "**Skip updates:** It dismisses the update.", citations: [0] },
    { text: "**Check overviews:** The overview follows.", citations: [0] },
  ], sentenceSpans: [{ start: 0, end: 1, citations: [0] }] };
  assert.ok(knowledgeAgentTools.propose_change.input.safeParse({ ...base, levels: good }).success);
  assert.equal(knowledgeAgentTools.propose_change.input.safeParse({ ...base, levels: { ...good, bullets: ["one"] } }).success, false);
  assert.equal(knowledgeAgentTools.propose_change.input.safeParse({ ...base, levels: { ...good, extra: 1 } }).success, false);
});

test("setup tools are offered only to setup runs and validate lenses and URLs", () => {
  for (const conversation of [false, true]) {
    assert.ok(!knowledgeAgentToolsFor(conversation).includes("propose_setup"));
    assert.ok(!knowledgeAgentToolsFor(conversation).includes("suggest_sources"));
  }
  assert.ok(knowledgeAgentToolsFor(false, true).includes("propose_setup") && knowledgeAgentToolsFor(false, true).includes("suggest_sources"));
  assert.ok(knowledgeAgentTools.propose_setup.input.safeParse({ goal: "Teach orchard care", lenses: ["how_to"], reason: "Fits." }).success);
  assert.equal(knowledgeAgentTools.propose_setup.input.safeParse({ goal: "x", lenses: ["nonsense"], reason: "y" }).success, false);
  const proposal = { goal: "Teach orchard care", lenses: ["how_to"], reason: "Fits." };
  assert.ok(knowledgeAgentTools.propose_setup.input.safeParse({
    ...proposal, outline: [{ name: "Orchard care" }, { name: "Pruning", parentIndex: 0 }],
  }).success);
  assert.equal(knowledgeAgentTools.propose_setup.input.safeParse({
    ...proposal, outline: [{ name: "Pruning", parentIndex: 1 }, { name: "Orchard care" }],
  }).success, false);
  const source = { platform: "website", url: "https://example.com/a", title: "A", whyRelevant: "B", authority: "official" };
  assert.ok(knowledgeAgentTools.suggest_sources.input.safeParse({ sources: [source] }).success);
  assert.equal(knowledgeAgentTools.suggest_sources.input.safeParse({ sources: [{ ...source, url: "file:///etc/passwd" }] }).success, false);
  assert.match(knowledgeAgentPrompt("skill", knowledgeAgentToolsFor(false, true)), /propose_setup/);
});

test("unbound Library, watch, topic, setup and paste runs have no project tools or instructions", async () => {
  for (const flags of [
    [false], [true], [false, true], [false, false, false, true], [false, true, false, false, true],
  ] as Parameters<typeof knowledgeAgentToolsFor>[]) {
    const tools = knowledgeAgentToolsFor(...flags);
    for (const name of ["read_code", "read_project_map", "read_project_details", "save_project_progress"] as const) assert.ok(!tools.includes(name));
    const prompt = knowledgeAgentPrompt(await skill, tools);
    assert.doesNotMatch(prompt, /read_code|read_project_map|read_project_details|save_project_progress|## Learn a project overview/);
    assert.match(prompt, /## Read a source update/);
    for (const name of ["read_code", "read_project_map", "read_project_details", "save_project_progress"]) {
      const request = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } });
      let dispatched = false;
      const result = await mcpReply(request, tools, async () => { dispatched = true; return {}; });
      assert.equal(dispatched, false);
      assert.match(JSON.stringify(result), /unknown_tool/);
    }
  }
});

test("registered project learning validates areas and code citations", () => {
  const names = knowledgeAgentToolsFor(false, false, true);
  assert.ok(names.includes("read_project_map") && names.includes("save_project_progress") && names.includes("read_code"));
  assert.ok(knowledgeAgentTools.save_project_progress.input.safeParse({ areas: { "app/(main)": "0123456789abcdef" }, commit: "abcdef1" }).success);
  for (const areas of [{}, { "a/../b": "zz" }, { a: "ZZZ" }, Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`a${index}`, "0123456789abcdef"]))]) {
    assert.equal(knowledgeAgentTools.save_project_progress.input.safeParse({ areas }).success, false);
  }
  const base = { requestKey: "k", operation: "insert", targetTopicId: "7b0c1d4e-2f3a-4b5c-8d6e-9f0a1b2c3d4e", text: "x", reason: "y", levels: undefined };
  const code = { codePath: "app/page.tsx", from: 1, to: 10, quote: "export default function Page" };
  assert.ok(knowledgeAgentTools.propose_change.input.safeParse({ ...base, evidenceRefs: [code] }).success);
  assert.equal(knowledgeAgentTools.propose_change.input.safeParse({ ...base, evidenceRefs: [{ ...code, extra: 1 }] }).success, false);
  assert.match(knowledgeAgentPrompt("skill", names), /read_project_map/);
});

test("the skill teaches a generic project overview run", async () => {
  const text = await skill;
  assert.match(text, /## Learn a project overview/);
  const scope = knowledgeAgentToolsFor(false, false, true, false, false, true);
  assert.ok(scope.includes("read_project_exchange"));
  assert.ok(!knowledgeAgentToolsFor(false, false, true).includes("read_project_exchange"));
  const prompt = knowledgeAgentPrompt(text, scope);
  assert.match(prompt, /whole|entire redacted sequence/);
  assert.doesNotMatch(prompt, /## Learn a project overview|## Learn from a stored paste/);
  assert.doesNotMatch(text.slice(text.indexOf("## Learn a project overview")), /\b(?:substo|estio)\b/i);
});

test("stored paste exposes six operations and validates their transport inputs", () => {
  const names = knowledgeAgentToolsFor(false, false, false, true);
  assert.deepEqual(names, ["list_outline", "search_knowledge", "read_section", "read_source_chunk",
    "propose_paste_change", "link", "complete_intake"]);
  assert.ok(!knowledgeAgentToolsFor(false).includes("propose_paste_change"));
  const advertised = { knowledgeAgentVersion: 1, knowledgeAgentPasteVersion: 2, knowledgeAgentSetupOutlineVersion: 1 };
  assert.deepEqual(safeDeviceCapabilities(advertised), advertised);
  const a = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
  const b = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
  const part = "72627b67-3bb2-4298-ba88-4ef41ca25c42";
  const change = {
    requestKey: "paste",
    targetTopicId: a,
    baseVersions: { [a]: 1, [b]: 4 },
    evidenceRefs: [{ chunkId: part, quote: " Edits support clips, sound and captions. " }],
    reason: "The paste supports the change.",
  };
  const fullText = "Edits support clips, sound and captions.";
  const levels = { headline: "Edit media", bullets: [
    { text: "**Edit clips:** Edits support clips.", citations: [0] },
    { text: "**Edit sound:** Edits support sound.", citations: [0] },
    { text: "**Edit captions:** Edits support captions.", citations: [0] },
  ], sentenceSpans: [{ start: 0, end: Array.from(fullText).length, citations: [0] }] };
  const content = { text: fullText, levels, independentClaims: [fullText] };
  for (const [tool, input] of [
    ["propose_paste_change", { ...change, ...content, operation: "add" }],
    ["propose_paste_change", { ...change, ...content, operation: "revise", targetIds: [a], conflict: true }],
    ["propose_paste_change", { ...change, ...content, operation: "merge", targetIds: [a, b] }],
    ["propose_paste_change", { ...change, operation: "confirm", targetIds: [a] }],
    ["link", { ...change, targetIds: [a, b], relation: "related_to" }],
    ["complete_intake", { processedPartIds: [part], proposalIds: [], skipReason: "No new facts." }],
  ] as const) {
    const request = { tool, input, workerId: "kb-unit", jobId: a, leaseToken: b, capability: b };
    assert.deepEqual(readDeviceCommand("knowledge_agent_tool", request), request);
  }
  // A text that bundles separate facts goes back to the agent with a request to split it.
  const bundled = knowledgeAgentTools.propose_paste_change.input.safeParse({ ...change, ...content, operation: "add",
    independentClaims: ["Edits support clips.", "Edits support captions."] });
  assert.equal(bundled.success, false);
  assert.match(bundled.error?.issues.map(issue => issue.message).join(" ") ?? "", /2 independent claims.*Split it/);
  // Add, Revise and Merge must declare their claims; Confirm keeps the text and needs none.
  for (const operation of ["add", "revise", "merge"] as const) {
    const { independentClaims: _omitted, ...withoutClaims } = content;
    assert.equal(knowledgeAgentTools.propose_paste_change.input.safeParse({ ...change, ...withoutClaims, operation,
      ...(operation === "add" ? {} : { targetIds: operation === "merge" ? [a, b] : [a] }) }).success, false, operation);
  }
  const advertisedSchema = JSON.stringify(knowledgeAgentMcpTools.find(tool => tool.name === "propose_paste_change")!.inputSchema);
  assert.match(advertisedSchema, /independentClaims/);
  assert.match(knowledgeAgentTools.propose_paste_change.description, /one independently changeable fact/);
  assert.match(knowledgeAgentTools.propose_paste_change.description, /different words/);
  assert.match(knowledgeAgentTools.propose_paste_change.description, /waits in Review/);
  const confirm = { ...change, operation: "confirm", targetIds: [a] };
  assert.equal(knowledgeAgentTools.propose_paste_change.input.safeParse({ ...confirm, baseVersions: {} }).success, false);
  assert.equal(knowledgeAgentTools.propose_paste_change.input.safeParse({ ...confirm, text: fullText }).success, false);
  assert.equal(knowledgeAgentTools.propose_paste_change.input.safeParse({ ...confirm, evidenceRefs: [] }).success, false);
});

test("a paste proposal may carry the agent's own category and the contract holds no vocabulary", async () => {
  const a = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
  const b = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
  const part = "72627b67-3bb2-4298-ba88-4ef41ca25c42";
  const fullText = "Edits support clips, sound and captions.";
  const base = {
    requestKey: "paste", targetTopicId: a, baseVersions: { [a]: 1, [b]: 4 },
    evidenceRefs: [{ chunkId: part, quote: "Edits support clips, sound and captions." }], reason: "The paste supports the change.",
    text: fullText, independentClaims: [fullText],
    levels: { headline: "Edit media", bullets: [
      { text: "**Edit clips:** Edits support clips.", citations: [0] },
      { text: "**Edit sound:** Edits support sound.", citations: [0] },
      { text: "**Edit captions:** Edits support captions.", citations: [0] },
    ], sentenceSpans: [{ start: 0, end: Array.from(fullText).length, citations: [0] }] },
  };
  const parse = (input: object) => knowledgeAgentTools.propose_paste_change.input.safeParse(input).success;
  for (const category of ["Editing", "  Safety rules  ", "", "Équipement de sécurité", "x".repeat(48)]) {
    assert.ok(parse({ ...base, operation: "add", category }), JSON.stringify(category));
    assert.ok(parse({ ...base, operation: "revise", targetIds: [a], category }));
    assert.ok(parse({ ...base, operation: "merge", targetIds: [a, b], category }));
  }
  assert.ok(parse({ ...base, operation: "add" }), "the category is optional");
  assert.equal(parse({ ...base, operation: "add", category: "x".repeat(49) }), false);
  assert.equal(parse({ ...base, operation: "add", category: "Bad\u0007label" }), false);
  assert.equal(parse({ ...base, operation: "add", category: 7 }), false);
  const { text: _t, levels: _l, independentClaims: _c, ...confirm } = base;
  assert.equal(parse({ ...confirm, operation: "confirm", targetIds: [a], category: "Editing" }), false);
  assert.match(JSON.stringify(knowledgeAgentMcpTools.find(tool => tool.name === "propose_paste_change")!.inputSchema), /"category"/);
  const instructions = await skill;
  assert.match(instructions, /\*\*Category\*\*[^\n]*categories[^\n]*list_outline/);
  // No label list in the contract: the agent reads the subject's own labels.
  const advertised = knowledgeAgentMcpTools.find(tool => tool.name === "propose_paste_change")!.inputSchema as { properties: { category: { description: string; maxLength: number } } };
  assert.equal(advertised.properties.category.maxLength, 48);
  assert.match(advertised.properties.category.description, /Reuse a label from list_outline/);
  assert.doesNotMatch(advertised.properties.category.description, /\b(Safety|Pricing|Setup)\b/);
});
