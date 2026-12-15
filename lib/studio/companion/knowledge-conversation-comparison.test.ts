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
