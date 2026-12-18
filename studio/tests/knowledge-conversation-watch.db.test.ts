import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb, StudioDbError } from "../../lib/studio/db";
import { PAIRING_CODE_ALPHABET, readDeviceCommand, type DeviceOperation } from "../../lib/studio/devices-policy";
import { createKnowledgeWatchHandler } from "../../lib/studio/knowledge-watches-collector";
import { createKnowledgeAgentHandler } from "../../lib/studio/companion/knowledge-agent";
import { createConversationRecovery } from "../../lib/studio/companion/knowledge-conversation-recovery";
import { createKnowledgeConversationsHandler } from "../../lib/studio/companion/knowledge-conversations";
import { createLocalTextAdapter } from "../../lib/studio/companion/providers";
import { executeKnowledgeAgentTool } from "../../lib/studio/knowledge-agent/device";
import { StudioJobError } from "../../lib/studio/worker/handlers";
import { createDeviceStudioQueue } from "../../lib/studio/companion/http-queue";
import { conversationResult } from "../../lib/studio/knowledge-conversations-policy";
import { runStudioJob } from "../../lib/studio/worker/runner";
import { createDbStudioQueue, type StudioJob } from "../../lib/studio/worker/queue";

test("scheduled conversations compare and resume at whole exchanges under the real broker allowance", async t => {
  const url = process.env.STUDIO_TEST_DATABASE_URL;
  assert.ok(url);
  const client = new PrismaClient({ datasourceUrl: url });
  const db = createStudioDb(client);
  const queue = createDbStudioQueue(db);
  const loc = `scheduled-conversation-${randomUUID()}`;
  const actor = "scheduled-conversation-owner";
  const app = "substo";
  const home = await realpath(await mkdtemp(join(tmpdir(), "knowledge-scheduled-watch-")));
  const repoPath = join(home, "Orchard");
  const credentials = { origin: "https://fixture.invalid", token: "studio_device_" + randomBytes(32).toString("base64url") };
  const tokenHash = createHash("sha256").update(credentials.token).digest("hex");
  const report = {
    version: "studio-companion-84", platform: "darwin", arch: "arm64",
    knowledgeRepositoryVersion: 1, knowledgeRepositoryReady: true, knowledgeConversationsVersion: 1,
    knowledgeConversationLearningVersion: 1, knowledgeAgentVersion: 1, knowledgeAgentConversationVersion: 1,
    knowledgeAgentBudgetVersion: 1, knowledgeProjectAccessVersion: 1, knowledgeConversationBackfillVersion: 1, knowledgeT3Version: 1,
    knowledgeAgentProviders: ["codex"], deviceAiRouteVersion: 1,
    knowledgeConversationCheckouts: [repoPath], handlers: ["studio.text_run", "studio.knowledge_agent", "studio.knowledge_repository"],
    capacity: { codex: true }, codex: { ready: true, authenticated: true, loginMethod: "chatgpt" },
  };
  const workerId = "fixture-mac";
  const hostId = "fixture-host";
  const command = <T>(operation: DeviceOperation, body: Record<string, unknown>) => db.call<T>("studio_priority_device_command", {
    p_token_hash: tokenHash, p_app: app, p_operation: operation,
    p_body: readDeviceCommand(operation, { workerId, ...body }),
  });
  const heartbeat = (fields: Record<string, unknown>) => command("heartbeat", {
    release: fields.version, startedAt: new Date().toISOString(), report: fields,
  });
  let legacyThreadPages = true;
  let readHead: unknown;
  let finalizationCalls = 0;
  let completionError: StudioDbError | undefined;
  let revisionCompletion: Record<string, unknown> | undefined;
  let lastDeviceFailure: Record<string, unknown> | undefined;
  let pressureDeviceReads = 0;
  let cumulativeDeviceCalls: string[] = [];
  let failOnDevice = (body: Record<string, unknown>) => command("fail", body);
  const completeCommand = async (operation: DeviceOperation, body: Record<string, unknown>) => {
    if (operation === "fail") {
      lastDeviceFailure = body;
      return failOnDevice(body);
    }
    if (operation === "complete" && tryV2Revision) revisionCompletion = body;
    try { return await command(operation, body); }
    catch (error) {
      if (operation === "complete" && error instanceof StudioDbError) completionError = error;
      throw error;
    }
  };
  const fetcher: typeof fetch = async (url, init) => {
    const operation = String(url).split("/").at(-1) as DeviceOperation;
    const body = JSON.parse(String(init?.body));
    if (operation === "knowledge_agent_tool" && body.tool === "complete_intake") finalizationCalls++;
    if (pressureTrace && operation === "knowledge_agent_tool" && body.tool !== "complete_intake" && body.tool !== "propose_change") pressureDeviceReads++;
    if (cumulativeTrace && operation === "knowledge_agent_tool") cumulativeDeviceCalls.push(body.tool);
    const data = operation === "knowledge_agent_tool"
      ? await executeKnowledgeAgentTool(db, tokenHash, app, null, readDeviceCommand(operation, body))
      : operation === "claim_scheduled"
        ? await db.call("studio_claim_scheduled_device", {
          p_token_hash: tokenHash, p_app: app, p_estio_authorized_by: null, p_observed: null,
          p_body: readDeviceCommand(operation, body),
        })
        : await completeCommand(operation, body);
    if (legacyThreadPages && operation === "knowledge_agent_tool" && body.tool === "read_thread"
      && data && typeof data === "object" && "parts" in data) {
      // a228ea1e sent the same read head on every page of the batch.
      if (!body.input?.cursor) readHead = (data as Record<string, unknown>).readHead;
      else Object.assign(data, { readHead });
    }
    return Response.json({ ok: true, data });
  };
  const macQueue = createDeviceStudioQueue(credentials, {
    fetcher, knowledgeRepositoryReady: () => true, knowledgeAgentReady: () => true,
  });
  const claim = () => macQueue.claim(workerId, 1, 90, "normal");
  const handler = createKnowledgeWatchHandler(db, { web: () => assert.fail("Unexpected web request") });
  const run = (job: StudioJob) => handler(job, { workerId: hostId, signal: new AbortController().signal });
  const waiting = (error: unknown) => error instanceof StudioJobError && error.code === "knowledge_watch_wait";
  const collectorOptions = { enabled: () => true, repositories: () => [repoPath], home };
  const ordinaryCollector = createKnowledgeConversationsHandler(collectorOptions);
  let collectOnMac = ordinaryCollector;
  const collect = async (job: StudioJob) => conversationResult.parse(await collectOnMac(job, { workerId, signal: new AbortController().signal }));
  const related = randomUUID();
  const denseFacts = ["west damper", "north valve", "south gauge", "east sensor"].map((item, index) =>
    `The ${item} inspection found calibration mark ${index + 71} in the orchard equipment log. `
    + "The recorded result applies to the ventilated growing bay after the spring equipment service, with the original instrument retained in place.");
  const denseChange = (fact: string, index: number, targetTopicId: string, partId: string) => {
    const split = fact.indexOf(". ") + 1;
    return {
      levels: {
        headline: "Orchard calibration inspection result",
        bullets: [
          `**Inspection finding:** ${fact.slice(0, split)}`,
          `**Equipment scope:** ${fact.slice(split + 1)}`,
          "**Service timing:** The equipment result applies after the spring equipment service.",
        ].map(text => ({ text, citations: [0] })),
        sentenceSpans: [{ start: 0, end: split, citations: [0] }, { start: split + 1, end: fact.length, citations: [0] }],
      },
      requestKey: `dense-fact-${index}`, operation: "insert", targetTopicId,
      text: fact, reason: "Record the dated results of the orchard equipment inspection and retain the specified conditions.",
      evidenceRefs: [{ chunkId: partId, quote: fact }],
    };
  };
  const firstQuote = "Orchard growing conditions, observation 1.";
  const revisionText = "The grower checks the soil before opening the vents.";
  const insertText = "The sensor has a blue calibration tag.";
  const askText = "The gate latch has a triangular handle.";
  const repeatedAcrossSpeakers = "Check tonight.";
  const revisionQuote = "Orchard growing conditions, observation 36.\n" + revisionText;
  const completedBatches: { readHead: unknown; parts: string[]; outlineBytes: number; remaining: number; fanout: boolean }[] = [];
  let mcpFailure: unknown;
  let denseTrace: "original" | "retry" | undefined;
  let pressureTrace: "legacy" | "grouped" | "over-limit" | undefined;
  let pressureReceipts: string[] = [];
  let pressureCalls: { name: string; error?: string; requestBytes: number; resultBytes: number }[] = [];
  let cumulativeTrace: "baseline" | "grouped" | "overage" | "remainder" | "observed" | "bounded" | "exact" | "excess" | undefined;
  let cumulativeUsage: { input: number; cached: number; output: number; requests: number } | undefined;
  let cumulativeReceipts: string[] = [];
  let recordedEvidence: unknown[] | undefined;
  let nativeTrace: "wide" | "reduced" | undefined;
  const nativeCalls: Array<Record<string, number>> = [];
  let denseExpected: { turns: string[]; readHead: unknown } | undefined;
  let denseReceipts: string[] = [];
  let tryV2Revision = false;
  let overLimit = false;
  let staleAtFinalization = false;
  let revisionTarget: { id: string; topicId: string; revision: number; text: string } | undefined;
  let revisionReceipt: string | undefined;
  let autoReceipt: string | undefined;
  const protectedReceipts: string[] = [];
  let askReceipt: string | undefined;
  let crossTurnQuote: string | undefined;
  let scoped: { kind: "thread" | "topic"; target: string; quote: string; supersedes?: string; receipt?: string } | undefined;
  let foreignTarget: string;
  let revokeDuringComparison = false;
  const adapter = createLocalTextAdapter("codex", async ({ args, input }) => {
    const reply = (stdout: string) => ({ stdout, stderr: "" });
    if (args.includes("--version")) return reply("codex-cli 0.177.3");
    if (args.includes("--help")) return reply("--ignore-user-config --ignore-rules --ephemeral --output-schema --json");
    if (args.includes("status")) return reply("Logged in using ChatGPT");
    const prompt = JSON.parse(input!);
    assert.equal(prompt.sourceKind, scoped?.kind ?? "watch");
    assert.equal(prompt.budget.unitTokens, 96_000);
    assert.equal(prompt.budget.paidMicros, 0);
    const recordedShape = cumulativeTrace === "observed" || cumulativeTrace === "bounded"
      || cumulativeTrace === "exact" || cumulativeTrace === "excess";
    const expandedShape = cumulativeTrace === "exact" || cumulativeTrace === "excess";
    const grouped = Boolean(cumulativeTrace);
    if (!grouped) assert.match(prompt.goal, /smaller limit/);
    const setting = (key: string) => JSON.parse(args.find(arg => arg.startsWith(key + "="))!.slice(key.length + 1));
    const skill = setting("developer_instructions");
    const enabledTools = setting("mcp_servers.knowledge.enabled_tools");
    assert.equal(enabledTools.includes("read_comparison"), !scoped && !grouped);
    assert.match(skill, /Read every part of the selected source/);
    const comparisonInstructions = args.find(arg => arg.startsWith("model_instructions_file="));
    assert.equal(Boolean(comparisonInstructions), grouped && cumulativeTrace !== "baseline");
    if (grouped) {
      assert.deepEqual(enabledTools, ["open_comparison", "read_comparison_context", "stage_comparison"]);
      assert.match(skill, /assistant-only blocks/);
      if (expandedShape || cumulativeTrace === "bounded") {
        assert.match(skill, /up to 7 tool requests/);
        assert.match(skill, /Reserve a call to stage coverage/);
      }
    } else if (scoped) {
      assert.match(skill, /Call read_thread first\. After its final page, read the outline/);
      assert.doesNotMatch(skill, /read_comparison/);
    } else {
      assert.match(skill, /After its final page, group related durable claims before retrieval/);
      assert.match(prompt.goal, /30 seconds left/);
    }
    assert.doesNotMatch(skill, /review mode\. Read the outline/);
    assert.doesNotMatch(skill, /^## (Learn from a stored paste|Read a source update|Set up a subject)$/m);
    const socket = createConnection(setting("mcp_servers.knowledge.args").at(-1));
    const lines = createInterface({ input: socket });
    const results = lines[Symbol.asyncIterator]();
    const events: object[] = [{ type: "thread.started", thread_id: randomUUID() }, { type: "turn.started" }];
    const successfulCalls: Record<string, number> = {};
    // Estimate a fresh input for every model request. The carried prefix counts
    // again, including cached input. The transport injects no terminal totals.
    const estimate = (text: string) => Math.ceil(Buffer.byteLength(text) / 4);
    let prefix = "";
    let nativeInput = 0;
    let nativeCached = 0;
    let nativeOutput = 0;
    let nativeRequests = 0;
    let nativeBase = 0;
    const modelRequest = (response: string) => {
      // Allow for native runtime instructions, role wrappers and request framing
      // beyond the app prompt and tool inventory. Count the prefix again each round.
      const current = nativeBase + 450 + estimate(prefix);
      if (nativeRequests++) nativeCached += Math.min(current, previousPrefix);
      previousPrefix = current;
      nativeInput += current;
      nativeOutput += estimate(response);
      prefix += JSON.stringify({ type: "function_call", response });
    };
    let previousPrefix = 0;
    const units = (value: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(value)) / 3);
    let framing = 0;
    let carried = 0;
    let framedInput = 0;
    let framedToolOutput = 0;
    const rpc = async (name: string, args: object = {}) => {
      const call = JSON.stringify({ name, arguments: args });
      if (cumulativeTrace) modelRequest(call);
      socket.write(JSON.stringify({ jsonrpc: "2.0", id: events.length, method: "tools/call", params: { name, arguments: args } }) + "\n");
      const { value } = await results.next();
      assert.ok(typeof value === "string", "The broker returned a JSON-RPC response");
      const envelope = JSON.parse(value);
      events.push({ type: "item.completed", item: { type: "mcp_tool_call", server: "knowledge", tool: name } });
      const content = envelope.result.content[0].text;
      if (cumulativeTrace) prefix += JSON.stringify({ type: "function_call_output", output: content });
      const result = JSON.parse(content);
      if (recordedShape) {
        const requestUnits = units({ name, arguments: args });
        framedToolOutput += requestUnits;
        carried += requestUnits + units(result);
        framedInput += framing + carried;
      }
      if (pressureTrace) pressureCalls.push({ name, error: result.error,
        requestBytes: Buffer.byteLength(JSON.stringify(args)), resultBytes: Buffer.byteLength(JSON.stringify(result)) });
      if (!result.error) successfulCalls[name] = (successfulCalls[name] ?? 0) + 1;
      return result;
    };
    try {
      if (cumulativeTrace) {
        socket.write(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "tools/list" }) + "\n");
        const inventory = JSON.parse((await results.next()).value!).result.tools;
        assert.deepEqual(inventory.map((tool: { name: string }) => tool.name).sort(), [...enabledTools].sort());
        // Public codex-cli 0.177.3 models.json: the Sol 6.2 default template
        // is 25,959 UTF-8 bytes. The replacement is read from the actual CLI input file.
        const baseInstructions = comparisonInstructions && await readFile(setting("model_instructions_file"), "utf8");
        if (baseInstructions) assert.match(baseInstructions, /use only the Knowledge tools/);
        nativeBase = baseInstructions ? estimate(baseInstructions) : Math.ceil(25_959 / 4);
        prefix = skill + input + JSON.stringify(inventory);
        framing = units(skill) + units(input) + units(inventory) + 6000;
        framedInput = framing;
        assert.ok(denseExpected);
        const done = () => {
          const message = "Comparison finished.";
          modelRequest(message);
          if (recordedShape) {
            t.diagnostic(`Recorded shape ${cumulativeTrace}: ${nativeRequests} model requests, ${nativeInput} earlier-estimator input, ${framedInput} conservatively framed input, ${framedToolOutput} estimated tool output.`);
            if (expandedShape) assert.ok(framedInput + framedToolOutput + 2500 <= 96_000, "The complete plan fits with a final reply reserve");
          }
          // Inject the published aggregate independently of the synthetic estimate.
          // Boundary receipts also test admission independently of the estimate.
          const usage = cumulativeTrace === "observed" ? { input: 182_762, cached: 161_542, output: 701 }
            : expandedShape ? { input: cumulativeTrace === "exact" ? 95_500 : 95_501, cached: 86_000, output: 500 }
            : cumulativeTrace === "bounded" ? { input: 60_000, cached: 30_000, output: 400 }
            : { input: nativeInput, cached: nativeCached, output: nativeOutput };
          cumulativeUsage = { ...usage, requests: nativeRequests };
          return reply([...events, { type: "item.completed", item: { type: "agent_message", text: message } },
            { type: "turn.completed", ...(cumulativeTrace !== "observed" && { model: "fixture-native-codex" }), usage: {
              input_tokens: usage.input, cached_input_tokens: usage.cached, output_tokens: usage.output,
            } }].map(event => JSON.stringify(event)).join("\n"));
        };
        const opened = await rpc("open_comparison");
        assert.equal(opened.error, undefined, opened.message);
        assert.equal(opened.sourceComplete, true);
        const { outline, pages } = opened;
        assert.equal(outline.error, undefined, outline.message);
        if (!expandedShape) assert.ok(outline.nextCursor);
        assert.deepEqual(pages[0].readHead, denseExpected.readHead);
        const parts = (pages as { parts: { partId: string; text: string }[] }[]).flatMap(page => page.parts);
        const delivered = parts.map(part => part.text).join("\n");
        const normalizedSource = (text: string) => text.replaceAll(/\[Codex[^\n]*\]\n/g, "").replaceAll(/\s/g, "");
        assert.equal(createHash("sha256").update(normalizedSource(delivered)).digest("hex"),
          createHash("sha256").update(normalizedSource(denseExpected.turns.join(""))).digest("hex"),
          "The complete turns reached the native session in source order");
        if (cumulativeTrace === "remainder") {
          for (const fact of denseFacts) assert.ok(!delivered.includes(fact));
          const staged = await rpc("stage_comparison", { changes: [], coverage: {
            processedPartIds: parts.map(part => part.partId), skipReason: "The remaining notes repeat the routine soil checks.",
          } });
          assert.equal(staged.completionPending, true, JSON.stringify(staged));
          return done();
        }
        assert.equal((delivered.match(/\[Codex[^\n]* · Assistant final\]/g) ?? []).length, 2);
        assert.doesNotMatch(delivered, /\[Codex[^\n]* · User\]/);

        type Read = { tool: string; input: object; includeFull?: boolean };
        type Lead = { id: string; revision: number };
        type Section = Lead & { text: string; topicId: string; level: string; evidenceRefs: string[]; previouslyShown?: boolean };
        const retrieval = async <T>(reads: Read[]) => {
          const result = await rpc("read_comparison_context", { reads });
          assert.equal(result.error, undefined, JSON.stringify(result));
          return result.results as T[];
        };
        const baseline = cumulativeTrace === "baseline";
        const overage = cumulativeTrace === "overage";
        const searches: Read[] = Array.from({ length: recordedShape ? 14 : 28 }, (_, index) => {
          const focused = index < (overage ? 20 : 10);
          if (recordedShape) return { tool: "search_knowledge",
            input: { query: `Orchard record ${index + 1}`, limit: 2 },
            ...(expandedShape && { includeFull: true }) };
          return {
            tool: "search_knowledge",
            input: { query: focused ? `Orchard record ${index + 1}`
              : ["unknown trellis regulator", "soil growing conditions", "orchard vents", "orchard wind shield"][index % 4],
              limit: focused ? 1 : 3 },
            ...(focused && !baseline ? { includeFull: true } : {}),
          };
        });
        const outlines: Read[] = [
          { tool: "list_outline", input: { depth: 1, cursor: outline.nextCursor } },
          ...(!recordedShape ? [{ tool: "list_outline", input: { rootId: outline.items[1].id, depth: 0 } }] : []),
          { tool: "list_outline", input: { rootId: outline.rootId, depth: 0 } },
        ];
        const targets = new Map<string, Section>();
        const leads = new Map<string, number>();
        const allFullReads: Section[] = [];
        const separateFullReads: Read[] = [];
        const waves = recordedShape ? (expandedShape ? [14] : Array<number>(7).fill(2))
          : baseline ? [5, 4, 5, 4, 5, 5] : overage ? [7, 7, 4, 2, 1, 1, 1, 1, 2, 2] : [5, 4, 8, 7, 4];
        const exactEvidence = (reads: Section[]) => {
          const seen = new Map<string, Section>();
          return reads.map(section => {
            const key = JSON.stringify([section.id, section.revision]);
            if (!section.previouslyShown) seen.set(key, section);
            const full = seen.get(key);
            assert.ok(full, "A repeated read refers to a revision delivered in full");
            assert.equal(full.level, "full");
            assert.ok(full.evidenceRefs.length);
            return { id: full.id, revision: full.revision, text: full.text, evidenceRefs: full.evidenceRefs };
          });
        };
        let offset = 0;
        for (const [index, count] of waves.entries()) {
          const reads = searches.slice(offset, offset + count);
          offset += count;
          if (expandedShape) reads.push(...outlines);
          else if (index < outlines.length) reads.push(outlines[index]);
          const response = await rpc("read_comparison_context", { reads });
          if (response.error && cumulativeTrace === "bounded") {
            assert.equal(response.error, "knowledge_context_limit");
            const refused = await rpc("stage_comparison", { changes: [], coverage: {
              processedPartIds: parts.map(part => part.partId), skipReason: "Fixture exercises the round budget.",
            } });
            assert.equal(refused.error, "knowledge_context_limit");
            return done();
          }
          assert.equal(response.error, undefined, JSON.stringify(response));
          const retrieved = response.results as { items?: Lead[]; sections?: Section[] }[];
          for (const [readIndex, result] of retrieved.entries()) {
            if (reads[readIndex].tool !== "search_knowledge") {
              assert.ok(result.items?.length);
              continue;
            }
            if (recordedShape) assert.equal((result.items ?? result.sections)?.length, 2);
            for (const hit of result.items ?? []) {
              leads.set(hit.id, hit.revision);
              if (recordedShape) separateFullReads.push({ tool: "read_section", input: { id: hit.id, revision: hit.revision } });
            }
            for (const section of result.sections ?? []) {
              if (recordedShape) allFullReads.push(section);
              if (!section.previouslyShown) targets.set(section.id, section);
            }
          }
        }
        assert.equal(offset, searches.length);
        if (recordedShape && !expandedShape) {
          assert.equal(separateFullReads.length, 28);
          for (let offset = 0; offset < separateFullReads.length; offset += 7) {
            const response = await rpc("read_comparison_context", { reads: separateFullReads.slice(offset, offset + 7) });
            if (response.error && cumulativeTrace === "bounded") {
              assert.equal(response.error, "knowledge_context_limit");
              return done();
            }
            assert.equal(response.error, undefined, JSON.stringify(response));
            allFullReads.push(...response.results);
          }
          assert.equal(cumulativeTrace, "observed", "The round guard must stop the unbounded read pattern");
          recordedEvidence = exactEvidence(allFullReads);
          assert.ok(framedInput + 2500 > 96_000);
          return done();
        }
        if (expandedShape) {
          assert.equal(allFullReads.length, 28);
          assert.deepEqual(exactEvidence(allFullReads), recordedEvidence);
        }
        const followups: Read[] = expandedShape ? [] : [...leads].filter(([id]) => !targets.has(id)).slice(0, baseline ? 10 : overage ? 0 : 1)
          .map(([id, revision]) => ({ tool: "read_section", input: { id, revision, level: "full" } }));
        for (let offset = 0; offset < followups.length; offset += 5) {
          const reads = followups.slice(offset, offset + 5);
          for (const [index, section] of (await retrieval<Section>(reads)).entries()) {
            assert.deepEqual({ id: section.id, revision: section.revision, level: section.level }, reads[index].input);
            targets.set(section.id, section);
          }
        }
        assert.ok(targets.size >= 10);
        for (const result of targets.values()) {
          assert.match(result.text, /^Orchard record /);
          assert.ok(result.evidenceRefs.length);
        }
        if (baseline) return done(); // Companion 92 stopped before proposals or coverage.
        const comparedTargets = [...targets.values()];
        const changes = denseFacts.map((fact, index) => {
          const target = comparedTargets[index];
          const part = parts.find(candidate => candidate.text.includes(fact));
          assert.ok(part);
          const change = denseChange(fact, index, target.topicId, part.partId);
          return { tool: "propose_change", input: index < 2 ? {
            ...change, operation: "revise", targetIds: [target.id], baseVersions: { [target.id]: target.revision },
          } : change };
        });
        const coverage = { processedPartIds: parts.map(part => part.partId),
          skipReason: "The rest of the leading assistant block repeats routine observations." };
        const staged = await rpc("stage_comparison", { changes, coverage });
        assert.equal(staged.completionPending, true, JSON.stringify(staged));
        cumulativeReceipts = staged.results.map((result: { proposalId: string }) => result.proposalId);
        assert.equal(new Set(cumulativeReceipts).size, denseFacts.length);
        return done();
      }
      if (!nativeTrace && !pressureTrace) {
        const earlyOutline = await rpc("list_outline");
        assert.equal(earlyOutline.error, "incomplete_coverage");
        assert.match(earlyOutline.message, /Call read_thread first/);
      }
      const first = await rpc("read_thread");
      assert.equal(first.error, undefined, first.message);
      const parts = [...first.parts];
      let threadPages = 1;
      let budgetLeft = first.runBudgetRemaining;
      for (let cursor = first.nextCursor; cursor;) {
        const page = await rpc("read_thread", { cursor });
        assert.equal(page.error, undefined, page.message);
        assert.equal(page.readHead, undefined);
        const { runBudgetRemaining, ...content } = page;
        assert.ok(budgetLeft.contextBytes - runBudgetRemaining.contextBytes >
          Buffer.byteLength(JSON.stringify(content)) + Buffer.byteLength(JSON.stringify({ cursor })));
        budgetLeft = runBudgetRemaining;
        parts.push(...page.parts);
        threadPages++;
        cursor = page.nextCursor;
      }
      assert.equal(new Set(parts.map(part => part.partId)).size, parts.length);
      if (scoped) {
        const earlier = first.earlierProposals ?? [];
        assert.deepEqual(earlier.map((item: { id: string }) => item.id), scoped.supersedes ? [scoped.supersedes] : []);
        const found = await rpc("search_knowledge", { query: "Orchard" });
        assert.equal(found.error, undefined, found.message);
        const target = await rpc("read_section", { id: scoped.target });
        assert.equal(target.error, undefined, target.message);
        const anchor = parts.find(part => part.text.includes(scoped!.quote));
        assert.ok(anchor);
        const proposal = await rpc("propose_change", {
          requestKey: "scoped-revision", operation: "revise", targetTopicId: target.topicId,
          targetIds: [target.id], baseVersions: { [target.id]: target.revision },
          text: scoped.quote, reason: "Record the observation in this scope.",
          evidenceRefs: [{ chunkId: anchor.partId, quote: scoped.quote }],
        });
        assert.equal(proposal.error, undefined, proposal.message);
        scoped.receipt = proposal.proposalId;
        const decision = await rpc("complete_intake", {
          processedPartIds: parts.map(part => part.partId), proposalIds: [proposal.proposalId],
          ...(scoped.supersedes ? { supersededProposalIds: [scoped.supersedes] } : {}),
          skipReason: "No further durable observations.",
        });
        assert.equal(decision.completionPending, true, decision.message);
        return reply([...events, { type: "item.completed", item: { type: "agent_message", text: "Staged the scoped change." } },
          { type: "turn.completed" }].map(event => JSON.stringify(event)).join("\n"));
      }
      if (pressureTrace) {
        assert.ok(denseExpected);
        assert.deepEqual(first.readHead, denseExpected.readHead);
        const normalize = (text: string) => text.replaceAll(/\[Codex[^\n]*\]\n/g, "").replaceAll(/\s/g, "");
        assert.equal(normalize(parts.map(part => part.text).join("")), normalize(denseExpected.turns.join("")));
        pressureReceipts = [];
        if (pressureTrace === "legacy") {
          const queries = ["orchard", "vents", "soil", "wind", "south", "bed", "orchard vents",
            "orchard soil", "soil moisture", "wind shield", "growing conditions", "south bed", "soil stable",
            "orchard wind", "vents bed", "wind conditions", "shield protects", "vents stable", "moisture stable",
            "growing season", "orchard record", "orchard shield", "soil bed"];
          let outlineCursor: string | undefined;
          const topics: string[] = [];
          let query = 0;
          let section = 0;
          let proposal = 0;
          const order = "LSSSSSSLRRRSRSSPPPPSSSSSSSSRLRRRRSSSS";
          for (const step of order) {
            if (step === "P") {
              const index = proposal++;
              const fact = denseFacts[index];
              const part = parts.find(candidate => candidate.text.includes(fact));
              assert.ok(part);
              const staged = await rpc("propose_change", denseChange(fact, index, topics[index], part.partId));
              assert.equal(staged.error, undefined, staged.message);
              pressureReceipts.push(staged.proposalId);
              continue;
            }
            const result = step === "S" ? await rpc("search_knowledge", { query: queries[query++], limit: 4 })
              : step === "L" ? await rpc("list_outline", { depth: 1, cursor: outlineCursor })
              : await rpc("read_section", { id: topics[section++] });
            if (result.error === "knowledge_context_limit") {
              t.diagnostic(`Legacy pressure stopped at ${step} after ${pressureCalls.length} calls: ${result.message}`);
              break;
            }
            assert.equal(result.error, undefined, result.message);
            if (step === "L") {
              topics.push(...result.items.filter((item: { id: string }) => item.id !== prompt.subjectId)
                .map((item: { id: string }) => item.id));
              outlineCursor = result.nextCursor;
            }
          }
        } else {
          const outline = await rpc("list_outline", { depth: 1 });
          assert.equal(outline.error, undefined, outline.message);
          const found = await rpc("read_comparison", {
            reads: [1, 13, 25, 37].map(number => ({ tool: "search_knowledge", input: { query: `Orchard record ${number}`, limit: 2 } })),
          });
          assert.equal(found.error, undefined, found.message);
          assert.equal(found.results.length, denseFacts.length);
          const leads = new Map<string, { revision: number }>();
          for (const page of found.results) {
            assert.equal(page.items.length, 2);
            for (const lead of page.items) leads.set(lead.id, lead);
          }
          assert.ok(leads.size >= denseFacts.length);
          const reads = [...leads].map(([id, hit]) => ({ tool: "read_section", input: { id, revision: hit.revision } }));
          for (let offset = 0; offset < reads.length; offset += 4) {
            const batch = reads.slice(offset, offset + 4);
            const passages = await rpc("read_comparison", { reads: batch });
            assert.equal(passages.error, undefined, passages.message);
            assert.deepEqual(passages.results.map((result: { id: string }) => result.id), batch.map(read => read.input.id));
            for (const result of passages.results) {
              assert.match(result.text, /^Orchard record /);
              assert.ok(result.evidenceRefs.length);
            }
          }
          for (const [index, fact] of denseFacts.entries()) {
            const part = parts.find(candidate => candidate.text.includes(fact));
            assert.ok(part);
            const topic = outline.items.filter((item: { id: string }) => item.id !== prompt.subjectId)[index];
            const proposal = await rpc("propose_change", denseChange(fact, index, topic.id, part.partId));
            assert.equal(proposal.error, undefined, proposal.message);
            pressureReceipts.push(proposal.proposalId);
          }
          const decision = await rpc("complete_intake", {
            processedPartIds: parts.map(part => part.partId), proposalIds: pressureReceipts,
            skipReason: "The rest of the batch repeats routine inspection notes.",
          });
          assert.equal(decision.completionPending, true, decision.message);
          t.diagnostic(`Grouped pressure staged coverage with ${decision.runBudgetRemaining.contextBytes} context bytes remaining.`);
        }
        const inputTokens = pressureTrace === "over-limit" ? 95_501 : 95_500;
        return reply([...events, { type: "item.completed", item: { type: "agent_message", text: "Comparison finished." } },
          { type: "turn.completed", model: "fixture-native-codex", usage: { input_tokens: inputTokens, cached_input_tokens: 86_000, output_tokens: 500 } }]
          .map(event => JSON.stringify(event)).join("\n"));
      }
      if (denseTrace || nativeTrace) {
        assert.ok(denseExpected);
        assert.deepEqual(first.readHead, denseExpected.readHead);
        const normalize = (text: string) => text.replaceAll(/\[Codex[^\n]*\]\n/g, "").replaceAll(/\s/g, "");
        const delivered = parts.map(part => part.text).join("");
        assert.equal(createHash("sha256").update(normalize(delivered)).digest("hex"),
          createHash("sha256").update(normalize(denseExpected.turns.join(""))).digest("hex"),
          "Every turn in the leased unit must reach the native session");
        denseReceipts = [];
        const done = () => {
          // A fresh Codex exec reports one cumulative total after all tool calls.
          // Inject boundary values to test accounting, independent of broker bytes.
          const input = nativeTrace === "wide" ? 95_501 : nativeTrace === "reduced" ? 95_500 : 18_000;
          if (nativeTrace) nativeCalls.push(successfulCalls);
          return reply([...events, { type: "item.completed", item: { type: "agent_message", text: "Inspection comparison finished." } },
            { type: "turn.completed", model: "fixture-native-codex", usage: { input_tokens: input, cached_input_tokens: nativeTrace ? 86_000 : 0,
              output_tokens: 500, cache_write_input_tokens: 0, reasoning_output_tokens: 300 } }].map(event => JSON.stringify(event)).join("\n"));
        };
        const queries = ["orchard", "vents", "soil", "wind", "south", "bed", "orchard vents",
          "orchard soil", "soil moisture", "wind shield", "growing conditions", "south bed", "soil stable",
          "orchard wind", "vents bed", "wind conditions", "shield protects", "vents stable", "moisture stable",
          "growing season", "orchard record", "orchard shield", "soil bed"];
        let query = 0;
        let section = 0;
        let outlineCursor: string | undefined;
        const topics: string[] = [];
        const hits = new Set<string>();
        const order = nativeTrace === "wide" ? "SO SSSSS O SSSSS O RRR S R SSSS O S R"
          : nativeTrace === "reduced" ? "OSRS" : "SO SSSSSS OO SSSSSSSSS RRR S R SS O S R SSS O R";
        for (const step of order.replaceAll(" ", "")) {
          const result = step === "S" ? await rpc("search_knowledge", { query: queries[query++], limit: 4 })
            : step === "O" ? await rpc("list_outline", { depth: 1, cursor: outlineCursor })
            : await rpc("read_section", { id: topics[section++] });
          if (result.error === "knowledge_context_limit") {
            t.diagnostic(`Dense trace stopped at ${step} ${query}/${section}: ${result.message}`);
            return done();
          }
          assert.equal(result.error, undefined, `Dense trace ${step} ${query}/${section}: ${result.message}`);
          if (step === "S") for (const hit of result.items) hits.add(hit.id);
          budgetLeft = result.runBudgetRemaining;
          if (step === "O") {
            topics.push(...result.items.filter((item: { id: string }) => item.id !== prompt.subjectId)
              .map((item: { id: string }) => item.id));
            outlineCursor = result.nextCursor;
          }
        }
        if (!nativeTrace) {
          assert.equal(query, 23);
          assert.equal(section, 6);
          assert.ok(hits.size >= 8, `Expected distinct search evidence, saw ${hits.size} hits`);
        }
        if (denseTrace === "original") assert.equal(threadPages, 3);
        if (denseTrace === "retry") {
          for (const number of [11, 23, 35, 47]) {
            const extra = await rpc("search_knowledge", { query: `Orchard record ${number}` });
            assert.equal(extra.error, undefined, extra.message);
            for (const hit of extra.items) hits.add(hit.id);
          }
          assert.ok(hits.size >= 12, `Expected varied evidence in the denser retry, saw ${hits.size} hits`);
        }
        t.diagnostic(`Dense trace ${threadPages} thread pages and ${parts.length} parts left ${budgetLeft.readBytes} read bytes and ${budgetLeft.contextBytes} total bytes before its extra reads and writes.`);
        for (const [index, fact] of denseFacts.entries()) {
          const part = parts.find(candidate => candidate.text.includes(fact));
          if (!part) continue;
          const change = denseChange(fact, index, topics[index], part.partId);
          if (!nativeTrace) {
            const invalid = await rpc("propose_change", {
              ...change, evidenceRefs: [{ chunkId: part.partId, quote: fact.replace("inspection", "survey") }],
            });
            if (invalid.error === "knowledge_context_limit") {
              t.diagnostic(`Proposal ${index + 1} was refused: ${invalid.message}`);
              return done();
            }
            assert.equal(invalid.error, "invalid_evidence", invalid.message);
          }
          const proposal = await rpc("propose_change", change);
          if (proposal.error === "knowledge_context_limit") {
            t.diagnostic(`Proposal ${index + 1} was refused: ${proposal.message}`);
            return done();
          }
          assert.equal(proposal.error, undefined, proposal.message);
          assert.equal(typeof proposal.proposalId, "string");
          if (!nativeTrace || nativeTrace === "wide" && index < 2) {
            const replay = await rpc("propose_change", change);
            if (replay.error === "knowledge_context_limit") {
              t.diagnostic(`Proposal ${index + 1} replay was refused: ${replay.message}`);
              return done();
            }
            assert.equal(replay.proposalId, proposal.proposalId, replay.message);
          }
          denseReceipts.push(proposal.proposalId);
        }
        const decision = await rpc("complete_intake", {
          processedPartIds: parts.map(part => part.partId), proposalIds: denseReceipts,
          skipReason: "The rest of the batch repeats routine inspection notes.",
        });
        assert.equal(decision.completionPending, true, decision.message);
        t.diagnostic(`Dense trace left ${decision.runBudgetRemaining.contextBytes} bytes after its receipt.`);
        return done();
      }
      // The giant exchange consumes more of its allowance. Follow the same
      // read-budget guidance a model receives and keep that comparison focused.
      const fanout = budgetLeft.readBytes >= 22_000 && !tryV2Revision;
      t.diagnostic(`Source read complete. ${parts.length} parts, ${budgetLeft.readBytes} read bytes, ${fanout ? "dense" : "focused"} comparison.`);
      const outline = await rpc("list_outline", { depth: 1 });
      assert.equal(outline.error, undefined, outline.message);
      const outlineItems = [...outline.items];
      let outlineCursor = outline.nextCursor;
      let outlinePages = 1;
      let outlineBytes = Buffer.byteLength(JSON.stringify(outline));
      while (fanout && outlineCursor) {
        const page = await rpc("list_outline", { depth: 1, cursor: outlineCursor });
        assert.equal(page.error, undefined, page.message);
        outlineItems.push(...page.items);
        outlineCursor = page.nextCursor;
        outlineBytes += Buffer.byteLength(JSON.stringify(page));
        assert.ok(++outlinePages <= 5, "The fixture has five outline pages");
      }
      if (fanout) {
        assert.equal(new Set(outlineItems.map(item => item.id)).size, 50);
        const repeatedOutline = await rpc("list_outline", { depth: 1 });
        assert.ok(repeatedOutline.items.every((item: { previouslyShown?: boolean }) => item.previouslyShown));
      }

      const seen = new Set<string>();
      let reused = 0;
      let statementId: string | undefined;
      const terms = fanout ? ["orchard", "vents", "soil", "wind", "south", "bed", "orchard vents", "orchard soil", "soil moisture", "wind shield", "growing conditions"] : ["orchard"];
      for (const [index, term] of terms.entries()) {
        const limit = fanout && index % 2 === 0 ? 15 : 4;
        const hits = await rpc("search_knowledge", { query: term, limit });
        assert.equal(hits.error, undefined, `${term}: ${hits.message}`);
        assert.equal(hits.items.length, Math.min(4, limit));
        for (const hit of hits.items) {
          if (hit.previouslyShown) { assert.ok(seen.has(hit.id)); reused++; }
          seen.add(hit.id);
          statementId ??= hit.id;
        }
        if (fanout && index === 0) {
          const next = await rpc("search_knowledge", { query: term, limit, cursor: hits.nextCursor });
          assert.equal(next.error, undefined, next.message);
          assert.equal(next.items.length, 4);
          for (const hit of next.items) {
            assert.ok(!seen.has(hit.id));
            seen.add(hit.id);
          }
        }
      }
      if (fanout) {
        assert.ok(reused > 0 && seen.size > 8, `Expected distinct and overlapping hits, saw ${seen.size} distinct and ${reused} repeated`);
      }
      const statement = await rpc("read_section", { id: statementId });
      assert.equal(statement.error, undefined, statement.message);
      assert.match(statement.text, /^Orchard record /);
      assert.ok(statement.evidenceRefs.length > 0);
      assert.equal(statement.qualifiers.authority, "internal");
      assert.equal((await rpc("read_section", { id: statementId })).previouslyShown, true);
      if (revokeDuringComparison) {
        await client.$executeRaw`
          DELETE FROM public."UserLocationRole" WHERE "locationId"=${loc}
            AND "userId"=(SELECT id FROM public."User" WHERE "clerkId"=${actor} AND "authRealm"='substo')`;
        assert.equal((await rpc("propose_change", {
          requestKey: "revoked-confirm", operation: "corroborate", targetTopicId: statement.topicId,
          targetIds: [statementId], baseVersions: { [statementId!]: statement.revision }, reason: "Confirm the soil check.",
          evidenceRefs: [{ chunkId: parts[0].partId, quote: revisionText }],
        })).error, "denied_scope");
        return reply([...events, { type: "item.completed", item: { type: "agent_message", text: "Access was revoked." } },
          { type: "turn.completed" }].map(event => JSON.stringify(event)).join("\n"));
      }
      const section = await rpc("read_section", { id: related });
      if (section.error === "knowledge_context_limit") {
        assert.match(section.message, /The complete read_section needs/);
        const refused = await rpc("complete_intake", { processedPartIds: parts.map(part => part.partId),
          proposalIds: [], skipReason: "No new facts." });
        assert.equal(refused.error, "knowledge_context_limit");
      } else {
        assert.equal(section.id, related);
        assert.match(section.text, /south bed/);
        const proposalIds = [];
        const anchor = parts.find(part => part.text.includes(tryV2Revision ? revisionQuote : firstQuote));
        if (anchor && tryV2Revision) {
          assert.ok(statementId);
          revisionTarget = { id: statementId, topicId: statement.topicId, revision: statement.revision, text: statement.text };
          const quote = revisionQuote;
          assert.ok(anchor.text.includes(quote));
          const edit = {
            requestKey: "orchard-soil-inspection", operation: "revise", targetTopicId: statement.topicId,
            targetIds: [statementId], baseVersions: { [statementId]: statement.revision },
            text: revisionText, reason: "The grower checks the soil before opening the vents.",
            evidenceRefs: [{ chunkId: anchor.partId, quote }, { evidenceId: statement.evidenceRefs[0].evidenceId }],
            levels: { headline: "Soil check before ventilation", bullets: [
              { text: "**Soil inspection:** The grower checks the soil.", citations: [0] },
              { text: "**Vent operation:** The grower opens the vents after the check.", citations: [0] },
              { text: "**Check order:** The soil check comes first.", citations: [0] },
            ], sentenceSpans: [{ start: 0, end: revisionText.length, citations: [0] }] },
          };
          const confirm = { requestKey: "orchard-confirm", operation: "corroborate", targetTopicId: edit.targetTopicId,
            targetIds: edit.targetIds, baseVersions: edit.baseVersions, evidenceRefs: [edit.evidenceRefs[0]], reason: "Confirm the soil check." };
          const stale = await rpc("propose_change", { ...confirm, baseVersions: { [statementId]: statement.revision + 1 } });
          assert.equal(stale.error, "stale_revision");
          const foreign = await rpc("propose_change", {
            ...confirm, targetIds: [foreignTarget], baseVersions: { [foreignTarget]: 1 },
          });
          assert.equal(foreign.error, "stale_revision");
          assert.equal(foreign.proposalId, undefined);
          assert.equal((await rpc("read_section", { id: foreignTarget })).error, "denied_scope");
          const misquoted = await rpc("propose_change", { ...confirm, evidenceRefs: [{ chunkId: anchor.partId, quote: quote + " Wrong." }] });
          assert.equal(misquoted.error, "invalid_evidence");
          const crossPart = parts.find(part => part.text.split(repeatedAcrossSpeakers).length === 3);
          assert.ok(crossPart, "The same exact quote occurs under different speakers within one part");
          const ambiguous = await rpc("propose_change", {
            ...confirm, evidenceRefs: [{ chunkId: crossPart.partId, quote: repeatedAcrossSpeakers }],
          });
          assert.equal(ambiguous.error, "invalid_evidence");
          assert.match(ambiguous.message, /longer exact passage/);
          crossTurnQuote = crossPart.text.slice(crossPart.text.indexOf(repeatedAcrossSpeakers),
            crossPart.text.lastIndexOf(repeatedAcrossSpeakers) + repeatedAcrossSpeakers.length);
          assert.match(crossTurnQuote ?? "", /Assistant final/);
          const proposal = await rpc("propose_change", edit);
          assert.equal(proposal.error, undefined, proposal.message);
          assert.equal(typeof proposal.proposalId, "string");
          revisionReceipt = proposal.proposalId;
          proposalIds.push(revisionReceipt);
          const topic = outline.items.find((item: { id: string }) => item.id === prompt.subjectId);
          const unsupportedMove = await rpc("propose_change", {
            ...confirm, requestKey: "orchard-move", operation: "move", targetTopicId: topic.id,
            baseVersions: { ...confirm.baseVersions, [topic.id]: topic.version },
          });
          assert.equal(unsupportedMove.error, "invalid_input");
          assert.equal(unsupportedMove.proposalId, undefined);
          const structure = await rpc("propose_change", {
            requestKey: "00-season-checks", operation: "create_topic", targetTopicId: topic.id,
            baseVersions: { [topic.id]: topic.version }, structure: { name: "Season checks" },
            reason: "Group the soil inspection notes.", evidenceRefs: [{ chunkId: anchor.partId, quote }],
          });
          assert.equal(structure.error, undefined, structure.message);
          proposalIds.push(structure.proposalId);
          const added = await rpc("propose_change", {
            requestKey: "01-wind-shield", operation: "insert", targetTopicId: statement.topicId,
            reason: "Record the calibration tag color.", text: insertText,
            evidenceRefs: [{ chunkId: anchor.partId, quote: insertText }, { chunkId: crossPart.partId, quote: crossTurnQuote }],
          });
          assert.equal(added.error, undefined, added.message);
          autoReceipt = added.proposalId;
          proposalIds.push(added.proposalId);
          if (!staleAtFinalization) {
            const second = await rpc("read_section", { id: [...seen][1] });
            assert.equal(second.error, undefined, second.message);
            await client.$executeRaw`UPDATE studio.studio_knowledge_statements
              SET payload=payload||'{"kind":"current_behavior"}'::jsonb
              WHERE location_id=${loc} AND id=${second.id}::uuid`;
            const pair = { ...confirm, targetIds: [statementId, second.id],
              baseVersions: { [statementId]: statement.revision, [second.id]: second.revision } };
            const { operation: _operation, ...link } = pair;
            const others = [
              await rpc("propose_change", { ...confirm, evidenceRefs: edit.evidenceRefs }),
              await rpc("propose_change", { ...pair, requestKey: "orchard-merge", operation: "merge", text: revisionText }),
              await rpc("propose_change", { ...confirm, requestKey: "orchard-conflict", operation: "flag_conflict", text: revisionText }),
              await rpc("link", { ...link, requestKey: "orchard-link", relation: "related_to" }),
            ];
            protectedReceipts.push(others[1].proposalId);
            const protectedFacts = [{ kind: "owner_decision" }, { visibility: "restricted" }];
            for (const [index, classification] of protectedFacts.entries()) {
              const fact = await rpc("read_section", { id: [...seen][index + 2] });
              assert.equal(fact.error, undefined, fact.message);
              await client.$executeRaw`UPDATE studio.studio_knowledge_statements
                SET payload=payload||${JSON.stringify(classification)}::jsonb
                WHERE location_id=${loc} AND id=${fact.id}::uuid`;
              const change = await rpc("propose_change", {
                ...edit, requestKey: `protected-fact-${index}`, targetTopicId: fact.topicId,
                targetIds: [fact.id], baseVersions: { [fact.id]: fact.revision }, evidenceRefs: [edit.evidenceRefs[0]],
              });
              assert.equal(change.error, undefined, change.message);
              protectedReceipts.push(change.proposalId);
              others.push(change);
            }
            for (const other of others) {
              assert.equal(other.error, undefined, other.message);
              assert.equal(typeof other.proposalId, "string");
              proposalIds.push(other.proposalId);
            }
          }
          const invalidReceipt = await rpc("complete_intake", { processedPartIds: [anchor.partId], proposalIds });
          assert.equal(invalidReceipt.error, "incomplete_coverage");
        } else if (anchor) {
          const root = outline.items.find((item: { id: string }) => item.id === prompt.subjectId);
          const proposal = await rpc("propose_change", {
            requestKey: "orchard-observation-topic", operation: "create_topic", targetTopicId: root.id,
            baseVersions: { [root.id]: root.version }, structure: { name: "Season observations" },
            reason: "Group the recorded growing conditions.", evidenceRefs: [{ chunkId: anchor.partId, quote: firstQuote }],
          });
          assert.equal(proposal.error, undefined, proposal.message);
          proposalIds.push(proposal.proposalId);
          const ask = await rpc("propose_change", {
            requestKey: "orchard-observation", operation: "insert", targetTopicId: root.id,
            reason: "Record the gate latch shape.", text: askText,
            evidenceRefs: [{ chunkId: anchor.partId, quote: askText }],
          });
          assert.equal(ask.error, undefined, ask.message);
          askReceipt = ask.proposalId;
          proposalIds.push(ask.proposalId);
        }
        const decision = await rpc("complete_intake", { processedPartIds: parts.map(part => part.partId),
          proposalIds, skipReason: "The remaining observations repeat the same growing conditions." });
        assert.equal(decision.completionPending, true, decision.message ?? "The metered agent must stage completion");
        assert.ok(decision.runBudgetRemaining.contextBytes > 0, "The receipt fits the metered context");
        if (staleAtFinalization) {
          const target = revisionTarget!;
          // A concurrent edit wins after coverage is staged but before the device commits.
          await client.$transaction(async tx => {
            await tx.$executeRaw`
              INSERT INTO studio.studio_knowledge_statement_revisions
                (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
              SELECT location_id,statement_id,revision_no+1,full_text,levels,level_state,'Concurrent fixture edit','approved'
              FROM studio.studio_knowledge_statement_revisions
              WHERE (location_id,statement_id,revision_no)=(${loc},${target.id}::uuid,${target.revision})`;
            await tx.$executeRaw`SELECT studio.studio_knowledge_carry_evidence(
              ${loc},${target.id}::uuid,${target.revision},${target.id}::uuid,${target.revision + 1})`;
            await tx.$executeRaw`UPDATE studio.studio_knowledge_statements SET head_revision=${target.revision + 1}
              WHERE (location_id,id)=(${loc},${target.id}::uuid)`;
          });
        }
        if (!overLimit && !staleAtFinalization) completedBatches.push({ readHead: first.readHead, parts: parts.map(part => part.text),
          outlineBytes, remaining: decision.runBudgetRemaining.contextBytes, fanout });
      }
    } catch (error) {
      mcpFailure = error;
      throw error;
    } finally { lines.close(); socket.destroy(); }
    events.push({ type: "item.completed", item: { type: "agent_message", text: "Comparison finished." } },
      { type: "turn.completed", usage: { input_tokens: overLimit ? 96_000 : 18_000, output_tokens: 500 } });
    return reply(events.map(event => JSON.stringify(event)).join("\n"));
  }, () => true);
  try {
    const [vector] = await client.$queryRaw<{ extversion: string }[]>`SELECT extversion FROM pg_extension WHERE extname='vector'`;
    assert.ok(vector, "The disposable database has pgvector");
    t.diagnostic(`pgvector ${vector.extversion}`);
    await mkdir(repoPath);
    execFileSync("/usr/bin/git", ["-C", repoPath, "init", "-q"]);
    const file = join(home, ".codex/archived_sessions", "rollout-2026-12-15T07-00-00-00000000-0000-4000-8000-000000000001.jsonl");
    await mkdir(dirname(file), { recursive: true });
    const sizes = [1040, 5351, ...Array(30).fill(1390), 1464, 1500, 43_500];
    const userTurns = new Set([0, 3, 6, 9, 12, 15, 18, 21, 24, 29, 33]);
    const isUser = (index: number) => userTurns.has(index);
    const turnText = (index: number, size: number) => {
      const heading = `Orchard growing conditions, observation ${index + 1}.\n`
        + (index === 0 ? askText + "\n" : "")
        + (index === 35 ? revisionText + "\n" + insertText + "\n" : "")
        + (index === 36 ? repeatedAcrossSpeakers + "\n" : "")
        + (index === 37 ? "Sample.\n\n".repeat(55) : "");
      const line = '{"section":"orchard","sample":"south bed","note":"wind shield and soil moisture"}\n'
        + "The grower checks the soil before opening the vents. The wind shield stays beside the south bed through the growing season.\n";
      const ending = index === 35 ? "\n" + repeatedAcrossSpeakers : ".";
      return heading + line.repeat(Math.ceil(size / line.length)).slice(0, size - heading.length - ending.length) + ending;
    };
    const texts = sizes.map((size, index) => turnText(index, size));
    assert.equal(texts.slice(0, 33).reduce((sum, text) => sum + Buffer.byteLength(text), 0), 49_555);
    assert.equal(texts.slice(0, 33).filter((_, index) => isUser(index)).length, 10);
    const row = (text: string, index: number) => ({
      type: "response_item", timestamp: new Date(Date.UTC(2026, 11, 15, 7, index)).toISOString(),
      payload: { type: "message", role: isUser(index) ? "user" : "assistant",
        phase: isUser(index) ? undefined : "final_answer", content: [{ type: isUser(index) ? "input_text" : "output_text", text }] },
    });
    const encode = (rows: object[]) => rows.map(value => JSON.stringify(value)).join("\n") + "\n";
    const source = (turnCount = texts.length) => encode([
      { type: "session_meta", payload: { cwd: repoPath } }, ...texts.slice(0, turnCount).map(row),
    ]);
    await writeFile(file, source());

    await client.$executeRaw`SELECT studio.studio_create_substo_location(${loc},'Orchard fixture',${actor})`;
    const pairCode = Array.from({ length: 8 }, () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)]).join("");
    const [{ device }] = await client.$queryRaw<{ device: string }[]>`
      SELECT public.test_knowledge_agent_pair(${loc},${actor},${pairCode},${tokenHash}) AS device`;
    const { topicId: subject } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_name: "Orchard fixture",
      p_template: "product", p_lenses: ["feature"],
    });
    await client.$executeRaw`
      INSERT INTO studio.studio_knowledge_topics(location_id,id,subject_id,parent_id,depth,payload)
      SELECT ${loc},CASE WHEN n=1 THEN ${related}::uuid ELSE gen_random_uuid() END,${subject}::uuid,${subject}::uuid,1,
        jsonb_build_object('name','Orchard growing conditions and south bed ventilation observations '||n)
      FROM generate_series(1,49) n`;
    await client.$executeRaw`
      INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,model)
      SELECT ${loc},id,'The wind shield protects south beds during growing season and keeps orchard vents clear.', '',
        'The grower checks the south bed before opening the orchard vents. The first check is a visual inspection of the soil.', ':owner-pinned'
      FROM studio.studio_knowledge_topics WHERE location_id=${loc} AND parent_id=${subject}::uuid`;
    await client.$executeRaw`
      WITH inserted AS (
        INSERT INTO studio.studio_knowledge_statements(location_id,subject_id,topic_id,status,authority,head_revision)
        SELECT ${loc},${subject}::uuid,id,'approved','internal',1
        FROM studio.studio_knowledge_topics WHERE location_id=${loc} AND parent_id=${subject}::uuid
        RETURNING id
      ), statement_text AS MATERIALIZED (
        SELECT id, gen_random_uuid() AS evidence_id,
          'Orchard record '|| row_number() OVER (ORDER BY id) ||': '||
          repeat(CASE WHEN row_number() OVER (ORDER BY id) % 2 = 0
            THEN 'The orchard vents keep soil moisture stable in the south bed. '
            ELSE 'The orchard wind shield protects the south bed through the growing conditions. ' END, 12) AS full_text
        FROM inserted
      ), quotes AS MATERIALIZED (
        SELECT *,split_part(full_text,'. ',1)||'.' AS quote FROM statement_text
      ), excerpts AS MATERIALIZED (
        SELECT *,studio.studio_knowledge_save_excerpt(${loc},${subject}::uuid,
          studio.studio_knowledge_ensure_source(${loc},${subject}::uuid,'coding_threads','Earlier conversation'),
          quote,'{}',jsonb_build_object('_title','Earlier conversation')) AS excerpt_id
        FROM quotes
      ), revisions AS (
        INSERT INTO studio.studio_knowledge_statement_revisions(
          location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
        SELECT ${loc},id,1,full_text,
          studio.studio_validate_revision_reading_levels(full_text,studio.studio_knowledge_edit_levels(full_text),
            ARRAY[evidence_id],true,ARRAY[evidence_id]),'current','Synthetic comparison fixture','approved'
        FROM statement_text
        RETURNING statement_id
      ), evidence AS (
        INSERT INTO studio.studio_knowledge_statement_evidence(
          location_id,statement_id,revision_no,evidence_id,payload,authority,excerpt_id,source_id)
        SELECT ${loc},r.statement_id,1,s.evidence_id,jsonb_build_object('quote',s.quote),'internal',s.excerpt_id,s.excerpt_id
        FROM revisions r JOIN excerpts s ON s.id=r.statement_id
        RETURNING statement_id,evidence_id,excerpt_id,payload
      )
      INSERT INTO studio.studio_knowledge_quote_anchors(
        location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote)
      SELECT ${loc},statement_id,1,evidence_id,'verified','excerpt',excerpt_id::text,excerpt_id,
        encode(sha256(convert_to(payload->>'quote','UTF8')),'hex'),0,octet_length(payload->>'quote'),payload->>'quote'
      FROM evidence`;
    const { topicId: otherSubject } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_name: "Separate fixture",
      p_template: "product", p_lenses: ["feature"],
    });
    foreignTarget = randomUUID();
    await client.$executeRaw`
      WITH inserted AS (
        INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision)
        VALUES (${loc},${foreignTarget}::uuid,${otherSubject}::uuid,${otherSubject}::uuid,'approved','internal',1)
        RETURNING id,gen_random_uuid() AS evidence_id,'Separate observation.'::text AS full_text
      ), revision AS (
        INSERT INTO studio.studio_knowledge_statement_revisions(
          location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
        SELECT ${loc},id,1,full_text,studio.studio_validate_revision_reading_levels(
          full_text,studio.studio_knowledge_edit_levels(full_text),ARRAY[evidence_id],true,ARRAY[evidence_id]),
          'current','Foreign subject fixture','approved' FROM inserted
        RETURNING statement_id
      )
      INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,authority)
      SELECT ${loc},statement_id,1,evidence_id,jsonb_build_object('quote',full_text),'internal'
      FROM revision JOIN inserted ON inserted.id=revision.statement_id`;
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;
    await heartbeat({ ...report, unknownFixtureField: "discard me" });
    const [{ storedReport }] = await client.$queryRaw<{ storedReport: typeof report }[]>`
      SELECT report AS "storedReport" FROM studio.studio_devices WHERE id=${device}::uuid`;
    assert.ok(!Object.hasOwn(storedReport, "unknownFixtureField"));
    assert.ok(!Object.hasOwn(storedReport, "knowledgeLocalProjectVersion"));
    const { id: watch } = await db.call<{ id: string }>("studio_knowledge_watch_command", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_action: "create",
      p_input: { sourceType: "agent_conversations", subjectId: subject, authority: "internal", cadenceHours: 24,
        target: { repoPath, agents: ["codex"], backfillDays: "all" } },
    });
    const scheduledCheck = async (continuation = false, sourceWatch = watch, due = false) => {
      const [{ id, delayed }] = continuation || due
        ? await client.$queryRaw<{ id: string; delayed: boolean }[]>`
          SELECT j.id,j.run_after>clock_timestamp() AS delayed FROM studio.studio_jobs j
          JOIN studio.studio_knowledge_watches w ON w.location_id=j.location_id
            AND j.payload->>'watchId'=w.id::text AND j.payload->>'token'=w.target#>>'{_watch,token}'
          WHERE w.id=${sourceWatch}::uuid AND j.kind='studio.knowledge_watch' AND j.status='queued'`
        : await client.$queryRaw<{ id: string; delayed: boolean }[]>`
          SELECT studio.studio_queue_knowledge_watch(w) AS id,false AS delayed
          FROM studio.studio_knowledge_watches w WHERE id=${sourceWatch}::uuid`;
      if (continuation) assert.equal(delayed, true, "The preceding check queued a spaced continuation");
      const [job] = await client.$queryRaw<StudioJob[]>`
        UPDATE studio.studio_jobs SET status='running', attempts=1, lease_owner=${hostId}, lease_token=${randomUUID()}::uuid,
          lease_expires_at=clock_timestamp()+interval '10 minutes'
        WHERE id=${id}::uuid RETURNING id, location_id, kind, payload, lease_token, attempts, max_attempts`;
      return job;
    };
    const collectionRows = () => client.$queryRaw<{ id: string; payload: Record<string, unknown> }[]>`
      SELECT id,payload FROM studio.studio_jobs WHERE location_id=${loc} AND kind='studio.knowledge_repository'
        AND payload->>'watchId'=${watch} ORDER BY created_at`;
    const agentRows = () => client.$queryRaw<{ id: string; status: string }[]>`
      SELECT id,status FROM studio.studio_jobs WHERE location_id=${loc} AND kind='studio.knowledge_agent'
        AND payload->>'watchId'=${watch}`;
    const watchState = async () => (await client.$queryRaw<{
      state: { items?: Record<string, string>; frontier?: unknown[]; failures: number; cursor?: string };
      last_error: string | null; last_fingerprint: string | null; backoff: boolean;
    }[]>`
      SELECT target->'_watch' AS state,last_error,last_fingerprint,next_run_at>clock_timestamp() AS backoff
      FROM studio.studio_knowledge_watches WHERE id=${watch}::uuid`)[0];

    const makeAgent = (conversationRecovery?: ReturnType<typeof createConversationRecovery>, legacy: boolean | 92 | 93 = true) => createKnowledgeAgentHandler({
      legacyScheduledComparison: legacy || undefined,
      deviceId: device, enabled: () => true, credentials, usage: async () => ({}), fetcher, conversationRecovery,
      adapter: provider => { assert.equal(provider, "codex"); return adapter; },
    });
    let compareOnMac = makeAgent();
    const runMac = (job: StudioJob) => runStudioJob(job, {
      queue: macQueue, workerId, handlers: {
        "studio.knowledge_agent": compareOnMac, "studio.knowledge_repository": collectOnMac,
      },
    });
    const checks: StudioJob[] = [];
    const start = async (continuation = false, sourceWatch = watch, due = false) => {
      const job = await scheduledCheck(continuation, sourceWatch, due);
      if (sourceWatch === watch) checks.push(job);
      await assert.rejects(() => run(job), waiting);
      const [collection] = await claim();
      assert.equal(collection.kind, "studio.knowledge_repository");
      return { job, collection };
    };
    const finish = async (job: StudioJob, changed: boolean, more = false) => {
      assert.deepEqual(await run(job), { accepted: true, changed, ...(more ? { chained: true } : {}) });
      assert.equal(await queue.complete(job.id, hostId, {}, job.lease_token), true);
    };
    const compare = async (job: StudioJob, collection: StudioJob, beforeRun?: (agent: StudioJob) => Promise<void>) => {
      await assert.rejects(() => run(job), waiting);
      const [agent] = await claim();
      assert.ok(agent);
      assert.equal(agent.kind, "studio.knowledge_agent");
      assert.equal(agent.payload.sourceKind, scoped?.kind ?? "watch");
      assert.equal(agent.payload.collectionId, collection.id);
      const route = agent.route as { candidates: { kind: string; deviceId: string }[] };
      assert.deepEqual(route.candidates.map(({ kind, deviceId }) => ({ kind, deviceId })), [{ kind: "device_codex", deviceId: device }]);
      const budget = agent.payload.runBudget as { unitTokens: number; unitMs: number; paidMicros: number };
      assert.equal(budget.unitTokens, 96_000);
      assert.equal(budget.unitMs, 300_000);
      assert.equal(budget.paidMicros, 0);
      await beforeRun?.(agent);
      if (revokeDuringComparison) await assert.rejects(() => compareOnMac(agent, { workerId, signal: new AbortController().signal }),
        { code: "knowledge_comparison_incomplete" });
      else await runMac(agent);
      if (mcpFailure) throw mcpFailure;
      return agent;
    };

    // Missing approval should propagate the typed Mac error, schedule a retry and leave the cursor alone.
    const early = await scheduledCheck();
    const requestCollection = (job: StudioJob) => db.call("studio_knowledge_watch_companion_job", {
      p_location: loc, p_watch: watch, p_token: job.payload.token, p_worker_lease: job.lease_token, p_record: null, p_url: null,
    });
    await heartbeat({ ...report, knowledgeConversationCheckouts: ["/fixture/other"] });
    await assert.rejects(() => requestCollection(early), (error: unknown) => error instanceof StudioDbError && error.code === "KW004");
    await assert.rejects(() => run(early), error => {
      assert.ok(error instanceof StudioJobError);
      assert.equal(error.code, "knowledge_watch_mac_unavailable");
      assert.match(error.message, /A ready paired Mac is required/);
      return true;
    });
    assert.equal(await queue.fail(early.id, hostId, { code: "knowledge_watch_mac_unavailable", message: "Mac unavailable", retryable: false }, early.lease_token), "failed");
    assert.equal((await watchState()).state.frontier, undefined);
    assert.equal((await watchState()).state.failures, 1);
    assert.equal((await watchState()).last_error, "A ready paired Mac is required to collect this source.");
    assert.equal((await watchState()).backoff, true);
    assert.deepEqual(await collectionRows(), []);

    // Recreate the saved state after 84 returned 33 turns but failed to compare them.
    await heartbeat(report);
    const old = await start();
    const prefix = await collect(old.collection);
    const suffix = await collect({ ...old.collection, payload: { ...old.collection.payload, positions: prefix.positions } });
    const oldResult = { ...suffix, turns: [...prefix.turns, ...suffix.turns] };
    assert.deepEqual(oldResult.turns.map(turn => turn.text), texts.slice(0, 33));
    assert.equal(await command("complete", { jobId: old.collection.id, leaseToken: old.collection.lease_token, result: oldResult }), true);
    await assert.rejects(() => run(old.job), waiting);
    const [oldAgent] = await claim();
    assert.equal(oldAgent.payload.collectionId, old.collection.id);
    assert.equal(await macQueue.fail(oldAgent.id, workerId, {
      code: "knowledge_context_limit", message: "Synthetic Companion 84 context failure", retryable: false,
    }, oldAgent.lease_token), "failed");
    await assert.rejects(() => run(old.job), { code: "knowledge_context_limit" });
    assert.equal(await queue.fail(old.job.id, hostId, {
      code: "knowledge_watch_collection", message: "Synthetic Companion 84 watch failure", retryable: false,
    }, old.job.lease_token), "failed");
    assert.equal((await watchState()).state.frontier, undefined);
    assert.deepEqual((await watchState()).state.items ?? {}, {});

    const updatedReport = { ...report, version: "studio-companion-86" };
    await heartbeat(updatedReport);
    const job = await scheduledCheck();
    await assert.rejects(() => run(job), waiting);
    const collection = (await collectionRows()).at(-1)!;
    assert.equal(collection.payload.conversationAgent, true);
    assert.equal(collection.payload.repoPath, repoPath);
    assert.deepEqual(collection.payload.positions, old.collection.payload.positions);
    await heartbeat({ ...report, knowledgeAgentConversationVersion: undefined });
    assert.deepEqual(await claim(), []);
    await heartbeat(updatedReport);
    const [leased] = await claim();
    assert.equal(leased.id, collection.id);
    const result = await collect(leased);
    const conversation = result.turns[0].conversation;
    assert.equal(new Set(result.turns.map(turn => turn.conversation)).size, 1);
    assert.equal(result.more, true);
    assert.ok(result.turns.filter(turn => turn.role === "user").length > 1);
    assert.ok(result.turns.length < 33);
    assert.equal(result.turns.at(-1)?.role, "assistant");
    assert.equal(result.positions[conversation], Buffer.byteLength(source(result.turns.length)));
    const collectionLease = { jobId: leased.id, leaseToken: leased.lease_token };
    await heartbeat({ ...updatedReport, knowledgeConversationCheckouts: [] });
    assert.equal(await command("extend", { ...collectionLease, leaseSeconds: 90 }), false);
    assert.equal(await command("complete", { ...collectionLease, result }), false);
    await heartbeat(updatedReport);
    await runMac(leased);
    await heartbeat({ ...updatedReport, codex: { ready: false, authenticated: true, loginMethod: "chatgpt" } });
    await assert.rejects(() => run(job), waiting);
    assert.deepEqual(await agentRows(), [{ id: oldAgent.id, status: "failed" }]);
    await heartbeat(updatedReport);
    const first = await compare(job, leased);
    assert.deepEqual(completedBatches[0]?.readHead, { [conversation]: { from: null, through: result.positions[conversation] } });
    assert.equal((await watchState()).state.frontier, undefined);
    assert.deepEqual((await watchState()).state.items ?? {}, {});
    await finish(job, true, result.more);
    assert.deepEqual((await watchState()).state.frontier?.[0], result.positions);
    assert.equal((await watchState()).state.cursor, "more");
    assert.equal((await watchState()).last_error, null);
    assert.equal((await watchState()).state.failures, 0);

    const compared = [first.id];
    const collected = [...result.turns];
    const batchSizes = [result.turns.length];
    let last = result;
    for (let pass = 0; pass < 2; pass++) {
      const { job, collection } = await start(true);
      assert.deepEqual(collection.payload.positions, last.positions);
      const delta = await collect(collection);
      assert.equal(delta.turns[0].role, "user");
      assert.equal(delta.turns.at(-1)?.role, "assistant");
      if (pass === 1) {
        assert.deepEqual(delta.turns.map(turn => turn.text), texts.slice(33), "The large exchange runs in one unit");
      }
      await runMac(collection);
      const agent = await compare(job, collection);
      assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
      assert.deepEqual(completedBatches.at(-1)?.readHead, { [conversation]: { from: last.positions[conversation], through: delta.positions[conversation] } });
      await finish(job, true, delta.more);
      assert.deepEqual((await watchState()).state.frontier?.[0], delta.positions);
      compared.push(agent.id);
      collected.push(...delta.turns);
      batchSizes.push(delta.turns.length);
      assert.equal(delta.positions[conversation], Buffer.byteLength(source(collected.length)));
      last = delta;
    }
    assert.deepEqual(collected.map(turn => turn.text), texts);
    assert.equal(last.more, false);
    assert.equal(completedBatches.length, 3);
    const comparedText = completedBatches.flatMap(batch => batch.parts).join("").replaceAll(/\[Codex[^\n]*\]\n/g, "").replaceAll(/\s/g, "");
    assert.equal(comparedText, texts.join("").replaceAll(/\s/g, ""));
    const denseBatches = completedBatches.filter(batch => batch.fanout);
    assert.ok(denseBatches.length >= 2, "More than one comparison exercises high read fan-out");
    assert.ok(denseBatches.every(batch => batch.outlineBytes > 3000));
    t.diagnostic(`Turns per batch: ${batchSizes.join(", ")}. Context bytes left after comparison: ${completedBatches.map(batch => batch.remaining).join(", ")}.`);
    legacyThreadPages = false;
    const savedProposals = () => client.$queryRaw<{ quote: string }[]>`
      SELECT pilot_change#>>'{input,evidenceRefs,0,quote}' AS quote
      FROM studio.studio_knowledge_updates WHERE location_id=${loc} AND subject_id=${subject}::uuid`;
    assert.deepEqual(await savedProposals(), [{ quote: firstQuote }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT status,result->>'reason' AS reason FROM studio.studio_knowledge_changes
      WHERE location_id=${loc} AND idempotency_key=${askReceipt}`, [{ status: "pending", reason: "ask_first" }]);
    const completed = await watchState();
    assert.equal(completed.state.cursor, "");

    const replay = await start();
    assert.deepEqual(replay.collection.payload.positions, last.positions);
    const empty = await collect(replay.collection);
    assert.deepEqual(empty.turns, []);
    assert.equal(empty.more, false);
    await runMac(replay.collection);
    await finish(replay.job, false);
    assert.deepEqual((await watchState()).state.frontier, completed.state.frontier);
    assert.equal((await watchState()).last_fingerprint, completed.last_fingerprint);
    assert.deepEqual(await claim(), []);
    assert.deepEqual(new Set((await agentRows()).map(agent => agent.id)), new Set([...compared, oldAgent.id]));
    assert.equal((await savedProposals()).length, 1);

    // Force a real broker refusal with a full related section that exceeds the remaining context.
    const appended = [2659, ...Array(21).fill(1000), 1292].map((size, index) => {
      const turn = texts.length + index;
      if (index % 3 === 0) userTurns.add(turn);
      return turnText(turn, size);
    });
    assert.equal(appended.reduce((total, turn) => total + Buffer.byteLength(turn), 0), 24_951);
    const pressureStartPosition = last.positions;
    const seedDenseWatch = async (position = last.positions) => {
      const id = randomUUID();
      await client.$executeRaw`
        INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
        SELECT location_id,${id}::uuid,subject_id,source_type,
          (target-'_watch')||jsonb_build_object('_watch',jsonb_build_object('app',${app}::text,'actor',${actor}::text,
            'frontier',jsonb_build_array(${JSON.stringify(position)}::jsonb))),
          authority,cadence_hours,false
        FROM studio.studio_knowledge_watches WHERE id=${watch}::uuid`;
      return id;
    };
    const denseWatch = await seedDenseWatch();
    const denseStart = texts.length;
    const denseAppended = appended.map((text, index) => {
      const fact = denseFacts[index];
      return fact ? fact + "\n" + text.slice(fact.length + 1) : text;
    });
    const finalTurns = Array.from({ length: 10 }, (_, index) => {
      const turn = denseStart + appended.length + index;
      if (index % 5 === 0) userTurns.add(turn);
      return turnText(turn, 3100);
    });
    texts.push(...denseAppended, ...finalTurns);
    await writeFile(file, source());
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs
      SET brief='Inspection 1: record the soil moisture and wind shield clearances for '
        ||left(topic_id::text,8)||' before opening the south bed vents.'
      WHERE location_id=${loc}`;
    const recoveryDirectory = join(home, "comparison-recovery");
    const freshRecovery = () => {
      const recovery = createConversationRecovery(recoveryDirectory, device);
      collectOnMac = createKnowledgeConversationsHandler({ ...collectorOptions, recovery });
      compareOnMac = makeAgent(recovery);
      return recovery;
    };
    freshRecovery();
    await heartbeat({ ...report, version: "studio-companion-87" });
    const dense = await start(false, denseWatch);
    const denseDelta = await collect(dense.collection);
    assert.deepEqual(denseDelta.turns.map(turn => turn.text), denseAppended);
    assert.equal(denseDelta.turns.filter(turn => turn.role === "user").length, 8);
    assert.equal(Math.max(...denseDelta.turns.map(turn => Buffer.byteLength(turn.text))), 2659);
    const expectSource = (delta: typeof denseDelta, prior: unknown) => ({
      turns: delta.turns.map(turn => turn.text),
      readHead: { [conversation]: { from: prior, through: delta.positions[conversation] } },
    });
    denseExpected = expectSource(denseDelta, last.positions[conversation]);
    denseTrace = "original";
    await runMac(dense.collection);
    const denseAgent = await compare(dense.job, dense.collection);
    denseTrace = undefined;
    assert.deepEqual(await client.$queryRaw`
      SELECT status,last_error_code FROM studio.studio_jobs WHERE id=${denseAgent.id}::uuid`,
      [{ status: "failed", last_error_code: "knowledge_context_limit" }]);
    const densePosition = async (id = denseWatch) => (await client.$queryRaw<{ positions: Record<string, unknown> }[]>`
      SELECT target#>'{_watch,frontier,0}' AS positions FROM studio.studio_knowledge_watches WHERE id=${id}::uuid`)[0].positions;
    assert.deepEqual(await densePosition(), last.positions);
    const offerDue = async (id: string) => {
      // Advance the disposable clock. Offer the next check through the deployed scheduler.
      await client.$executeRaw`
        UPDATE studio.studio_knowledge_watches SET next_run_at='2000-01-01' WHERE id=${id}::uuid`;
      assert.equal((await client.$queryRaw<{ id: string }[]>`
        SELECT studio.studio_claim_due_knowledge_watches(1) AS id`)[0].id.length, 36);
      return start(false, id, true);
    };
    const nextDue = async (failed: StudioJob) => {
      const before = await densePosition();
      await assert.rejects(() => run(failed), { code: "knowledge_context_limit" });
      assert.equal(await queue.fail(failed.id, hostId,
        { code: "knowledge_context_limit", message: "Synthetic context stop", retryable: false }, failed.lease_token), "failed");
      assert.deepEqual(await densePosition(), before);
      freshRecovery();
      return offerDue(denseWatch);
    };
    const recovered: string[] = [];
    const densePublished: string[] = [];
    let denseCompleted = 0;
    let previousRefusal: number | undefined = denseDelta.turns.length;
    let pass = await nextDue(dense.job);
    for (let attempt = 0; attempt < 12; attempt++) {
      const before = await densePosition();
      assert.deepEqual(pass.collection.payload.positions, before);
      const delta = await collect(pass.collection);
      assert.equal(delta.turns[0].role, "user");
      if (previousRefusal !== undefined) assert.ok(delta.turns.length < previousRefusal, "Retry makes a strictly smaller unit");
      t.diagnostic(`Recovery attempt ${attempt + 1} collected ${delta.turns.length} whole-exchange turns.`);
      await runMac(pass.collection);
      const stress = recovered.length < appended.length;
      denseExpected = expectSource(delta, pass.collection.payload.positions &&
        (pass.collection.payload.positions as Record<string, unknown>)[conversation]);
      denseTrace = stress ? "retry" : undefined;
      const agent = await compare(pass.job, pass.collection);
      denseTrace = undefined;
      const [outcome] = await client.$queryRaw<{ status: string; last_error_code: string | null }[]>`
        SELECT status,last_error_code FROM studio.studio_jobs WHERE id=${agent.id}::uuid`;
      assert.deepEqual(await densePosition(), before);
      if (outcome.last_error_code === "knowledge_context_limit") {
        previousRefusal = delta.turns.length;
        pass = await nextDue(pass.job);
        continue;
      }
      assert.equal(outcome.status, "succeeded", outcome.last_error_code ?? undefined);
      previousRefusal = undefined;
      denseCompleted++;
      recovered.push(...delta.turns.map(turn => turn.text));
      if (stress) densePublished.push(...denseReceipts);
      await finish(pass.job, true, delta.more);
      assert.deepEqual(await densePosition(), delta.positions);
      if (!delta.more) break;
      pass = await start(true, denseWatch);
    }
    assert.equal(densePublished.length, denseFacts.length);
    assert.equal(new Set(densePublished).size, denseFacts.length);
    assert.deepEqual(recovered, [...denseAppended, ...finalTurns]);
    for (const [index, receipt] of densePublished.entries()) {
      assert.deepEqual(await db.call<string[]>("studio_read_knowledge_pending_quotes", {
        p_location: loc, p_app: app, p_user: actor, p_subject: subject, p_receipt: receipt,
      }), [denseFacts[index]]);
    }
    assert.deepEqual(await client.$queryRaw`
      SELECT status,result->>'reason' AS reason FROM studio.studio_knowledge_changes
      WHERE location_id=${loc} AND receipt->>'conversationWatchId'=${denseWatch} ORDER BY idempotency_key`,
      denseFacts.map(() => ({ status: "pending", reason: "ask_first" })));
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs SET brief='The south bed is checked before the vents open.'
      WHERE location_id=${loc}`;
    const finishedPosition = await densePosition();
    const denseReplay = await start(false, denseWatch);
    assert.deepEqual(denseReplay.collection.payload.positions, finishedPosition);
    assert.deepEqual((await collect(denseReplay.collection)).turns, []);
    await runMac(denseReplay.collection);
    await finish(denseReplay.job, false);
    assert.deepEqual(await densePosition(), finishedPosition);
    assert.deepEqual(await claim(), []);

    // Keep eight user turns and put two of them in the first exchange.
    // Seven whole exchanges reproduce the persisted limit of three.
    userTurns.delete(denseStart + 3);
    userTurns.add(denseStart + 1);
    await writeFile(file, source());
    const nativeWatch = await seedDenseWatch();
    const nativeChanges = () => client.$queryRaw<{ id: string; status: string; reason: string }[]>`
      SELECT idempotency_key AS id,status,result->>'reason' AS reason FROM studio.studio_knowledge_changes
      WHERE location_id=${loc} AND receipt->>'conversationWatchId'=${nativeWatch} ORDER BY idempotency_key`;
    const nativeWide = await start(false, nativeWatch);
    const nativeDelta = await collect(nativeWide.collection);
    assert.deepEqual(nativeDelta.turns.map(turn => turn.text), denseAppended);
    assert.equal(nativeDelta.turns.filter(turn => turn.role === "user").length, 8);
    await runMac(nativeWide.collection);
    denseExpected = expectSource(nativeDelta, last.positions[conversation]);
    nativeTrace = "wide";
    const beforeNativeFinalization = finalizationCalls;
    const attemptUsage = { provider: "codex", actualModel: "fixture-native-codex",
      usage: { input: 95_501, cached: 86_000, output: 500 } };
    const refusal = { code: "knowledge_token_limit", message: "Synthetic refusal", retryable: false, knowledgeUsage: attemptUsage };
    const wideAgent = await compare(nativeWide.job, nativeWide.collection, async agent => {
      const lease = { jobId: agent.id, leaseToken: agent.lease_token, failure: refusal };
      assert.equal(await command("fail", { ...lease, leaseToken: randomUUID() }), "lease_lost");
      assert.equal(await command("fail", { ...lease, workerId: "wrong-fixture-worker" }), "lease_lost");
      const [{ lease_expires_at: expiry }] = await client.$queryRaw<{ lease_expires_at: Date }[]>`
        SELECT lease_expires_at FROM studio.studio_jobs WHERE id=${agent.id}::uuid`;
      await client.$executeRaw`UPDATE studio.studio_jobs SET lease_expires_at='2000-01-01' WHERE id=${agent.id}::uuid`;
      assert.equal(await command("fail", lease), "lease_lost");
      await client.$executeRaw`UPDATE studio.studio_jobs SET lease_expires_at=${expiry} WHERE id=${agent.id}::uuid`;
      assert.deepEqual(await client.$queryRaw`
        SELECT elapsed_ms,input_tokens,failed_token_debit FROM studio.studio_knowledge_run_usage WHERE job_id=${agent.id}::uuid`,
        [{ elapsed_ms: null, input_tokens: null, failed_token_debit: null }]);
    });
    nativeTrace = undefined;
    assert.deepEqual(nativeCalls, [{ read_thread: 3, search_knowledge: 17, list_outline: 4, read_section: 5,
      propose_change: 6, complete_intake: 1 }]);
    assert.equal(finalizationCalls, beforeNativeFinalization);
    assert.deepEqual((lastDeviceFailure?.failure as typeof refusal).knowledgeUsage, attemptUsage);
    const failedReceipt = () => client.$queryRaw`
      SELECT j.status,j.last_error_code,i.final_request,u.completion_hash,u.provider,u.model,
        u.input_tokens,u.cached_tokens,u.output_tokens,u.failed_token_debit,u.token_allowance,
        j.knowledge_tokens_left,budget.tokens_left AS continuation_tokens_left
      FROM studio.studio_jobs j JOIN studio.studio_knowledge_agent_intakes i ON i.job_id=j.id
      JOIN studio.studio_knowledge_run_usage u ON u.job_id=j.id
      CROSS JOIN LATERAL studio.studio_knowledge_run_remaining(
        jsonb_populate_record(j,'{"knowledge_tokens_left":null}'),u.continuation_key,NULL) budget
      WHERE j.id=${wideAgent.id}::uuid AND u.continuation_key IS NOT NULL`;
    const [receipt] = await failedReceipt() as Record<string, unknown>[];
    assert.equal(receipt.status, "failed");
    assert.equal(receipt.last_error_code, "knowledge_token_limit");
    assert.equal(receipt.final_request, null);
    assert.equal(receipt.completion_hash, null);
    assert.equal(receipt.provider, "codex");
    assert.equal(receipt.model, "fixture-native-codex");
    assert.deepEqual([receipt.input_tokens, receipt.cached_tokens, receipt.output_tokens], [95_501, 86_000, 500]);
    assert.equal(receipt.failed_token_debit, receipt.token_allowance);
    assert.ok(Number(receipt.failed_token_debit) >= 96_000);
    assert.equal(receipt.knowledge_tokens_left, 0);
    assert.equal(receipt.continuation_tokens_left, 0);
    assert.equal(await command("fail", lastDeviceFailure!), "lease_lost");
    assert.deepEqual(await failedReceipt(), [receipt]);
    assert.deepEqual(await nativeChanges(), []);
    assert.deepEqual(await densePosition(nativeWatch), last.positions);
    await assert.rejects(() => run(nativeWide.job), { code: "knowledge_watch_collection", message: /stopped before finishing/ });
    assert.equal(await queue.fail(nativeWide.job.id, hostId,
      { code: "knowledge_watch_collection", message: "Synthetic token stop", retryable: false }, nativeWide.job.lease_token), "failed");
    assert.deepEqual(await client.$queryRaw`
      SELECT next_run_at>clock_timestamp() AS backoff FROM studio.studio_knowledge_watches WHERE id=${nativeWatch}::uuid`, [{ backoff: true }]);

    const reloaded = freshRecovery();
    let nativePass = await offerDue(nativeWatch);
    const covered: string[] = [];
    const recoverySizes: number[] = [];
    const pending: string[] = [];
    for (const limit of [3, 6, 12]) {
      const prior = await densePosition(nativeWatch);
      assert.deepEqual(nativePass.collection.payload.positions, prior);
      assert.equal((await reloaded.collection(nativePass.collection))?.limit, limit);
      const delta = await collect(nativePass.collection);
      assert.equal(delta.turns[0].role, "user");
      assert.equal(delta.turns.at(-1)?.role, "assistant");
      const exchanges = delta.turns.filter((turn, index) => turn.role === "user" && delta.turns[index - 1]?.role !== "user");
      if (limit === 3) assert.equal(exchanges.length, 3);
      recoverySizes.push(delta.turns.length);
      covered.push(...delta.turns.map(turn => turn.text));
      assert.equal(delta.positions[conversation], Buffer.byteLength(source(denseStart + covered.length)));
      await runMac(nativePass.collection);
      denseExpected = expectSource(delta, prior[conversation]);
      nativeTrace = "reduced";
      const agent = await compare(nativePass.job, nativePass.collection);
      nativeTrace = undefined;
      pending.push(...denseReceipts);
      assert.deepEqual(await client.$queryRaw`
        SELECT j.status,u.input_tokens,u.cached_tokens,u.output_tokens,u.completion_hash IS NOT NULL AS committed
        FROM studio.studio_jobs j JOIN studio.studio_knowledge_run_usage u ON u.job_id=j.id WHERE j.id=${agent.id}::uuid`,
        [{ status: "succeeded", input_tokens: 95_500, cached_tokens: 86_000, output_tokens: 500, committed: true }]);
      assert.deepEqual(await densePosition(nativeWatch), prior);
      await finish(nativePass.job, true, delta.more);
      assert.deepEqual(await densePosition(nativeWatch), delta.positions);
      if (!delta.more) break;
      nativePass = await start(true, nativeWatch);
    }
    assert.deepEqual(recoverySizes, [12, 16, 5]);
    assert.deepEqual(covered, [...denseAppended, ...finalTurns]);
    assert.equal(pending.length, denseFacts.length);
    for (const [index, receipt] of pending.entries()) {
      assert.deepEqual(await db.call<string[]>("studio_read_knowledge_pending_quotes", {
        p_location: loc, p_app: app, p_user: actor, p_subject: subject, p_receipt: receipt,
      }), [denseFacts[index]]);
    }
    const beforeReplay = await nativeChanges();
    assert.deepEqual(beforeReplay, [...pending].sort().map(id => ({ id, status: "pending", reason: "ask_first" })));
    const nativeAgentCount = () => client.$queryRaw`
      SELECT count(*)::int AS comparisons FROM studio.studio_jobs WHERE location_id=${loc}
        AND kind='studio.knowledge_agent' AND payload->>'watchId'=${nativeWatch}`;
    assert.deepEqual(await nativeAgentCount(), [{ comparisons: 4 }]);
    const beforeReplayPosition = await densePosition(nativeWatch);
    const nativeReplay = await offerDue(nativeWatch);
    assert.deepEqual((await collect(nativeReplay.collection)).turns, []);
    await runMac(nativeReplay.collection);
    await finish(nativeReplay.job, false);
    assert.deepEqual(await claim(), []);
    assert.deepEqual(await densePosition(nativeWatch), beforeReplayPosition);
    assert.deepEqual(await nativeChanges(), beforeReplay);
    assert.deepEqual(await nativeAgentCount(), [{ comparisons: 4 }]);
    t.diagnostic(`Native token recovery covered ${recoverySizes.join(", ")} turns per batch, with ${pending.length} pending exact quotes.`);
    userTurns.delete(denseStart + 1);
    userTurns.add(denseStart + 3);

    collectOnMac = ordinaryCollector;
    compareOnMac = makeAgent();
    for (let index = 0; index < finalTurns.length; index += 5) userTurns.delete(denseStart + appended.length + index);
    texts.splice(denseStart, denseAppended.length + finalTurns.length, ...appended);
    await writeFile(file, source());
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs SET brief=repeat('Orchard soil. ', 7000)
      WHERE location_id=${loc} AND topic_id=${related}::uuid`;
    const contextStop = await start();
    await runMac(contextStop.collection);
    failOnDevice = async body => {
      // A failure can still free the lease after Knowledge agent access is disabled.
      await client.$executeRaw`DELETE FROM studio.studio_knowledge_agent_locations WHERE location_id=${loc}`;
      const outcome = await command("fail", { ...body, failure: { ...refusal, code: "knowledge_context_limit" } });
      await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;
      return outcome;
    };
    const stoppedAgent = await compare(contextStop.job, contextStop.collection);
    failOnDevice = body => command("fail", body);
    assert.deepEqual(await client.$queryRaw`SELECT status,last_error_code FROM studio.studio_jobs WHERE id=${stoppedAgent.id}::uuid`,
      [{ status: "failed", last_error_code: "knowledge_context_limit" }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT provider,input_tokens,failed_token_debit FROM studio.studio_knowledge_run_usage WHERE job_id=${stoppedAgent.id}::uuid`,
      [{ provider: null, input_tokens: null, failed_token_debit: null }]);
    const assertStopped = async (job: StudioJob, code: string, message: RegExp) => {
      await assert.rejects(() => run(job), { code, message });
      assert.match((await watchState()).last_error ?? "", message);
      assert.equal((await watchState()).backoff, true);
      assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
      assert.equal(await queue.fail(job.id, hostId, { code, message: "Synthetic watch failure", retryable: false }, job.lease_token), "failed");
    };
    await assertStopped(contextStop.job, "knowledge_context_limit", /ran out of context/);
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs SET brief='The south bed is checked before the vents open.'
      WHERE location_id=${loc} AND topic_id=${related}::uuid`;
    const tokenStop = await start();
    await runMac(tokenStop.collection);
    const callsBeforeLimit = finalizationCalls;
    overLimit = true;
    // Even a reported zero cannot restore a token-limited continuation's allowance.
    failOnDevice = body => command("fail", { ...body, failure: {
      ...(body.failure as typeof refusal), knowledgeUsage: { ...attemptUsage, actualModel: "token:synthetic-fixture",
        usage: { input: 0, cached: 0, output: 0 }, privateText: "fixture content" },
    } });
    const overLimitAgent = await compare(tokenStop.job, tokenStop.collection);
    overLimit = false;
    failOnDevice = body => command("fail", body);
    assert.equal(finalizationCalls, callsBeforeLimit);
    assert.deepEqual(await client.$queryRaw`
      SELECT j.status,j.last_error_code,i.final_request FROM studio.studio_jobs j
      JOIN studio.studio_knowledge_agent_intakes i ON i.job_id=j.id WHERE j.id=${overLimitAgent.id}::uuid`,
      [{ status: "failed", last_error_code: "knowledge_token_limit", final_request: null }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT u.provider,u.model,u.input_tokens,u.cached_tokens,u.output_tokens,j.knowledge_tokens_left,
        budget.tokens_left AS continuation_tokens_left
      FROM studio.studio_jobs j JOIN studio.studio_knowledge_run_usage u ON u.job_id=j.id
      CROSS JOIN LATERAL studio.studio_knowledge_run_remaining(
        jsonb_populate_record(j,'{"knowledge_tokens_left":null}'),u.continuation_key,NULL) budget
      WHERE j.id=${overLimitAgent.id}::uuid AND u.continuation_key IS NOT NULL`,
      [{ provider: "codex", model: null, input_tokens: 0, cached_tokens: 0, output_tokens: 0,
        knowledge_tokens_left: 0, continuation_tokens_left: 0 }]);
    await assertStopped(tokenStop.job, "knowledge_watch_collection", /stopped before finishing/);
    const approval = (trustAutoApply: boolean) => db.call("studio_knowledge_watch_command", {
      p_location: loc, p_app: app, p_user: actor, p_request: randomUUID(), p_action: "approval",
      p_input: { id: watch, subjectId: subject, trustAutoApply },
    });
    const setLearningMode = (sourceId: string | null, mode: string) => db.call("studio_set_knowledge_learning_mode", {
      p_location: loc, p_app: app, p_user: actor, p_subject: subject, p_source: sourceId, p_mode: mode,
    });
    const [{ watchSource, earlierSource }] = await client.$queryRaw<{ watchSource: string; earlierSource: string }[]>`
      SELECT max(id::text) FILTER (WHERE watch_id=${watch}::uuid) AS "watchSource",
        max(id::text) FILTER (WHERE name='Earlier conversation') AS "earlierSource"
      FROM studio.studio_knowledge_subject_sources WHERE (location_id,subject_id)=(${loc},${subject}::uuid)`;
    const learningMode = (sources: string[]) => client.$queryRaw<{ mode: string }[]>`
      SELECT studio.studio_knowledge_conversation_learning_mode(${loc},${subject}::uuid,${sources}::uuid[])->>'mode' AS mode`;
    assert.deepEqual(await learningMode([watchSource]), [{ mode: "ask" }], "Legacy false overrides the default");
    await setLearningMode(null, "ask");
    await approval(true);
    assert.deepEqual(await learningMode([watchSource]), [{ mode: "auto" }], "The saved watch choice overrides the subject default");
    await setLearningMode(earlierSource, "ask");
    assert.deepEqual(await learningMode([watchSource, earlierSource]), [{ mode: "ask" }]);
    const revisionStop = await start();
    await runMac(revisionStop.collection);
    tryV2Revision = true;
    staleAtFinalization = true;
    const rejectedRevision = await compare(revisionStop.job, revisionStop.collection);
    tryV2Revision = false;
    staleAtFinalization = false;
    assert.equal(completionError?.code, "KA002", completionError?.message ?? "Completion rechecks the staged target revision");
    assert.deepEqual(await client.$queryRaw`SELECT status FROM studio.studio_jobs WHERE id=${rejectedRevision.id}::uuid`, [{ status: "failed" }]);
    assert.deepEqual(await savedProposals(), [{ quote: firstQuote }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT count(*)::int AS changes FROM studio.studio_knowledge_changes WHERE location_id=${loc}
        AND receipt->>'conversationWatchId' IS DISTINCT FROM ${denseWatch}
        AND receipt->>'conversationWatchId' IS DISTINCT FROM ${nativeWatch}`, [{ changes: 1 }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT count(*)::int AS quotes FROM studio.studio_knowledge_excerpts x
      JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.id)=(x.location_id,x.source_id)
      WHERE x.location_id=${loc} AND s.watch_id=${watch}::uuid
        AND x.meta->>'origin'='knowledge_agent_conversation'`, [{ quotes: 1 }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT completion_hash,provider,model,input_tokens,cached_tokens,output_tokens
      FROM studio.studio_knowledge_run_usage WHERE job_id=${rejectedRevision.id}::uuid`,
      [{ completion_hash: null, provider: "codex", model: null, input_tokens: 18_000, cached_tokens: null, output_tokens: 500 }]);
    await assertStopped(revisionStop.job, "knowledge_watch_collection", /stopped before finishing/);
    const retry = await start();
    assert.deepEqual(retry.collection.payload.positions, last.positions);
    await runMac(retry.collection);
    completionError = undefined;
    tryV2Revision = true;
    const revised = await compare(retry.job, retry.collection);
    tryV2Revision = false;
    assert.equal(completionError, undefined);
    assert.deepEqual(await client.$queryRaw`SELECT status,result->>'proposed' AS proposed FROM studio.studio_jobs WHERE id=${revised.id}::uuid`,
      [{ status: "succeeded", proposed: "9" }]);
    assert.ok(revisionCompletion);
    assert.equal(await command("complete", revisionCompletion), true);
    compared.push(revised.id);
    assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
    await finish(retry.job, true);
    last = await collect(retry.collection);
    assert.deepEqual(last.turns.map(turn => turn.text), appended);
    assert.equal(last.turns.filter(turn => turn.role === "user").length, 8);
    assert.equal(Math.max(...last.turns.map(turn => Buffer.byteLength(turn.text))), 2659);
    assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);

    assert.ok(revisionTarget && revisionReceipt);
    const target = revisionTarget;
    assert.equal(target.revision, 2);
    const [{ legacy, revision }] = await client.$queryRaw<{ legacy: boolean; revision: number }[]>`
      SELECT s.legacy_insight_id IS NOT NULL OR EXISTS (
        SELECT FROM studio.studio_knowledge_insights i WHERE (i.location_id,i.id)=(s.location_id,s.id)
      ) AS legacy,s.head_revision::int AS revision FROM studio.studio_knowledge_statements s
      WHERE (s.location_id,s.id)=(${loc},${target.id}::uuid)`;
    assert.equal(legacy, false);
    assert.equal(revision, target.revision);
    const review = { p_location: loc, p_app: app, p_user: actor, p_subject: subject, p_receipt: revisionReceipt };
    const pendingQuotes = await db.call<string[]>("studio_read_knowledge_pending_quotes", review);
    assert.equal(pendingQuotes.length, 2);
    assert.equal(pendingQuotes[0], revisionQuote);
    assert.deepEqual(await client.$queryRaw`
      SELECT address FROM studio.studio_knowledge_erasure_graph(${loc},'watch',${watch}::uuid)
      WHERE kind='receipt' AND address=${revisionReceipt}`, [{ address: revisionReceipt }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT kind,status,actor_app,actor_clerk_user_id,receipt#>>'{input,targetIds,0}' AS target,
        receipt#>>'{input,targetTopicId}' AS topic,receipt#>>'{before,text}' AS before
      FROM studio.studio_knowledge_changes
      WHERE (location_id,subject_id,idempotency_key)=(${loc},${subject}::uuid,${revisionReceipt}) AND paste_version_id IS NULL
        AND studio.studio_knowledge_paste_version_active(location_id,paste_version_id)`,
      [{ kind: "revise", status: "pending", actor_app: app, actor_clerk_user_id: actor, target: target.id,
        topic: target.topicId, before: target.text }]);
    const decision = { p_location: loc, p_app: app, p_user: actor, p_update: revisionReceipt };
    assert.deepEqual(await client.$queryRaw`
      SELECT kind,mode,status,result->>'reason' AS reason FROM studio.studio_knowledge_changes
      WHERE location_id=${loc} AND idempotency_key=ANY(${protectedReceipts}::text[]) ORDER BY kind`,
    [
      { kind: "merge", mode: "auto", status: "pending", reason: "conflict" },
      { kind: "revise", mode: "auto", status: "pending", reason: "conflict" },
      { kind: "revise", mode: "auto", status: "pending", reason: "conflict" },
    ]);
    assert.deepEqual(await client.$queryRaw`
      SELECT count(*)::int AS effects FROM studio.studio_knowledge_change_effects f
      JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id)=(f.location_id,f.change_id)
      WHERE c.location_id=${loc} AND c.idempotency_key=ANY(${protectedReceipts}::text[])`, [{ effects: 0 }]);
    const autoEvidence = await client.$queryRaw<{ mode: string; status: string; quote: string;
      proof: { positionStatus: string; position: Record<string, unknown> } }[]>`
      SELECT c.mode,c.status,e.payload->>'quote' AS quote,
        studio.studio_knowledge_resolve_evidence(${loc},${app},${actor},e.statement_id,e.revision_no,e.evidence_id) AS proof
      FROM studio.studio_knowledge_changes c
      JOIN studio.studio_knowledge_change_effects f ON (f.location_id,f.change_id)=(c.location_id,c.id)
      JOIN studio.studio_knowledge_statement_evidence e
        ON (e.location_id,e.statement_id,e.revision_no)=(f.location_id,f.statement_id,f.new_revision)
      WHERE c.location_id=${loc} AND c.idempotency_key=${autoReceipt}
      ORDER BY e.payload->>'quote'<> ${insertText}`;
    assert.deepEqual(autoEvidence.map(item => [item.mode,item.status,item.quote,item.proof.positionStatus]), [
      ["auto","applied",insertText,"verified_native"],
      ["auto","applied",crossTurnQuote,"verified_native"],
    ]);
    assert.equal(autoEvidence[0].proof.position.role, "user");
    const crossTurn = autoEvidence[1].proof.position;
    assert.equal(crossTurn.role, undefined);
    assert.equal(crossTurn.messageFrom, row(appended[0], 35).timestamp);
    assert.equal(crossTurn.messageTo, row(appended[1], 36).timestamp);
    assert.equal(crossTurn.conversationFrom, conversation);
    assert.equal(crossTurn.conversationTo, conversation);
    const kept = await db.call<{ outcome: string }>("studio_apply_knowledge_update", {
      ...decision, p_request: randomUUID(), p_mode: "owner",
    });
    assert.equal(kept.outcome, "applied");
    const history = () => client.$queryRaw<{ version: number; text: string; head: number; quote: string;
      proof: { status: string; quote: string; authority: string; positionStatus: string; position: Record<string, unknown> } }[]>`
      SELECT r.revision_no::int AS version,r.full_text AS text,s.head_revision::int AS head,e.payload->>'quote' AS quote,
        studio.studio_knowledge_resolve_evidence(${loc},${app},${actor},s.id,r.revision_no,e.evidence_id) AS proof
      FROM studio.studio_knowledge_statements s
      JOIN studio.studio_knowledge_statement_revisions r ON (r.location_id,r.statement_id)=(s.location_id,s.id)
      JOIN studio.studio_knowledge_statement_evidence e ON (e.location_id,e.statement_id,e.revision_no)=(r.location_id,r.statement_id,r.revision_no)
      WHERE (s.location_id,s.id)=(${loc},${target.id}::uuid)
      ORDER BY r.revision_no,e.payload->>'quote'=${revisionQuote}`;
    const keptHistory = await history();
    const [original, prior, reused, learned] = keptHistory;
    assert.deepEqual(keptHistory.map(row => [row.version,row.head,row.text]), [
      [1,3,target.text],[2,3,target.text],[3,3,revisionText],[3,3,revisionText],
    ]);
    assert.equal(original.proof.status, "ok");
    assert.equal(original.proof.positionStatus, "verified_text");
    assert.equal(original.proof.quote, original.quote);
    assert.equal(prior.proof.quote, original.proof.quote);
    assert.equal(pendingQuotes[1], original.proof.quote);
    assert.equal(reused.proof.quote, original.proof.quote);
    assert.equal(reused.proof.positionStatus, original.proof.positionStatus);
    assert.equal(learned.proof.status, "ok");
    assert.equal(learned.proof.positionStatus, "verified_native");
    assert.equal(learned.proof.quote, revisionQuote);
    assert.equal(learned.proof.authority, "internal");
    assert.deepEqual(await client.$queryRaw`
      SELECT x.content AS quote,e.excerpt_id<>e.source_id AS independent
      FROM studio.studio_knowledge_statement_evidence e
      JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
      WHERE (e.location_id,e.statement_id,e.revision_no)=(${loc},${target.id}::uuid,3)
        AND x.meta->>'origin'='knowledge_agent_conversation'`, [{ quote: revisionQuote, independent: true }]);
    assert.equal(learned.proof.position.thread, conversation);
    assert.equal(learned.proof.position.messageFrom, row(appended[0], 35).timestamp);
    assert.equal(learned.proof.position.role, "user");
    assert.deepEqual(learned.proof.position.readHead, completedBatches.at(-1)?.readHead);
    assert.equal(Number(learned.proof.position.endChar) - Number(learned.proof.position.startChar), revisionQuote.length);

    const autoUndo = await db.call<{ outcome: string }>("studio_undo_knowledge_update", {
      ...decision, p_update: autoReceipt, p_request: randomUUID(),
    });
    assert.equal(autoUndo.outcome, "undone");
    const undone = await db.call<{ outcome: string }>("studio_undo_knowledge_update", { ...decision, p_request: randomUUID() });
    assert.equal(undone.outcome, "undone");
    const undoneHistory = await history();
    assert.deepEqual(undoneHistory.map(row => [row.version,row.head,row.text,row.proof.quote]), [
      [1,4,target.text,original.quote],[2,4,target.text,original.quote],[3,4,revisionText,original.quote],
      [3,4,revisionText,revisionQuote],[4,4,target.text,original.quote],
    ]);
    const revisedReplay = await start();
    assert.deepEqual(revisedReplay.collection.payload.positions, last.positions);
    assert.deepEqual((await collect(revisedReplay.collection)).turns, []);
    await runMac(revisedReplay.collection);
    await finish(revisedReplay.job, false);
    assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
    assert.deepEqual(await claim(), []);
    assert.deepEqual(await history(), undoneHistory);
    assert.deepEqual(await client.$queryRaw`
      SELECT kind,status,conflict,count(*)::int AS count FROM studio.studio_knowledge_changes
      WHERE location_id=${loc} AND receipt->>'conversationWatchId' IS DISTINCT FROM ${denseWatch}
        AND receipt->>'conversationWatchId' IS DISTINCT FROM ${nativeWatch}
      GROUP BY kind,status,conflict ORDER BY kind,status`,
      [
        { kind: "add", status: "applied", conflict: false, count: 1 },
        { kind: "add", status: "pending", conflict: false, count: 1 },
        { kind: "confirm", status: "pending", conflict: false, count: 1 },
        { kind: "link", status: "pending", conflict: false, count: 1 },
        { kind: "merge", status: "pending", conflict: true, count: 1 },
        { kind: "revise", status: "applied", conflict: false, count: 1 },
        { kind: "revise", status: "pending", conflict: true, count: 3 },
        { kind: "undo", status: "applied", conflict: false, count: 2 },
      ]);

    // An exchange above the hard limit fails at collection with no comparison or cursor move.
    userTurns.add(texts.length);
    texts.push(turnText(texts.length, 700), turnText(texts.length + 1, 55_000));
    await writeFile(file, source());
    const oversized = await start();
    await assert.rejects(() => collect(oversized.collection), { code: "knowledge_exchange_too_large" });
    await runMac(oversized.collection);
    await assertStopped(oversized.job, "knowledge_exchange_too_large", /next whole exchange exceeds/);
    assert.equal((await agentRows()).length, compared.length + 4);
    assert.equal((await savedProposals()).length, 2);
    assert.deepEqual(await client.$queryRaw`
      SELECT count(DISTINCT source_id)::int AS sources
      FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON j.id=i.job_id
      WHERE i.location_id=${loc} AND j.payload->>'watchId'=${watch}`, [{ sources: compared.length + 1 }]);
    assert.deepEqual(await client.$queryRaw`SELECT count(*)::int AS paid FROM studio.studio_ai_usage WHERE location_id=${loc}`, [{ paid: 0 }]);
    assert.deepEqual(await client.$queryRaw`
      SELECT count(*)::int AS metered FROM studio.studio_knowledge_run_usage WHERE location_id=${loc}
        AND completion_hash IS NOT NULL AND token_allowance=96000 AND input_tokens=18000 AND output_tokens=500`, [{ metered: compared.length + denseCompleted }]);

    const thread = randomUUID();
    // The existing Ask AI fixture covers authorization of a named-thread
    // request. Seed its watch here and run both batches through normal leases.
    await client.$executeRaw`
      INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
      SELECT location_id,${thread}::uuid,subject_id,source_type,
        (target-'_watch')||jsonb_build_object('_learning',jsonb_build_object('kind','thread','ref','fixture'),
          '_watch',jsonb_build_object('app',${app}::text,'actor',${actor}::text,'threadPositions','{}'::jsonb)),
        authority,cadence_hours,false
      FROM studio.studio_knowledge_watches WHERE id=${watch}::uuid`;
    const topic = await db.call<string>("studio_request_conversation_learning", {
      p_location: loc, p_app: app, p_actor: actor, p_subject: subject,
      p_request: randomUUID(), p_topic: target.topicId, p_ref: null,
    });
    const scopedBatch = async (sourceWatch: string, index: number, more: boolean, continuation: boolean) => {
      const batch = await start(continuation, sourceWatch);
      assert.equal(await command("complete", {
        jobId: batch.collection.id, leaseToken: batch.collection.lease_token,
        result: { turns: result.turns.slice(index,index+2), positions: { [conversation]: index+2 }, more, redactions: 0 },
      }), true);
      const agent = await compare(batch.job, batch.collection);
      assert.deepEqual(await client.$queryRaw`SELECT status FROM studio.studio_jobs WHERE id=${agent.id}::uuid`, [{ status: "succeeded" }]);
      assert.ok(scoped?.receipt);
      await finish(batch.job, true, more);
      return scoped.receipt;
    };
    const scopedChanges = (sourceWatch: string) => client.$queryRaw`
      SELECT idempotency_key AS receipt,status,kind FROM studio.studio_knowledge_changes
      WHERE location_id=${loc} AND receipt->>'conversationWatchId'=${sourceWatch}`;
    scoped = { kind: "thread", target: target.id, quote: firstQuote };
    const provisional = await scopedBatch(thread, 0, true, false);
    assert.deepEqual(await scopedChanges(thread), []);
    scoped = { kind: "thread", target: target.id, quote: "Orchard growing conditions, observation 4.", supersedes: provisional };
    const threadReceipt = await scopedBatch(thread, 3, false, true);
    assert.deepEqual(await scopedChanges(thread), [{ receipt: threadReceipt, status: "pending", kind: "revise" }]);
    scoped = { kind: "topic", target: target.id, quote: firstQuote };
    const topicReceipt = await scopedBatch(topic, 0, false, false);
    assert.deepEqual(await scopedChanges(topic), [{ receipt: topicReceipt, status: "pending", kind: "revise" }]);
    assert.deepEqual(await db.call<string[]>("studio_read_knowledge_pending_quotes", { ...review, p_receipt: topicReceipt }), [firstQuote]);
    assert.deepEqual(await db.call<string[]>("studio_read_knowledge_pending_quotes", { ...review, p_receipt: threadReceipt }), ["Orchard growing conditions, observation 4."]);
    scoped = undefined;

    // Reproduce reduced comparisons against a busy subject, including a dense
    // exchange that collection can no longer split at a user boundary.
    freshRecovery();
    const priorTexts = texts.splice(denseStart);
    const pressureSizes = [2548, ...Array(7).fill(1091), 1095];
    texts.push(...pressureSizes.map((size, index) => {
      const turn = turnText(denseStart + index, size);
      const fact = denseFacts[index];
      return fact ? fact + "\n" + turn.slice(fact.length + 1) : turn;
    }));
    const savedUserTurns = new Set(userTurns);
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs
      SET brief=repeat('{"station":"south bed","check":"wind shield and soil moisture","mode":"day"}' || chr(10), 43)
      WHERE location_id=${loc}`;
    const legacyPressure = new Map<number, { calls: number; resultBytes: number }>();
    for (const [offsets, trace] of [
      [[0, 1, 3, 6], "legacy"], [[0], "legacy"],
      [[0, 1, 3, 6], "grouped"], [[0], "grouped"], [[0], "over-limit"],
    ] as const) {
      for (const index of userTurns) if (index >= denseStart) userTurns.delete(index);
      for (const offset of offsets) userTurns.add(denseStart + offset);
      await writeFile(file, source());
      const pressureWatch = await seedDenseWatch(pressureStartPosition);
      const scheduled = await start(false, pressureWatch);
      const delta = await collect(scheduled.collection);
      assert.equal(delta.turns.length, 9);
      assert.equal(delta.turns.filter(turn => turn.role === "user").length, offsets.length);
      assert.equal(delta.turns.reduce((sum, turn) => sum + Buffer.byteLength(turn.text), 0), 11_280);
      assert.equal(Math.max(...delta.turns.map(turn => Buffer.byteLength(turn.text))), 2548);
      await runMac(scheduled.collection);
      denseExpected = expectSource(delta, pressureStartPosition[conversation]);
      pressureCalls = [];
      pressureDeviceReads = 0;
      pressureTrace = trace;
      const before = finalizationCalls;
      const comparison = await compare(scheduled.job, scheduled.collection);
      pressureTrace = undefined;
      const changes = () => client.$queryRaw`
        SELECT status,result->>'reason' AS reason FROM studio.studio_knowledge_changes
        WHERE location_id=${loc} AND receipt->>'conversationWatchId'=${pressureWatch} ORDER BY idempotency_key`;
      const outcome = await client.$queryRaw`
        SELECT j.status,j.last_error_code,u.input_tokens,u.output_tokens,u.completion_hash IS NOT NULL AS committed
        FROM studio.studio_jobs j JOIN studio.studio_knowledge_run_usage u ON u.job_id=j.id
        WHERE j.id=${comparison.id}::uuid`;
      assert.deepEqual(await densePosition(pressureWatch), pressureStartPosition);
      const requestBytes = pressureCalls.reduce((sum, call) => sum + call.requestBytes, 0);
      const resultBytes = pressureCalls.reduce((sum, call) => sum + call.resultBytes, 0);
      const successful = pressureCalls.filter(call => !call.error).length;
      if (trace === "grouped") {
        const legacy = legacyPressure.get(offsets.length);
        assert.ok(legacy);
        assert.ok(pressureCalls.length < legacy.calls && resultBytes < legacy.resultBytes);
        assert.ok(pressureCalls.some(call => call.name === "read_comparison"));
        assert.equal(successful, pressureCalls.length);
        assert.deepEqual(outcome, [{ status: "succeeded", last_error_code: null, input_tokens: 95_500, output_tokens: 500, committed: true }]);
        assert.equal(finalizationCalls, before + 1);
        assert.equal(pressureReceipts.length, denseFacts.length);
        const expected = denseFacts.map(() => ({ status: "pending", reason: "ask_first" }));
        assert.deepEqual(await changes(), expected);
        for (const [index, receipt] of pressureReceipts.entries()) {
          assert.deepEqual(await db.call<string[]>("studio_read_knowledge_pending_quotes", {
            p_location: loc, p_app: app, p_user: actor, p_subject: subject, p_receipt: receipt,
          }), [denseFacts[index]]);
        }
        await finish(scheduled.job, true);
        assert.deepEqual(await densePosition(pressureWatch), delta.positions);
        const unchanged = await offerDue(pressureWatch);
        assert.deepEqual((await collect(unchanged.collection)).turns, []);
        await runMac(unchanged.collection);
        await finish(unchanged.job, false);
        assert.deepEqual(await claim(), []);
        assert.deepEqual(await changes(), expected);
        assert.deepEqual(await densePosition(pressureWatch), delta.positions);
        assert.equal(finalizationCalls, before + 1);
      } else {
        const code = trace === "legacy" ? "knowledge_context_limit" : "knowledge_token_limit";
        if (trace === "legacy") {
          assert.equal(pressureCalls.at(-1)?.error, code);
          legacyPressure.set(offsets.length, { calls: pressureCalls.length, resultBytes });
        }
        assert.deepEqual(outcome, [{ status: "failed", last_error_code: code,
          input_tokens: trace === "legacy" ? 95_500 : 95_501, output_tokens: 500, committed: false }]);
        assert.equal(finalizationCalls, before);
        assert.deepEqual(await changes(), []);
        await assert.rejects(() => run(scheduled.job), { code: trace === "legacy" ? code : "knowledge_watch_collection" });
        assert.equal(await queue.fail(scheduled.job.id, hostId,
          { code, message: "Synthetic dense stop", retryable: false }, scheduled.job.lease_token), "failed");
      }
      t.diagnostic(`Pressure ${trace}, ${offsets.length} user turns: ${pressureCalls.length} model calls (${successful} successful), ${pressureDeviceReads} device reads, ${requestBytes} argument bytes, ${resultBytes} result bytes.`);
    }
    assert.deepEqual(await client.$queryRaw`SELECT count(*)::int AS paid FROM studio.studio_ai_usage WHERE location_id=${loc}`, [{ paid: 0 }]);
    texts.splice(denseStart, pressureSizes.length, ...priorTexts);
    userTurns.clear();
    for (const index of savedUserTurns) userTurns.add(index);
    await writeFile(file, source());
    await client.$executeRaw`UPDATE studio.studio_knowledge_briefs SET brief='The south bed is checked before the vents open.'
      WHERE location_id=${loc}`;

    // Companion 92 stopped with the same leading assistant block on each
    // collection. Keep the 33-turn suffix and start from the saved position.
    const originalTail = texts.splice(denseStart);
    const leading = [1528, 2548].map((size, index) => {
      const facts = denseFacts.slice(index * 2, index * 2 + 2).join("\n") + "\n";
      // Paragraphs produce two hosted source pages without changing the exchange size.
      let paragraphs = 0;
      const body = turnText(denseStart + index, size).slice(facts.length)
        .replaceAll("\n", () => paragraphs++ < 4 ? "\n\n" : "\n");
      return facts + body.slice(0, size - facts.length);
    });
    const tail = Array.from({ length: 31 }, (_, index) => turnText(denseStart + index + 2, 750));
    texts.push(...leading, ...tail);
    for (const index of userTurns) if (index >= denseStart) userTurns.delete(index);
    for (let index = 2; index < 32; index += 2) userTurns.add(denseStart + index);
    await writeFile(file, source());

    const meteredRecovery = () => createConversationRecovery(recoveryDirectory, device);
    collectOnMac = createKnowledgeConversationsHandler({ ...collectorOptions, recovery: meteredRecovery() });
    const saveNarrowed = async (id: string, stopped?: string) => {
      const key = createHash("sha256").update(JSON.stringify([device, loc, id])).digest("hex");
      await writeFile(join(recoveryDirectory, key + ".json"),
        JSON.stringify({ limit: 1, ...(stopped ? { stopped, stoppedStrategy: 4 } : {}) }), { mode: 0o600 });
    };
    const leadingWatch = await seedDenseWatch(pressureStartPosition);
    const overageWatch = await seedDenseWatch(pressureStartPosition);
    const recordedWatches = {
      observed: await seedDenseWatch(pressureStartPosition), bounded: await seedDenseWatch(pressureStartPosition),
      exact: await seedDenseWatch(pressureStartPosition), excess: await seedDenseWatch(pressureStartPosition),
    };
    for (const id of Object.values(recordedWatches)) await saveNarrowed(id);
    await saveNarrowed(leadingWatch);
    await saveNarrowed(overageWatch);
    type MeteredUsage = { input: number; cached: number; output: number; requests: number };
    let baselineUsage: MeteredUsage | undefined;
    let leadingDigest: string | undefined;
    for (const trace of ["baseline", "grouped", "overage", "observed", "bounded", "exact", "excess"] as const) {
      const id = trace === "overage" ? overageWatch : trace === "baseline" || trace === "grouped" ? leadingWatch : recordedWatches[trace];
      // The serialized fixture can outlast the synthetic device's 90-second heartbeat window.
      await heartbeat({ ...report, version: "studio-companion-87" });
      const pass = await offerDue(id);
      assert.deepEqual(pass.collection.payload.positions, pressureStartPosition);
      assert.equal((await meteredRecovery().collection(pass.collection))?.limit, 1);
      const delta = await collect(pass.collection);
      assert.deepEqual(delta.turns.map(turn => [turn.role, Buffer.byteLength(turn.text)]),
        [["assistant", 1528], ["assistant", 2548]]);
      assert.deepEqual(delta.turns.map(turn => turn.text), leading);
      assert.equal(delta.positions[conversation], Buffer.byteLength(source(denseStart + 2)));
      assert.equal(delta.more, true);
      const digest = createHash("sha256").update(JSON.stringify(delta.turns)).digest("hex");
      if (leadingDigest) assert.equal(digest, leadingDigest);
      leadingDigest = digest;
      await runMac(pass.collection);
      compareOnMac = makeAgent(trace === "baseline" ? undefined : meteredRecovery(), trace === "baseline" ? 92 : ["grouped", "overage", "observed"].includes(trace) ? 93 : false);
      cumulativeUsage = undefined;
      cumulativeDeviceCalls = [];
      denseExpected = expectSource(delta, pressureStartPosition[conversation]);
      cumulativeTrace = trace;
      const before = finalizationCalls;
      const agent = await compare(pass.job, pass.collection);
      cumulativeTrace = undefined;
      const usage = cumulativeUsage as MeteredUsage | undefined;
      assert.ok(usage);
      const total = usage.input + usage.output;
      if (trace === "baseline") assert.deepEqual(Object.fromEntries(
        ["read_thread", "list_outline", "search_knowledge", "read_section"].map(tool =>
          [tool, cumulativeDeviceCalls.filter(name => name === tool).length])),
        { read_thread: 2, list_outline: 4, search_knowledge: 28, read_section: 10 });
      t.diagnostic(`Cumulative ${trace}: ${usage.requests} requests, ${usage.input} input, ${usage.cached} cached subset, ${usage.output} output, ${total} total.`);
      const changes = () => client.$queryRaw`
        SELECT idempotency_key AS receipt,status,kind,result->>'reason' AS reason FROM studio.studio_knowledge_changes
        WHERE location_id=${loc} AND receipt->>'conversationWatchId'=${id} ORDER BY idempotency_key`;
      if (trace === "observed" || trace === "exact" || trace === "excess") {
        assert.deepEqual(Object.fromEntries(["read_thread", "list_outline", "search_knowledge", "read_section"].map(tool =>
          [tool, cumulativeDeviceCalls.filter(name => name === tool).length])),
        { read_thread: 2, list_outline: 3, search_knowledge: 14, read_section: 28 });
        assert.equal(usage.requests, trace === "observed" ? 13 : 4);
      }
      if (trace === "bounded") {
        assert.ok(cumulativeDeviceCalls.length < 47);
        assert.ok(!cumulativeDeviceCalls.includes("propose_change"));
      }
      const accepted = trace === "grouped" || trace === "exact";
      const errorCode = trace === "bounded" ? "knowledge_context_limit" : "knowledge_token_limit";
      assert.deepEqual(await densePosition(id), pressureStartPosition);
      assert.deepEqual(await client.$queryRaw`
        SELECT j.status,j.last_error_code,i.final_request IS NOT NULL AS finalized,
          u.input_tokens,u.cached_tokens,u.output_tokens,u.completion_hash IS NOT NULL AS committed
        FROM studio.studio_jobs j JOIN studio.studio_knowledge_run_usage u ON u.job_id=j.id
        JOIN studio.studio_knowledge_agent_intakes i ON i.job_id=j.id WHERE j.id=${agent.id}::uuid`, [{
        status: accepted ? "succeeded" : "failed", last_error_code: accepted ? null : errorCode,
        finalized: accepted, committed: accepted, input_tokens: usage.input, cached_tokens: usage.cached, output_tokens: usage.output,
      }]);
      assert.equal(finalizationCalls, before + Number(accepted));
      if (trace === "observed") {
        assert.equal(cumulativeDeviceCalls.length, 47);
        assert.equal(total, 183_463);
        assert.deepEqual(await client.$queryRaw`
          SELECT provider,model,failed_token_debit FROM studio.studio_knowledge_run_usage WHERE job_id=${agent.id}::uuid`,
        [{ provider: "codex", model: null, failed_token_debit: 12_000_000 }]);
      }
      if (accepted) {
        assert.ok(baselineUsage);
        if (trace === "grouped") {
          assert.ok(total < 96_000 && total < (baselineUsage.input + baselineUsage.output) * 0.75);
          assert.ok(usage.requests >= 8 && usage.requests < baselineUsage.requests);
        } else assert.equal(total, 96_000);
        const pending = cumulativeReceipts.map((receipt, index) => ({
          receipt, status: "pending", kind: index < 2 ? "revise" : "add", reason: "ask_first",
        }));
        assert.deepEqual(await changes(), [...pending].sort((a, b) => a.receipt.localeCompare(b.receipt)));
        for (const [index, receipt] of cumulativeReceipts.entries()) {
          const quotes = await db.call<string[]>("studio_read_knowledge_pending_quotes", {
            p_location: loc, p_app: app, p_user: actor, p_subject: subject, p_receipt: receipt,
          });
          assert.deepEqual(quotes, [denseFacts[index]]);
        }
        await finish(pass.job, true, true);
        assert.deepEqual(await densePosition(id), delta.positions);
        // A restarted collector must continue from the committed cursor
        // through the still-present suffix without re-reading the opening pair.
        collectOnMac = createKnowledgeConversationsHandler({ ...collectorOptions, recovery: meteredRecovery() });
        let position = delta.positions;
        let remaining = true;
        const coveredTail: string[] = [];
        for (let limit = 2; remaining; limit *= 2) {
          await heartbeat({ ...report, version: "studio-companion-87" });
          const continuation = await start(true, id);
          assert.deepEqual(continuation.collection.payload.positions, position);
          assert.equal((await meteredRecovery().collection(continuation.collection))?.limit, limit);
          const next = await collect(continuation.collection);
          assert.ok(next.turns.length);
          coveredTail.push(...next.turns.map(turn => turn.text));
          await runMac(continuation.collection);
          denseExpected = expectSource(next, position[conversation]);
          cumulativeTrace = "remainder";
          await compare(continuation.job, continuation.collection);
          cumulativeTrace = undefined;
          remaining = next.more === true;
          await finish(continuation.job, true, remaining);
          position = next.positions;
          assert.deepEqual(await densePosition(id), position);
        }
        assert.deepEqual(coveredTail, tail);
        const unchanged = await offerDue(id);
        assert.deepEqual((await collect(unchanged.collection)).turns, []);
        await runMac(unchanged.collection);
        await finish(unchanged.job, false);
        assert.deepEqual(await claim(), []);
        assert.deepEqual(await densePosition(id), position);
        assert.deepEqual(await changes(), [...pending].sort((a, b) => a.receipt.localeCompare(b.receipt)));
      } else {
        if (trace !== "bounded") assert.ok(total > 96_000 && total - usage.cached < 96_000, "Cached input is part of the refusal");
        else assert.ok(total < 96_000, "The cumulative guard must work before native overage");
        assert.deepEqual(await changes(), []);
        const watchError = trace === "bounded" ? errorCode : "knowledge_watch_collection";
        await assert.rejects(() => run(pass.job), { code: watchError });
        assert.equal(await queue.fail(pass.job.id, hostId,
          { code: watchError, message: "Synthetic comparison refusal", retryable: false }, pass.job.lease_token), "failed");
        if (trace === "baseline") {
          baselineUsage = usage;
          // Recreate the prior version's stopped receipt on this disposable Mac.
          await saveNarrowed(id, digest);
          await saveNarrowed(overageWatch, digest);
        } else {
          collectOnMac = createKnowledgeConversationsHandler({ ...collectorOptions, recovery: meteredRecovery() });
          const blocked = await offerDue(id);
          await assert.rejects(() => collect(blocked.collection), {
            code: "knowledge_context_limit", message: /same whole exchange/,
          });
          await runMac(blocked.collection);
          await assert.rejects(() => run(blocked.job), { code: "knowledge_context_limit" });
          assert.equal(await queue.fail(blocked.job.id, hostId,
            { code: "knowledge_context_limit", message: "Synthetic unchanged native overage", retryable: false },
            blocked.job.lease_token), "failed");
          assert.deepEqual(await densePosition(id), pressureStartPosition);
          assert.deepEqual(await changes(), []);
          assert.deepEqual(await claim(), []);
        }
      }
    }
    // Retiring a token must close the work it leaves behind. Reproduce both
    // a final wait and a change of device readiness without calling a model.
    await heartbeat({ ...report, version: "studio-companion-107" });
    const waitingWatch = await seedDenseWatch();
    const waitingParent = await scheduledCheck(false, waitingWatch);
    await assert.rejects(() => run(waitingParent), waiting);
    const childState = (id: string) => client.$queryRaw`
      SELECT j.status,j.attempts,j.last_error_code,
        ARRAY(SELECT e.event FROM studio.studio_job_events e WHERE e.job_id=j.id ORDER BY e.id) AS events
      FROM studio.studio_jobs j WHERE j.location_id=${loc} AND j.kind='studio.knowledge_repository'
        AND j.payload->>'watchId'=${id}`;
    const untouched = [{ status: "queued", attempts: 0, last_error_code: null, events: ["queued"] }];
    const closed = [{ status: "cancelled", attempts: 0, last_error_code: "knowledge_watch_superseded", events: ["queued", "cancelled"] }];
    const otherWatch = await seedDenseWatch();
    const otherParent = await scheduledCheck(false, otherWatch);
    await assert.rejects(() => run(otherParent), waiting);
    assert.deepEqual(await childState(waitingWatch), untouched);
    const endWait = { ...waitingParent, attempts: waitingParent.max_attempts };
    assert.equal((await run(endWait)).accepted, true);
    assert.equal(await queue.complete(waitingParent.id, hostId, {}, waitingParent.lease_token), true);
    assert.deepEqual(await run(endWait), { obsolete: true });
    assert.deepEqual(await childState(waitingWatch), closed);
    assert.deepEqual(await childState(otherWatch), untouched);
    await heartbeat({ ...report, knowledgeConversationCheckouts: ["/fixture/other"] });
    await assert.rejects(() => run(otherParent), { code: "knowledge_watch_mac_unavailable" });
    assert.equal(await queue.fail(otherParent.id, hostId,
      { code: "knowledge_watch_mac_unavailable", message: "Mac unavailable", retryable: false }, otherParent.lease_token), "failed");
    assert.deepEqual(await childState(otherWatch), closed);
    await heartbeat({ ...report, version: "studio-companion-107" });
    assert.deepEqual(await claim(), []);
    for (const id of [waitingWatch, otherWatch]) assert.deepEqual(await densePosition(id), last.positions);
    const leasedWatch = await seedDenseWatch();
    const leasedChild = await start(false, leasedWatch);
    assert.equal((await run({ ...leasedChild.job, attempts: leasedChild.job.max_attempts })).accepted, true);
    assert.equal(await queue.complete(leasedChild.job.id, hostId, {}, leasedChild.job.lease_token), true);
    assert.deepEqual(await childState(leasedWatch), [
      { status: "running", attempts: 1, last_error_code: null, events: ["queued", "started"] },
    ]);
    assert.equal(await macQueue.extend(leasedChild.collection.id, workerId, 90, leasedChild.collection.lease_token), false);
    assert.deepEqual(await densePosition(leasedWatch), last.positions);
    // Expire only this synthetic lease before the fixture requests the next heavy slot.
    await client.$executeRaw`UPDATE studio.studio_jobs SET lease_expires_at='2000-01-01' WHERE id=${leasedChild.collection.id}::uuid`;
    t.diagnostic("Closed only unclaimed children of retired watch tokens. No duplicate event, claim, model call or cursor change.");
    assert.deepEqual(await client.$queryRaw`SELECT count(*)::int AS paid FROM studio.studio_ai_usage WHERE location_id=${loc}`, [{ paid: 0 }]);
    texts.splice(denseStart, 33, ...originalTail);
    userTurns.clear();
    for (const index of savedUserTurns) userTurns.add(index);
    await writeFile(file, source());

    collectOnMac = ordinaryCollector;
    compareOnMac = makeAgent();

    await client.$executeRaw`DELETE FROM studio.studio_knowledge_agent_locations WHERE location_id=${loc}`;
    const disabled = await scheduledCheck();
    await assert.rejects(() => run(disabled), /The Knowledge agent is disabled for this Location/);
    assert.equal((await collectionRows()).length, checks.length + 1);
    assert.equal(await queue.fail(disabled.id, hostId,
      { code: "knowledge_watch_collection", message: "Agent disabled", retryable: false }, disabled.lease_token), "failed");
    await client.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${loc})`;

    texts.splice(texts.length - 1, 1, turnText(texts.length - 1, 700));
    await writeFile(file, source());
    const revoked = await start();
    await runMac(revoked.collection);
    revokeDuringComparison = true;
    const active = await compare(revoked.job, revoked.collection);
    assert.deepEqual(await client.$queryRaw`
      SELECT status,result FROM studio.studio_jobs WHERE id=${active.id}::uuid`, [{ status: "cancelled", result: null }]);
    assert.deepEqual(await run(revoked.job), { obsolete: true });
    assert.deepEqual((await watchState()).state.frontier?.[0], last.positions);
    assert.equal((await agentRows()).length, compared.length + 5);
  } finally {
    await client.$disconnect();
    await rm(home, { recursive: true, force: true });
  }
});
