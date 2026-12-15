import assert from "node:assert/strict";
import { test } from "node:test";
import { conversationComparison } from "./knowledge-conversation-comparison";

const partId = "00000000-0000-4000-8000-000000000001";
const targetId = "00000000-0000-4000-8000-000000000002";
const receipt = { processedPartIds: [partId], proposalIds: [], skipReason: "No new facts." };
const source = { parts: [{ partId, text: 'Escaped text: "🌱"\\\n' }], coverage: "complete", nextCursor: null };

test("a smaller search recovers from a large page and leaves room for the coverage receipt", async () => {
  const meter = conversationComparison(8_400, () => 10_000);
  await meter.invoke("read_thread", {}, async () => source);
  const hits = Array.from({ length: 6 }, (_, index) => ({
    id: `hit-${index}`, revision: 1, topicId: targetId, snippet: '"🌱\\'.repeat(65),
  }));
  const search = async (_tool: string, input: unknown) => {
    const { limit } = input as { limit: number };
    return { items: hits.slice(0, limit), nextCursor: "search-next", coverage: "partial" };
  };
  const page = await meter.invoke("search_knowledge", { query: "orchard", limit: 15 }, search);
  assert.equal(page.error, "knowledge_context_limit");
  assert.match(String(page.message), /smaller limit/);
  const smaller = await meter.invoke("search_knowledge", { query: "orchard", limit: 1 }, search);
  assert.equal(smaller.error, undefined);
  assert.equal(smaller.nextCursor, "search-next");
  assert.equal(smaller.coverage, "partial");
  assert.equal(meter.blocker, undefined);
  const completed = await meter.invoke("complete_intake", receipt, async () => ({ completionPending: true }));
  assert.equal(completed.completionPending, true);
});

test("an undelivered full passage cannot authorize a change or completion", async () => {
  const meter = conversationComparison(9_000, () => 10_000);
  const premature = await meter.invoke("search_knowledge", { query: "orchard" }, async () => assert.fail("Search dispatched before source"));
  assert.equal(premature.error, "incomplete_coverage");
  await meter.invoke("read_thread", {}, async () => source);
  const section = async () => ({ id: targetId, revision: 1, text: '"🌱\\'.repeat(600) });
  const denied = await meter.invoke("read_section", { id: targetId }, section);
  assert.equal(denied.error, "knowledge_context_limit");
  await meter.invoke("read_section", { id: targetId, level: "headline" }, async () => ({ revision: 1, text: "Orchard facts." }));
  const proposal = await meter.invoke("propose_change", {
    requestKey: "restore-orchard", operation: "corroborate", targetTopicId: targetId,
    targetIds: [targetId], baseVersions: { [targetId]: 1 },
    evidenceRefs: [{ chunkId: partId, quote: 'Escaped text: "🌱"' }], reason: "Confirm the current conditions.",
  }, async () => assert.fail("An undelivered full passage authorized a proposal"));
  assert.equal(proposal.error, "stale_revision");
  const early = await meter.invoke("complete_intake", receipt, async () => assert.fail("An incomplete comparison staged coverage"));
  assert.equal(early.error, "knowledge_context_limit");
});

test("a repeated read checks the device and reports revoked access", async () => {
  const meter = conversationComparison(14_000, () => 10_000);
  assert.deepEqual((await meter.invoke("read_thread", {}, async () => source)).parts, source.parts);
  const response = { id: targetId, revision: 1, text: source.parts[0].text };
  const input = { id: targetId };
  assert.equal((await meter.invoke("read_section", input, async () => response)).text, response.text);
  assert.equal((await meter.invoke("read_section", input, async () => response)).previouslyShown, true);
  assert.equal((await meter.invoke("read_section", input, async () => ({ error: "denied_scope" }))).error, "denied_scope");
});

test("early refusal charges the entire received batch including unserved cursors", async () => {
  const meter = conversationComparison(48_000, () => 60_000, true);
  const before = await meter.invoke("read_thread", {}, async () => source);
  const batch = { reads: Array.from({ length: 4 }, (_, i) =>
    ({ tool: "search_knowledge", input: { query: "fruit" + i, cursor: "q".repeat(2048) } })) };
  let calls = 0;
  const failed = await meter.invoke("read_comparison", batch, async () => {
    calls++;
    return { error: "denied_scope" };
  });
  assert.equal(calls, 1);
  assert.equal(failed.error, "denied_scope");
  const remaining = (result: Record<string, unknown>) => (result.runBudgetRemaining as { contextBytes: number }).contextBytes;
  const charged = remaining(before) - remaining(failed);
  assert.ok(charged >= Buffer.byteLength(JSON.stringify(batch)) + Buffer.byteLength(JSON.stringify(failed)));
  const finish = await meter.invoke("complete_intake", receipt, async () => assert.fail("Unserved reads allowed completion"));
  assert.equal(finish.error, "incomplete_coverage");
});

