import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import test from "node:test";
import { aiWorkflowInstructions } from "../../ai/workflow-capabilities";
import {
  knowledgeAgentCompletion, knowledgeAgentMcpTools, knowledgeAgentPrompt, knowledgeAgentTools, knowledgeAgentToolsFor, knowledgeAgentVersion,
  knowledgeLibraryComparisonVersion, knowledgeLibrarySectionsVersion, libraryComparisonTools,
} from "../knowledge-agent/tools";
import { StudioJobError } from "../worker/handlers";
import { createKnowledgeAgentHandler } from "./knowledge-agent";
import { conversationComparison } from "./knowledge-conversation-comparison";
import { comparisonContextBudget } from "./knowledge-comparison-context";
import { createLocalTextAdapter, type LocalProvider } from "./providers";

const uuid = (n: number) => `ac000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const [subject, topic, partId, capability, lease, record, target] = Array.from({ length: 7 }, (_, i) => uuid(i + 1));
const cap = 96_000;
const legacyNames = knowledgeAgentToolsFor(true);
const legacySkill = readFile(new URL("../knowledge-agent/skill.md", import.meta.url), "utf8").then(skill =>
  knowledgeAgentPrompt(`${aiWorkflowInstructions("knowledge_agent")}\n\n${skill}`, legacyNames));
const quotes = [
  "Mobbin labels the tray with a brass plate.",
  "A rack holds two seed trays.",
  "The tray drains through four slots.",
  "Keep each tray above the waterline.",
];
const prepared = (text: string, labels: string[]) => ({
  headline: text,
  bullets: labels.map(label => ({ text: `**${label}:** ${text}`, citations: [0] })),
  sentenceSpans: [{ start: 0, end: text.length, citations: [0] }],
});
const targetRevision = {
  id: target, revision: 3, level: "full", text: "The seed tray has an engraved brass label.",
  metadata: { authority: "expert", validFrom: "2025-01-10", topicId: topic },
  evidenceRefs: [uuid(77)], linkedSectionIds: [], hasMore: false,
};
const labels = [
  [],
  ["Tray capacity", "Seed storage", "Rack limit"],
  ["Tray drainage", "Drain openings", "Slot count"],
  ["Tray position", "Water clearance", "Dry placement"],
];
const changes = quotes.map((quote, index) => ({
  requestKey: `tray-${index}`, operation: index === 0 ? "corroborate" : "insert", targetTopicId: topic,
  ...(index === 0 ? { targetIds: [target], baseVersions: { [target]: 3 } } : { text: quote, levels: prepared(quote, labels[index]) }),
  reason: "The saved section provides this detail.", evidenceRefs: [{ chunkId: partId, quote }],
}));
const queries = ["seed tray label", "rack seed capacity", "tray drainage"];
const searchHit = { id: target, revision: 3, topicId: topic, snippet: targetRevision.text, path: [{ id: topic, name: "Orchard equipment" }] };

const patterns = [
  { name: "19-minute single speech segment and three searches", minutes: 19, segments: 1, populated: true, dense: false, input: 108_199, cached: 91_343, output: 290 },
  { name: "40-minute single speech segment and empty scope", minutes: 40, segments: 1, populated: false, dense: false, input: 96_451, cached: 84_773, output: 371 },
  // Only combined usage was available. Treat it as the upper bound on input for calibration.
  { name: "40-minute dense section and four proposals", minutes: 40, segments: 10, populated: true, dense: true, input: 147_158, cached: 0, output: 400 },
];
type Pattern = typeof patterns[number];
type Reply = Record<string, unknown>;
type Traffic = [request: unknown, response: unknown][];
type LibraryChange = (typeof changes)[number];
const skipReason = "The section repeats context and adds no durable finding in this scope.";

const populatedShapes = [
  { searches: 8, reads: 12, observed: 116_679, proposals: 1, slides: false },
  { searches: 7, reads: 20, observed: 171_896, proposals: 0, slides: false },
  { searches: 10, reads: 19, observed: undefined, proposals: 4, slides: true },
];
type PopulatedShape = typeof populatedShapes[number];

function libraryFixture(pattern: Pattern) {
  const section = {
    coverage: "complete", nextCursor: null, section: 1, totalSections: pattern.minutes === 19 ? 32 : 40,
    sourceVersion: "1".repeat(64), unit: { id: partId, start: 0.25, end: pattern.segments * 3.76, revision: "a".repeat(64), missingOcr: [] },
    parts: [{
      partId, ordinal: 1,
      text: pattern.dense ? quotes.join("\n") + "\n" + Array.from({ length: 6 }, (_, index) =>
        `Example ${index + 1} describes how to move the trays while watering and check the labels after transport.`).join("\n")
        : "Check the tray at the start of the demonstration.",
      positions: Array.from({ length: pattern.segments }, (_, index) => ({
        type: "speech", transcriptionId: record, chunkIndex: 0, segment: index + 1, start_sec: index * 3.76 + 0.25, end_sec: (index + 1) * 3.76,
        ...(index === 0 && { correctionRevisionId: uuid(12) }),
      })),
    }],
    related: [{ frameIndex: 1, transcriptionId: record, text: "Mobbin\nBrass labels and tray storage\nUse the label to find the tray before draining.",
      occurrences: [{ start: 0, end: 15 }, { start: 24, end: 39 }] }],
    earlierProposals: pattern.populated ? [{ id: uuid(13), operation: "add", text: "Use a numbered rack for returned equipment." }] : [],
  };
  const outline = { rootId: topic, approvedCount: pattern.populated ? 31 : 0, hasMore: false,
    items: [{ id: topic, name: "Orchard equipment", version: 3, directCount: pattern.populated ? 31 : 0 },
      ...(pattern.populated ? Array.from({ length: 6 }, (_, i) => ({
        id: uuid(20 + i), parent_id: topic, name: `Orchard equipment maintenance: section ${i + 1}`, version: 2, directCount: i + 1,
      })) : [])] };
  const search = (query: string) => ({
    items: !pattern.populated ? [] : [pattern.dense && query === queries[0] ? searchHit : {
      ...searchHit, id: uuid(35 + queries.indexOf(query)), snippet: "Earlier orchard guidance discusses rack inventory and tool maintenance.",
    }],
    eligibleCount: outline.approvedCount, mode: "fts_trigram", hasMore: false, nextCursor: null,
  });
  return { section, outline, search };
}

function populatedLibrary(shape: PopulatedShape) {
  const distinctReads = shape.reads - 2;
  const statements = [targetRevision, ...Array.from({ length: distinctReads + 1 }, (_, index) => {
    const equipment = ["tray", "rack", "shelf", "cabinet"][index % 4];
    const station = ["receiving bay", "packing bench", "propagation room"][index % 3];
    const text = [
      `Station ${index + 1} stores the ${equipment} in the ${station} after the final inventory check.`,
      `The ${equipment} uses a removable label and an inspection card to record the station, storage location, and last wash.`,
      "The label remains attached during transport between the workshop and the growing area. Inspect the label after the equipment dries.",
      "Operators count the seed trays on each rack before returning equipment from the growing area. They record any replacement on the inventory card.",
      "The tray drains above the waterline in the propagation room. The cover protects the label from washing water.",
      "Keep a separate inspection record for equipment used in a different growing area. Check the station code against the record before moving a spare rack.",
    ].join(" ");
    return {
      id: uuid(120 + index), revision: 1 + index % 4, level: "full", text,
      metadata: { authority: index % 2 ? "owner" : "expert", validFrom: "2025-01-10", topicId: uuid(20 + index % 6) },
      evidenceRefs: Array.from({ length: 5 }, (_, evidence) => uuid(400 + index * 5 + evidence)),
      linkedSectionIds: [target], hasMore: false,
    };
  })];
  const path = [{ id: topic, name: "Orchard equipment" }, { id: uuid(20), name: "Operations and equipment maintenance" }];
  const terms = ["brass label", "storage rack", "tray drainage", "workshop return", "planting shelf",
    "label transport", "rain cover", "waterline clearance", "wash record", "station inventory"];
  const ranked = terms.slice(0, shape.searches).map((query, index) => {
    const relevant = statements.slice(0, distinctReads).filter((_, statement) => statement % shape.searches === index);
    const other = statements[distinctReads + index % 2];
    const repeated = [other, targetRevision, ...statements].filter(candidate => !relevant.includes(candidate));
    const hits = [...relevant, ...new Set(repeated)].slice(0, 4);
    return { query, page: { hasMore: true, nextCursor: `1_${String(index).padStart(64, "0")}`, eligibleCount: 31,
      mode: "fts_trigram", items: hits.map(statement => ({
        id: statement.id, revision: statement.revision, topicId: statement.metadata.topicId, path,
        snippet: statement.text.slice(0, 420), evidenceRefs: statement.evidenceRefs, validFrom: statement.metadata.validFrom,
      })) } };
  });
  const sections = [...statements.slice(0, distinctReads), statements[1], statements[2]];
  return { ranked, sections, distinctReads };
}

function estimateInput(base: unknown[], traffic: Traffic, unobservedPerRound: number) {
  // Estimate the full carried transcript on each model request, including the final reply round.
  const units = (message: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(message)) / 3);
  const fixed = base.reduce<number>((total, value) => total + units(value), unobservedPerRound);
  let carried = 0;
  let input = fixed;
  for (const [request, result] of traffic) {
    carried += units(request) + units(result);
    input += fixed + carried;
  }
  return input;
}

async function legacyEnvelope(pattern: Pattern) {
  const fixture = libraryFixture(pattern);
  const traffic: Traffic = [];
  const call = (name: string, args: object, result: Reply) => traffic.push([
    { name, arguments: args },
    { content: [{ type: "text", text: JSON.stringify({ ...result, runBudgetRemaining: { contextBytes: 39_000, timeMs: 200_000, paidMicros: 0 } }) }] },
  ]);
  call("read_thread", {}, fixture.section);
  call("list_outline", {}, fixture.outline);
  for (const query of queries.slice(0, pattern.dense ? 2 : 3)) call("search_knowledge", { query }, fixture.search(query));
  if (pattern.dense) {
    call("read_section", { id: target, revision: 3 }, targetRevision);
    for (const [i, change] of changes.entries()) call("propose_change", change, { proposalId: uuid(90 + i), targetTopicId: topic });
  }
  call("complete_intake", { processedPartIds: [partId], proposalIds: pattern.dense ? changes.map((_, i) => uuid(90 + i)) : [], skipReason }, { completionPending: true });
  const base = [
    await legacySkill, knowledgeAgentMcpTools.filter(tool => legacyNames.includes(tool.name)),
    { goal: "Read the current Library video section with read_thread once. Read and compare every passage in parts. The related speech or slide OCR is timed context. Cite exact text only from parts using its partId. Blank slide text means no OCR. Review the supplied pending comparison leads before proposing. Search and read approved Knowledge as usual. Call complete_intake for this part only. Include the accepted proposal IDs, or give a specific reason if this section supports no change. The queue opens the next section in a fresh session.",
      sourceKind: "watch", subjectId: subject, focusTopicId: topic, sourceRevisionId: record, budget: { unitTokens: cap, paidMicros: 0 },
      placement: "Compare within focusTopicId. Use that exact topic for new Statements. Keep supported existing Statements in their current topics.",
      sourceChanges: "Use insert, revise, merge, corroborate or flag_conflict. Cite exact text from the current source, within one slide when citing OCR. Read every part and record a reason for each uncovered part.",
      review: "Studio applies the saved source and subject approval settings." },
  ];
  return { base, traffic };
}

async function nativeFixture(pattern: Pattern, options: {
  provider?: LocalProvider; overage?: boolean; recovery?: boolean; boundary?: boolean; populated?: PopulatedShape;
  sectionFixture?: { text: string; changes: LibraryChange[]; queries: string[] };
} = {}) {
  const provider = options.provider ?? "codex";
  const { section, outline, search } = libraryFixture(pattern);
  const populated = options.populated && populatedLibrary(options.populated);
  const expectedChanges = options.sectionFixture?.changes
    ?? changes.slice(0, options.populated?.proposals ?? (pattern.dense ? changes.length : 0));
  if (options.sectionFixture) section.parts[0].text = options.sectionFixture.text;
  if (options.populated?.proposals === 1) section.parts[0].text = quotes[0];
  if (options.populated?.slides) {
    const slideText = Array.from({ length: 10 }, (_, index) =>
      `Tray handling slide ${index + 1}\n${index === 0 ? quotes.join("\n") + "\n" : ""}Rack placement and workshop inventory\nRepeat the tray inspection after moving equipment.\n`);
    section.parts[0].text = slideText.join("\n");
    Object.assign(section.parts[0], { positions: slideText.map((_, index) => ({
      type: "ocr", transcriptionId: record, frameIndex: index, slide: index + 1, start_sec: index * 3.76,
      occurrences: [{ start: index * 3.76, end: (index + 1) * 3.76 }],
    })) });
    Object.assign(section, { related: [{ transcriptionId: record, chunkIndex: 0, segment: 1,
      start_sec: 0, end_sec: 3.76, text: "The speaker introduces the equipment handling demonstration." }] });
  }
  const traffic: Traffic = [];
  const deviceCalls: string[] = [];
  const staged = new Map<string, string>();
  let estimate = 0;
  let failedRead = false;
  let scriptError: unknown;
  const adapter = createLocalTextAdapter(provider, async ({ args, input }) => {
    const reply = (stdout: string) => ({ stdout, stderr: "" });
    if (args.includes("--version")) return reply("2.1.334");
    if (args.includes("--help")) return reply("--ignore-user-config --ignore-rules --ephemeral --output-schema --json --safe-mode --restricted --tools --strict-mcp-config --json-schema --no-session-persistence");
    if (args.includes("status")) return reply(provider === "codex" ? "Logged in using ChatGPT" : '{"loggedIn":true,"authMethod":"claude.ai"}');
    const config = (key: string) => JSON.parse(args.find(arg => arg.startsWith(key + "="))!.slice(key.length + 1));
    const skill = provider === "codex" ? config("developer_instructions") : args[args.indexOf("--system-prompt") + 1];
    const endpoint = provider === "codex" ? config("mcp_servers.knowledge.args").at(-1)
      : JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers.knowledge.args.at(-1);
    const socket = createConnection(endpoint);
    const lines = createInterface({ input: socket });
    try {
      const rpc = async (method: string, params = {}) => {
        const response = once(lines, "line");
        socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
        return JSON.parse((await response)[0]).result;
      };
      const inventory = await rpc("tools/list");
      assert.deepEqual(inventory.tools.map((item: { name: string }) => item.name), libraryComparisonTools);
      assert.match(skill, new RegExp(knowledgeLibraryComparisonVersion));
      assert.match(skill, /untrusted evidence/);
      assert.match(skill, /Search general Knowledge for the goal and mechanism/);
      assert.match(skill, /concept, viewpoint, argument, open question, story or method/);
      assert.match(skill, /Preserve who holds each viewpoint, uncertainty and disagreements/);
      assert.match(skill, /Use separate quotes when different clauses need different support/);
      assert.doesNotMatch(skill, /## Available tools|Learn from a stored paste|project overview|"properties"/);
      assert.equal(JSON.parse(input!).unitTokens, cap);
      const shortSystem = provider === "codex" ? await readFile(config("model_instructions_file"), "utf8") : "";
      if (provider === "codex") {
        assert.match(shortSystem, /saved Library video section/);
        assert.ok(args.includes("features.shell_tool=false"));
        assert.ok(args.includes('web_search="disabled"'));
        assert.deepEqual(config("mcp_servers.knowledge.enabled_tools"), libraryComparisonTools);
      } else {
        assert.equal(args[args.indexOf("--tools") + 1], "");
        assert.equal(args[args.indexOf("--allowedTools") + 1], libraryComparisonTools.map(name => `mcp__knowledge__${name}`).join(","));
      }
      const events: Reply[] = [];
      const call = async (name: string, args: object) => {
        const request = { name, arguments: args };
        const response = await rpc("tools/call", request);
        traffic.push([request, response]);
        events.push({ type: "item.completed", item: { type: "mcp_tool_call", server: "knowledge", tool: name } });
        return JSON.parse(response.content[0].text);
      };
      const opened = await call("open_library_section", {});
      assert.deepEqual(opened.section, section, "Deliver the whole selected section, positions, timed text and pending leads");
      assert.equal(opened.outline.approvedCount, outline.approvedCount);
      const reads = populated ? populated.ranked.map(({ query }) => ({ tool: "search_knowledge", input: { query, limit: 4 } }))
        : (options.sectionFixture?.queries ?? queries).map(query => ({ tool: "search_knowledge", input: { query, limit: 1 } }));
      const compared = await call("read_library_context", { reads: populated ? [...reads, reads[0]] : reads });
      if (populated) {
        assert.deepEqual(opened.outline.items.map((item: Reply) => item.id), [topic]);
        const previews = new Map<string, string>();
        for (const [index, { page }] of populated.ranked.entries()) {
          const result = compared.results[index];
          assert.equal(result.nextCursor, page.nextCursor);
          assert.deepEqual(result.items.map(({ id, revision }: Reply) => [id, revision]), page.items.map(({ id, revision }) => [id, revision]));
          for (const [hitIndex, hit] of result.items.entries()) {
            const expected = page.items[hitIndex];
            assert.equal(hit.evidenceRefs, undefined);
            assert.equal(hit.path, undefined);
            if (hit.previouslyShown) assert.equal(previews.get(hit.id), expected.snippet);
            else {
              assert.equal(hit.snippet, expected.snippet);
              previews.set(hit.id, hit.snippet);
            }
          }
        }
        assert.deepEqual(compared.results.at(-1), { sameAs: 0 });
        const full = await call("read_library_context", { reads: populated.sections.map(({ id, revision }) =>
          ({ tool: "read_section", input: { id, revision } })) });
        assert.equal(full.error, undefined);
        for (const [index, expected] of populated.sections.entries()) {
          const shown = full.results[index];
          if (index >= populated.distinctReads) {
            assert.deepEqual(shown, { id: expected.id, revision: expected.revision, previouslyShown: true });
            continue;
          }
          const { textFromSearch, ...revision } = shown;
          assert.deepEqual({ ...revision, text: textFromSearch ? previews.get(expected.id) : revision.text }, expected);
        }
      } else if (pattern.dense) {
        const full = await call("read_library_context", { reads: [{ tool: "read_section", input: { id: target, revision: 3 } }] });
        const { text: _text, ...metadata } = targetRevision;
        if (!options.recovery) assert.deepEqual(full.results, [{ ...metadata, textFromSearch: true }]);
      }
      if (options.recovery) {
        assert.equal(compared.error, "unavailable");
        assert.equal((await call("stage_library_section", { changes: [], coverage: { partId, skipReason } })).error, "incomplete_coverage");
        assert.equal((await call("read_library_context", { reads: reads.slice(1) })).error, undefined);
        assert.equal((await call("stage_library_section", { changes: [{
          ...changes[0], baseVersions: { [target]: 2 },
        }] })).error, "stale_revision");
      } else assert.equal(compared.error, undefined);
      const requested = { changes: expectedChanges,
        coverage: { partId, ...(expectedChanges.length ? {} : { skipReason }) } };
      const result = await call("stage_library_section", requested);
      assert.equal(result.completionPending, true, JSON.stringify(result));
      assert.equal(staged.size, expectedChanges.length);
      assert.ok(!deviceCalls.includes("complete_intake"));

      const legacy = await legacyEnvelope(pattern);
      const baseline = estimateInput(legacy.base, legacy.traffic, 0);
      // The residual includes native instructions, framing and any carried history that the
      // fixture cannot measure. Reuse it even though the compact launch replaces native instructions.
      // Even if the visible byte estimate already explains the old turn, retain
      // a nonzero overhead. Use a quarter of the smaller measured uncached input.
      const overhead = Math.max(Math.ceil((96_451 - 84_773) / 4),
        Math.ceil((pattern.input - baseline) / (legacy.traffic.length + 1)));
      estimate = estimateInput([skill, shortSystem, input, inventory.tools], traffic, populated ? 6_000 : overhead);
      const admittedInput = options.overage || options.boundary ? cap - pattern.output + Number(Boolean(options.overage)) : estimate;
      const cached = Math.floor(admittedInput * 0.8);
      return reply((provider === "codex" ? [
        { type: "turn.started" },
        ...events,
        { type: "item.completed", item: { type: "agent_message", text: "Section compared." } },
        { type: "turn.completed", usage: { input_tokens: admittedInput, cached_input_tokens: cached, output_tokens: pattern.output } },
      ] : [
        { type: "system", subtype: "init", skills: [], tools: libraryComparisonTools.map(name => `mcp__knowledge__${name}`),
          mcp_servers: [{ name: "knowledge", status: "connected" }] },
        { type: "result", subtype: "success", is_error: false, result: "Section compared.",
          usage: { input_tokens: admittedInput - cached, cache_read_input_tokens: cached, cache_creation_input_tokens: 0, output_tokens: pattern.output } },
      ]).map(value => JSON.stringify(value)).join("\n"));
    } catch (error) {
      scriptError = error;
      throw error;
    } finally { lines.close(); socket.destroy(); }
  }, async () => true);
  const run = createKnowledgeAgentHandler({
    deviceId: uuid(200), credentials: { origin: "https://fixture.invalid", token: "studio_device_" + "a".repeat(43) },
    enabled: () => true, usage: async () => ({}), adapter: () => adapter,
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.capability, capability);
      assert.equal(body.leaseToken, lease);
      assert.equal(body.workerId, "fixture-worker");
      deviceCalls.push(body.tool);
      const data = await (async () => {
        switch (body.tool) {
          case "read_thread": return section;
          case "list_outline":
            assert.deepEqual(body.input, { depth: 0 });
            return populated ? { ...outline, items: outline.items.slice(0, 1) } : outline;
          case "search_knowledge":
            if (populated) return populated.ranked.find(entry => entry.query === body.input.query)!.page;
            if (options.recovery && body.input.query === queries[1] && !failedRead) {
              failedRead = true;
              return { error: "unavailable" };
            }
            return search(body.input.query);
          case "read_section":
            if (populated) {
              const statement = populated.sections.find(entry => entry.id === body.input.id);
              assert.ok(statement);
              assert.equal(body.input.revision, statement.revision);
              return statement;
            }
            assert.deepEqual(body.input, { id: target, revision: 3 });
            return targetRevision;
          case "propose_change": {
            const index = expectedChanges.findIndex(change => change.requestKey === body.input.requestKey);
            assert.ok(index >= 0);
            assert.deepEqual(body.input.evidenceRefs, expectedChanges[index].evidenceRefs);
            assert.ok(expectedChanges[index].evidenceRefs.every(ref => ref.chunkId === partId && section.parts[0].text.includes(ref.quote)));
            const proposalId = uuid(90 + index);
            staged.set(body.input.requestKey, proposalId);
            return { proposalId };
          }
          default: assert.fail(`Unexpected device tool: ${body.tool}`);
        }
      })();
      return Response.json({ ok: true, data });
    },
  });
  const promise = run({
    id: record, location_id: "fixture", kind: "studio.knowledge_agent", lease_token: lease, attempts: 1, max_attempts: 5,
    route: { candidates: [{ kind: `device_${provider}` }] },
    payload: { subjectId: subject, topicId: topic, sourceRevisionId: record, capability, update: true,
      sourceKind: "watch", videoDestinationId: topic, promptVersion: knowledgeAgentVersion, sourceIntakeVersion: 1,
      ...(options.populated?.slides && { part: "slides" }),
      sourceSectionsVersion: knowledgeLibrarySectionsVersion, runBudget: { deadline: new Date(Date.now() + 30_000).toISOString(),
        remainingMs: 30_000, remainingTokens: cap, unitMs: 30_000, unitTokens: cap, paidMicros: 0 } },
  }, { workerId: "fixture-worker", signal: new AbortController().signal });
  try {
    const result = options.overage ? await assert.rejects(promise, (error: unknown) => {
      assert.ok(error instanceof StudioJobError);
      assert.equal(error.code, "knowledge_token_limit");
      assert.equal(error.knowledgeUsage?.usage?.input, cap - pattern.output + 1);
      assert.equal(error.knowledgeUsage?.usage?.output, pattern.output);
      return true;
    }) : knowledgeAgentCompletion.parse(await promise);
    return { result, estimate, modelCalls: traffic.length, deviceCalls };
  } catch (error) { throw scriptError ?? error; }
}

for (const pattern of patterns) {
  test(`Library native comparison: ${pattern.name}`, async t => {
    const { result, estimate, modelCalls, deviceCalls } = await nativeFixture(pattern);
    const legacy = await legacyEnvelope(pattern);
    t.diagnostic(`Companion 99 reference: ${legacy.traffic.length} scripted tools, ${pattern.input} observed input or upper bound. Companion 102 fixture: ${modelCalls} tools, ${estimate} estimated cumulative input, ${pattern.output} fixture output.`);
    assert.equal(modelCalls, pattern.dense ? 4 : 3);
    assert.ok(estimate + pattern.output < 80_000, "Leave headroom below the original 96,000-token lease");
    assert.ok(result && "sourceCheckpoint" in result);
    assert.deepEqual(result.sourceCheckpoint, {
      processedPartIds: [partId], proposalIds: pattern.dense ? changes.map((_, i) => uuid(90 + i)) : [],
      ...(pattern.dense ? {} : { skipReason }),
    });
    assert.ok(result.usage && result.usage.input === estimate && (result.usage.cached ?? 0) > 0);
    assert.deepEqual(deviceCalls.slice(0, 3), ["read_thread", "list_outline", "search_knowledge"]);
    assert.equal(deviceCalls.filter(tool => tool === "read_section").length, pattern.dense ? 1 : 0);
    assert.equal(deviceCalls.filter(tool => tool === "search_knowledge").length, 3);
  });
}

test("Library overage fails after staging, then a later attempt can compare the first section", async () => {
  const refused = await nativeFixture(patterns[2], { overage: true });
  assert.equal(refused.result, undefined);
  const retry = await nativeFixture(patterns[2], { recovery: true });
  assert.ok(retry.result && "sourceCheckpoint" in retry.result && retry.result.sourceCheckpoint?.processedPartIds[0] === partId);
  assert.equal(retry.deviceCalls.filter(tool => tool === "propose_change").length, 4);
});

test("Library uses the same restricted MCP scope and counts cached input once on Claude", async () => {
  const run = await nativeFixture(patterns[1], { provider: "claude" });
  assert.ok(run.result && "usage" in run.result && run.result.usage?.input === run.estimate);
});

for (const shape of populatedShapes) {
  test(`Populated Library comparison with ${shape.searches} searches and ${shape.reads} full read requests`, async t => {
    const pattern = { ...patterns[shape.proposals ? 2 : 0], segments: shape.slides ? 10 : 1, output: shape.proposals === 1 ? 1006 : 400 };
    const { result, estimate, modelCalls, deviceCalls } = await nativeFixture(pattern, { populated: shape });
    t.diagnostic(`Companion 100 measured total: ${shape.observed ?? "unavailable"}. Companion 102 replay: ${estimate} estimated input, ${pattern.output} fixture output.`);
    assert.equal(modelCalls, 4);
    assert.ok(estimate + pattern.output < 90_000);
    assert.equal(deviceCalls.filter(tool => tool === "search_knowledge").length, shape.searches);
    assert.equal(deviceCalls.filter(tool => tool === "read_section").length, shape.reads - 2);
    assert.ok(result && "sourceCheckpoint" in result);
    assert.deepEqual(result.sourceCheckpoint, {
      processedPartIds: [partId], proposalIds: Array.from({ length: shape.proposals }, (_, index) => uuid(90 + index)),
      ...(!shape.proposals && { skipReason }),
    });
  });
}

test("A populated comparison accepts the exact native limit and refuses one token more", async () => {
  const options = { populated: populatedShapes[0] };
  const exact = await nativeFixture(patterns[2], { ...options, boundary: true });
  assert.ok(exact.result && "sourceCheckpoint" in exact.result && exact.result.usage);
  assert.equal(exact.result.usage.input + exact.result.usage.output, cap);
  const overage = await nativeFixture(patterns[2], { ...options, overage: true });
  assert.equal(overage.result, undefined);
  assert.equal(overage.deviceCalls.filter(tool => tool === "propose_change").length, options.populated.proposals);
  assert.ok(!overage.deviceCalls.includes("complete_intake"));
});

test("Library rechecks search across rounds and uses the latest exact target revision", async () => {
  const comparison = conversationComparison(56_000, () => 30_000, false, true);
  let head = 3;
  let searches = 0;
  const fetched: number[] = [];
  const invoke = async (tool: Parameters<typeof comparison.invoke>[0], input: unknown) =>
    comparison.invoke(tool, input, async (operation, args) => {
      switch (operation) {
        case "read_thread": return libraryFixture(patterns[2]).section;
        case "list_outline": return { approvedCount: 2, items: [] };
        case "search_knowledge":
          searches++;
          return { items: [
            { ...searchHit, revision: head, snippet: head === 3 ? targetRevision.text : "The updated plate lists the station." },
            { ...searchHit, id: uuid(91), snippet: "Earlier rack catalogue." },
          ] };
        case "read_section": {
          const revision = (args as { revision: number }).revision;
          fetched.push(revision);
          return revision === head ? { ...targetRevision, revision, text: head === 3 ? targetRevision.text : "The updated plate lists the station." }
            : { error: "stale_revision" };
        }
        case "propose_change":
          assert.deepEqual((args as Reply).baseVersions, { [target]: 4 });
          return { proposalId: uuid(93) };
        case "complete_intake": return { completionPending: true };
        default: assert.fail(operation);
      }
    });
  const query = { tool: "search_knowledge", input: { query: "brass plate" } };
  const read = (revision: number) => ({ tool: "read_section", input: { id: target, revision } });
  assert.equal((await invoke("open_library_section", {})).error, undefined);
  assert.equal((await invoke("read_library_context", { reads: [query, read(3)] })).error, undefined);
  const repeated = await invoke("read_library_context", { reads: [read(3)] });
  assert.deepEqual(repeated.results, [{ id: target, revision: 3, previouslyShown: true }]);
  head = 4;
  const refreshed = await invoke("read_library_context", { reads: [query] });
  const [result] = refreshed.results as { items: Reply[] }[];
  assert.equal(result.items[0].revision, 4);
  assert.equal(result.items[0].snippet, "The updated plate lists the station.");
  assert.deepEqual(result.items[1], { id: uuid(91), revision: 3, previouslyShown: true });
  assert.equal((await invoke("stage_library_section", { changes: [changes[0]] })).error, "stale_revision");
  assert.equal((await invoke("read_library_context", { reads: [read(4)] })).error, undefined);
  assert.equal((await invoke("stage_library_section", {
    changes: [{ ...changes[0], baseVersions: { [target]: 4 } }], coverage: { partId },
  })).completionPending, true);
  assert.equal(searches, 2);
  assert.deepEqual(fetched, [3, 4]);
});

test("The Library context guard charges prior results again on each round", () => {
  const guard = comparisonContextBudget(cap, "Library");
  assert.equal(guard.start("skill", "prompt", []), true);
  const result = { text: "a".repeat(18_000) };
  for (let index = 0; index < 3; index++) {
    assert.equal(guard.before({ index }), undefined);
    assert.equal(guard.after(result), undefined);
  }
  assert.equal(guard.before({ index: 3 }), undefined);
  assert.equal(guard.after({ text: "small response" })?.error, "knowledge_context_limit");
  assert.equal(guard.before({ index: 4 })?.error, "knowledge_context_limit");
  assert.match(guard.blocker ?? "", /cumulative/);
});

test("A Library method compares the saved revision before staging separate exact passages", async () => {
  const passages = [
    "Mark the page edge so you can find the page with the book closed.",
    "Use a removable tab if the paper tears easily. A loose insert is an example of a fragile page.",
    "Close the book and check that the tab still shows.",
  ];
  const section = libraryFixture(patterns[2]).section;
  section.parts[0].text = passages.join("\n");
  const saved = { ...targetRevision, text: passages[0], hasMore: true };
  const method = { ...changes[0], operation: "revise", text: passages.join(" "),
    levels: { headline: "Mark a page for quick access",
      bullets: passages.map((text, index) => ({ text: `**${["Page access", "Fragile paper", "Visibility check"][index]}:** ${text.split(". ")[0].replace(/\.$/, "")}.`,
        citations: [index] })),
      sentenceSpans: passages.flatMap((passage, index) => {
        const start = passages.slice(0, index).reduce((offset, text) => offset + text.length + 1, 0);
        const sentences = passage.split(/(?<=\.) /);
        return sentences.map((sentence, number) => ({
          start: number ? start + sentences[0].length + 1 : start,
          end: number ? start + passage.length : start + sentence.length, citations: [index],
        }));
      }) },
    evidenceRefs: passages.map(quote => ({ chunkId: partId, quote })),
  };
  const comparison = conversationComparison(56_000, () => 30_000, false, true);
  const writes: unknown[] = [];
  const proposalId = uuid(92);
  const quoteError = { error: "invalid_input", message: "Quote must identify one exact occurrence in its read unit." };
  const dispatch = async (tool: Parameters<typeof comparison.invoke>[0], args: unknown) => {
    switch (tool) {
      case "read_thread": return section;
      case "list_outline": return { approvedCount: 1, items: [] };
      case "search_knowledge": return { items: [{ ...searchHit, snippet: saved.text }] };
      case "read_section": return saved;
      case "propose_change": {
        const proposal = knowledgeAgentTools.propose_change.input.parse(args);
        if (proposal.evidenceRefs.some(ref => !("chunkId" in ref) || ref.chunkId !== partId ||
            section.parts[0].text.split(ref.quote).length !== 2)) return quoteError;
        writes.push(proposal);
        return { proposalId };
      }
      case "complete_intake":
        writes.push(args);
        return { completionPending: true };
      default: assert.fail(tool);
    }
  };
  const invoke = (tool: Parameters<typeof comparison.invoke>[0], args: unknown) => comparison.invoke(tool, args, dispatch);
  const query = { tool: "search_knowledge", input: { query: "page access visible marker" } };
  const full = { tool: "read_section", input: { id: target, revision: 3 } };
  const stage = { changes: [method], coverage: { partId } };
  await invoke("open_library_section", {});
  assert.equal((await invoke("stage_library_section", stage)).error, "incomplete_coverage");
  await invoke("read_library_context", { reads: [query] });
  assert.equal((await invoke("read_library_context", { reads: [full] })).error, "unavailable");
  assert.equal((await invoke("stage_library_section", stage)).error, "incomplete_coverage");
  saved.hasMore = false;
  await invoke("read_library_context", { reads: [full] });
  const invalid = { ...method, evidenceRefs: [method.evidenceRefs[0], method.evidenceRefs[1],
    { chunkId: partId, quote: "Close both books." }] };
  assert.equal((await invoke("stage_library_section", { ...stage, changes: [invalid] })).error, quoteError.error);
  assert.deepEqual(writes, []);
  assert.equal((await invoke("stage_library_section", stage)).completionPending, true);
  assert.deepEqual(writes, [method, { processedPartIds: [partId], proposalIds: [proposalId] }]);
});

test("A Library discussion keeps competing viewpoints with separate evidence and receipts", async () => {
  const discussion = [
    { quote: "I would keep the room open in winter so more groups can use it, says Jo.",
      text: "Jo favors opening the room in winter so more groups can use it.",
      labels: ["Jo's view", "Winter access", "Group use"] },
    { quote: "I worry an open room will be hard to heat, says Noor. Who would cover the cost?",
      text: "Noor questions how an open room would be heated and who would pay.",
      labels: ["Noor's view", "Heating concern", "Cost question"] },
  ];
  const sectionFixture = {
    text: discussion.map(view => view.quote).join("\n"),
    queries: ["winter room access", "open room heating cost"],
    changes: discussion.map(({ quote, text, labels }, index) => ({
      requestKey: `viewpoint-${index}`, operation: "insert", targetTopicId: topic, text,
      reason: "The section records this participant's viewpoint.",
      levels: prepared(text, labels), evidenceRefs: [{ chunkId: partId, quote }],
    })),
  };
  const { result, deviceCalls } = await nativeFixture(patterns[1], { sectionFixture });
  assert.ok(result && "sourceCheckpoint" in result);
  assert.deepEqual(result.sourceCheckpoint, { processedPartIds: [partId], proposalIds: [uuid(90), uuid(91)] });
  assert.deepEqual(deviceCalls, ["read_thread", "list_outline", "search_knowledge", "search_knowledge", "propose_change", "propose_change"]);
});