test("a batch preserves full evidence, refuses unserved reads and charges one model envelope", async () => {
  const reads = [{ tool: "search_knowledge", input: { query: "orchard", limit: 2 } },
    { tool: "read_section", input: { id: targetId, revision: 1 } },
    { tool: "search_knowledge", input: { query: "soil", limit: 2 } }] as const;
  const passage = { id: targetId, revision: 1, text: source.parts[0].text, evidenceRefs: [{ evidenceId: partId }] };
  const dispatch = async (tool: string) => tool === "read_section" ? passage : { items: [] };
  const grouped = conversationComparison(15_000, () => 10_000);
  const separate = conversationComparison(15_000, () => 10_000);
  const early = await conversationComparison(15_000, () => 10_000)
    .invoke("read_comparison", { reads }, async () => assert.fail("Search dispatched before source"));
  assert.equal(early.error, "incomplete_coverage");
  await grouped.invoke("read_thread", {}, async () => source);
  await separate.invoke("read_thread", {}, async () => source);
  const result = await grouped.invoke("read_comparison", { reads }, dispatch);
  assert.deepEqual((result.results as object[])[1], passage);
  const stale = await grouped.invoke("propose_change", {
    requestKey: "restore-orchard", operation: "corroborate", targetTopicId: targetId,
    targetIds: [targetId], baseVersions: { [targetId]: 2 },
    evidenceRefs: [{ chunkId: partId, quote: 'Escaped text: "🌱"' }], reason: "Confirm the current conditions.",
  }, async () => assert.fail("A stale proposal reached the device"));
  assert.equal(stale.error, "stale_revision");
  let individual;
  for (const read of reads) individual = await separate.invoke(read.tool, read.input, dispatch);
  assert.ok((result.runBudgetRemaining as { contextBytes: number }).contextBytes >
    (individual?.runBudgetRemaining as { contextBytes: number }).contextBytes);

  const failed = await grouped.invoke("read_comparison", { reads: reads.slice(1) }, async tool => {
    assert.equal(tool, "read_section");
    return { error: "denied_scope", message: "Access changed." };
  });
  assert.deepEqual(failed.results, [{ error: "denied_scope", message: "Access changed." }]);
  const stage = async () => ({ completionPending: true });
  assert.equal(grouped.blocker, undefined, "Revoked access is not a context limit");
  assert.equal((await grouped.invoke("complete_intake", receipt, stage)).error, "incomplete_coverage");
  await grouped.invoke("read_section", reads[1].input, dispatch);
  assert.equal((await grouped.invoke("complete_intake", receipt, stage)).error, "incomplete_coverage");
  await grouped.invoke("search_knowledge", reads[2].input, dispatch);
  assert.equal((await grouped.invoke("complete_intake", receipt, stage)).completionPending, true);
});

test("insufficient allowance stops dispatch before a source page can be recorded", async () => {
  const meter = conversationComparison(6_750, () => 10_000);
  const page = await meter.invoke("read_thread", {}, async () => assert.fail("A page was requested without capacity"));
  assert.equal(page.error, "knowledge_context_limit");
  assert.match(meter.blocker ?? "", /read_thread/);
  const finish = await meter.invoke("complete_intake", receipt, async () => assert.fail("An unread source staged coverage"));
  assert.equal(finish.error, "incomplete_coverage");
});

test("coverage accepts only delivered parts and proposal receipts", async () => {
  const meter = conversationComparison(14_000, () => 10_000);
  const otherPartId = "00000000-0000-4000-8000-000000000003";
  await meter.invoke("read_thread", {}, async () => ({
    ...source, parts: [...source.parts, { partId: otherPartId, text: "One more observation." }],
  }));
  const proposalId = "00000000-0000-4000-8000-000000000004";
  await meter.invoke("propose_change", {
    requestKey: "restore-orchard", operation: "insert", targetTopicId: targetId,
    text: "The orchard is open.", reason: "Record the current conditions.",
    evidenceRefs: [{ chunkId: partId, quote: 'Escaped text: "🌱"' }],
  }, async () => ({ proposalId }));
  const input = { processedPartIds: [otherPartId, partId], proposalIds: [proposalId] };
  for (const invalid of [
    input,
    { ...input, proposalIds: [proposalId, proposalId], skipReason: "No further changes." },
    { ...input, proposalIds: [targetId], skipReason: "No further changes." },
    { ...input, processedPartIds: [partId, partId], skipReason: "No further changes." },
  ]) {
    assert.equal((await meter.invoke("complete_intake", invalid, async () => assert.fail("Invalid receipt was staged"))).error,
      "incomplete_coverage");
  }
  const completed = await meter.invoke("complete_intake", {
    ...input, skipReasons: { [otherPartId]: "No further changes." },
  }, async () => ({ completionPending: true }));
  assert.equal(completed.completionPending, true);
});

test("outline compression preserves each complete name and revision", async () => {
  const meter = conversationComparison(15_000, () => 10_000);
  await meter.invoke("read_thread", {}, async () => source);
  const root = { id: targetId, name: "Orchard", version: 1 };
  const names = ["North bed", "South bed", "West bed"].map(bed => `Growing season ventilation inspection: ${bed}`);
  const update = async () => ({
    rootId: root.id, items: [root, ...names.map((name, index) => ({
      id: `topic-${index}`, name, version: 2, parent_id: root.id,
    }))],
  });
  const result = await meter.invoke("list_outline", {}, update);
  const topics = result.items as Array<{ name?: string; nameSuffix?: string; version: number }>;
  assert.deepEqual(topics.slice(1).map(item => item.name ?? String(result.namePrefix) + item.nameSuffix), names);
  assert.deepEqual(topics.map(item => item.version), [1, 2, 2, 2]);
  const repeat = await meter.invoke("list_outline", {}, update);
  assert.ok((repeat.items as Array<{ previouslyShown?: boolean }>).every(item => item.previouslyShown));
});

test("the scheduled contract retries incomplete reads and stages only validated proposals", async () => {
  const meter = conversationComparison(40_000, () => 60_000, true);
  const secondPart = "00000000-0000-4000-8000-000000000003";
  const firstReceipt = "00000000-0000-4000-8000-000000000004";
  const secondReceipt = "00000000-0000-4000-8000-000000000005";
  const opened = await meter.invoke("open_comparison", {}, async (tool, input) => {
    if (tool === "list_outline") return { error: "unavailable" };
    assert.equal(tool, "read_thread");
    return (input as { cursor?: string }).cursor
      ? { ...source, parts: [{ partId: secondPart, text: "Assistant: The orchard is open." }] }
      : { ...source, nextCursor: "source-next", coverage: "partial" };
  });
  assert.equal(opened.sourceComplete, true);
  assert.equal((opened.pages as object[]).length, 2);
  assert.equal(opened.error, "unavailable");
  const coverage = { processedPartIds: [partId, secondPart], skipReason: "No further observations." };
  const finish = { changes: [], coverage };
  const forbidden = async () => assert.fail("Unresolved reads allowed completion");
  assert.equal((await meter.invoke("stage_comparison", finish, forbidden)).error, "incomplete_coverage");

  const section = { tool: "read_section", input: { id: targetId, revision: 1 } };
  const search = { tool: "search_knowledge", input: { query: "orchard" } };
  const partial = await meter.invoke("read_comparison_context", {
    reads: [{ tool: "list_outline", input: { depth: 1 } }, section, search],
  }, async tool => {
    if (tool === "list_outline") return { items: [] };
    assert.equal(tool, "read_section");
    return { error: "stale_revision" };
  });
  assert.equal(partial.failedIndex, 1);
  await meter.invoke("read_comparison_context", { reads: [{ ...section, input: { ...section.input, revision: 2 } }] },
    async () => ({ id: targetId, revision: 2, text: "The orchard was closed." }));
  assert.equal((await meter.invoke("stage_comparison", finish, forbidden)).error, "incomplete_coverage");
  await meter.invoke("read_comparison_context", { reads: [search] }, async () => ({ items: [] }));

  const change = {
    tool: "propose_change", input: {
      requestKey: "orchard", operation: "revise", targetTopicId: targetId,
      targetIds: [targetId], baseVersions: { [targetId]: 2 }, text: "The orchard is open.",
      evidenceRefs: [{ chunkId: secondPart, quote: "The orchard is open." }], reason: "Record the current conditions.",
    },
  };
  const other = { ...change, input: { ...change.input, requestKey: "orchard-other" } };
  const rejected = await meter.invoke("stage_comparison", { changes: [change, other], coverage }, async (tool, input) => {
    assert.equal(tool, "propose_change", "An incomplete batch cannot stage coverage");
    return (input as { requestKey: string }).requestKey === "orchard" ? { proposalId: firstReceipt } : { error: "invalid_evidence" };
  });
  assert.equal(rejected.failedIndex, 1);
  assert.deepEqual(rejected.results, [{ proposalId: firstReceipt }, { error: "invalid_evidence" }]);
  const staged = await meter.invoke("stage_comparison", {
    changes: [other], coverage: { ...coverage, proposalIds: [firstReceipt] },
  }, async (tool, input) => {
    if (tool === "propose_change") return { proposalId: secondReceipt };
    assert.equal(tool, "complete_intake");
    assert.deepEqual(input, { ...coverage, proposalIds: [firstReceipt, secondReceipt] });
    return { completionPending: true };
  });
  assert.equal(staged.completionPending, true);
});

test("expanded searches deliver exact full revisions and block coverage until unserved reads are recovered", async () => {
  const meter = conversationComparison(40_000, () => 60_000, true);
  const secondId = "00000000-0000-4000-8000-000000000022";
  const thirdId = "00000000-0000-4000-8000-000000000023";
  const full = { id: targetId, revision: 1, text: "The complete accepted text.\nIt has a second line.", evidenceRefs: [partId] };
  await meter.invoke("open_comparison", {}, async tool => tool === "read_thread" ? source : { items: [] });
  const searches = [{ tool: "search_knowledge", input: { query: "orchard", limit: 3 }, includeFull: true },
    { tool: "list_outline", input: { depth: 2 } }];
  const attempted: unknown[] = [];
  const partial = await meter.invoke("read_comparison_context", { reads: searches }, async (tool, args) => {
    attempted.push([tool, args]);
    if (tool === "search_knowledge") {
      return { nextCursor: "next", items: [targetId, secondId, thirdId].map(id => ({ id, revision: 1 })) };
    }
    return (args as { id: string }).id === targetId ? full : { error: "stale_revision" };
  });
  assert.deepEqual(attempted, [
    ["search_knowledge", { query: "orchard", limit: 3 }],
    ["read_section", { id: targetId, revision: 1, asOf: undefined }],
    ["read_section", { id: secondId, revision: 1, asOf: undefined }],
  ]);
  assert.equal(partial.failedSectionId, secondId);
  const [delivered] = partial.results as { sections: unknown[]; nextCursor: string; items: { id: string }[] }[];
  assert.equal(delivered.nextCursor, "next");
  assert.deepEqual(delivered.sections, [full]);
  assert.deepEqual(delivered.items.map(hit => hit.id), [secondId, thirdId]);
  const finish = { changes: [], coverage: receipt };
  const premature = async () => assert.fail("Coverage staged with missing full revisions");
  assert.equal((await meter.invoke("stage_comparison", finish, premature)).error, "incomplete_coverage");
  const read = (id: string) => ({ tool: "read_section", input: { id, revision: 2 } });
  const readCurrent = async (_tool: string, args: unknown) => ({ ...full, ...(args as object) });
  await meter.invoke("read_comparison_context", { reads: [read(secondId), searches[1]] }, readCurrent);
  assert.equal((await meter.invoke("stage_comparison", finish, premature)).error, "incomplete_coverage");
  await meter.invoke("read_comparison_context", { reads: [read(thirdId)] }, readCurrent);
  assert.equal((await meter.invoke("stage_comparison", finish, async () => ({ completionPending: true }))).completionPending, true);
});

test("expanded searches count each hosted revision read toward the operation limit", async () => {
  const meter = conversationComparison(80_000, () => 60_000, true);
  const ids = Array.from({ length: 4 }, (_, index) => `00000000-0000-4000-8000-00000000001${index}`);
  let operations = 0;
  const dispatch = async (tool: string, input: unknown) => {
    operations++;
    if (tool === "read_thread") return source;
    if (tool === "read_section") return { ...(input as object), text: "The complete accepted text." };
    return { items: ids.map(id => ({ id, revision: 1 })) };
  };
  await meter.invoke("open_comparison", {}, dispatch);
  const args = { reads: ids.map((_, index) => ({
    tool: "search_knowledge", input: { query: `orchard ${index}`, limit: 4 }, includeFull: true,
  })) };
  for (let index = 0; index < 2; index++) {
    assert.equal((await meter.invoke("read_comparison_context", args, dispatch)).error, undefined);
  }
  assert.equal((await meter.invoke("read_comparison_context", args, dispatch)).error, "knowledge_context_limit");
  assert.equal(operations, 60);
  assert.match(meter.blocker ?? "", /device operations/);
});

test("repeated single-read requests cannot exceed the scheduled model interaction limit", async () => {
  const meter = conversationComparison(40_000, () => 60_000, true);
  await meter.invoke("open_comparison", {}, async tool => tool === "read_thread" ? source : { items: [] });
  for (let index = 0; index < 11; index++) {
    const result = await meter.invoke("read_comparison_context", {
      reads: [{ tool: "search_knowledge", input: { query: "orchard" } }],
    }, async () => ({ items: [] }));
    assert.equal(result.error, undefined);
  }
  const stopped = await meter.invoke("stage_comparison", { changes: [], coverage: receipt },
    async () => assert.fail("Coverage staged after the round-trip limit"));
  assert.equal(stopped.error, "knowledge_context_limit");
  assert.match(meter.blocker ?? "", /model tool requests/);
});
