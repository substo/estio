/**
 * Dry run for the Knowledge conversation source. Reads an allowlisted checkout's Claude Code, Codex and T3 Code history on this Mac and prints
 * only counts: turns, bytes, conversations, exchanges and the estimated model calls and payload tokens of a full backfill, before and after the lean sources.
 * It never prints, stores or sends message text.
 *
 *   npx tsx scripts/knowledge-conversation-stats.ts /path/to/checkout [/path/to/another] [--days 90]
 */
import { realpath } from "node:fs/promises";
import { CONVERSATION_AGENTS } from "../lib/studio/knowledge-conversations-policy";
import { measureKnowledgeConversations, type ConversationStats } from "../lib/studio/companion/knowledge-conversations";
import { knowledgeExtractionSpecFor } from "../lib/studio/worker/knowledge-extract";

const args = process.argv.slice(2);
const daysAt = args.indexOf("--days");
const days = daysAt >= 0 ? Number(args.splice(daysAt, 2)[1]) : null;
if (!args.length || (days !== null && !(days > 0))) { console.error("Usage: knowledge-conversation-stats.ts <checkout> [<checkout>…] [--days N]"); process.exit(2); }
const since = new Date(days ? Date.now() - days * 86_400_000 : 0).toISOString();

const spec = knowledgeExtractionSpecFor({ mode: "outline", curationVersion: 1, evidenceVersion: 2, knowledgeConversationsVersion: 1 });
const promptBytes = Buffer.byteLength(String(spec.instructions)) + Buffer.byteLength(JSON.stringify(spec.schema));
const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)} KB`;

async function main() {
const total: ConversationStats = { agents: {}, before: { conversations: 0, modelCalls: 0, payloadTokens: 0 },
  after: { conversations: 0, exchanges: 0, records: 0, modelCalls: 0, payloadTokens: 0, largestRecordTokens: 0, oversizedExchanges: 0 }, promptTokensPerCall: Math.ceil(promptBytes / 4) };
for (const path of args) {
  const stats = await measureKnowledgeConversations({ repoPath: await realpath(path), agents: [...CONVERSATION_AGENTS], since, promptBytes });
  for (const [agent, row] of Object.entries(stats.agents)) {
    const sum = (total.agents[agent] ??= JSON.parse(JSON.stringify({ ...row, source: { turns: 0, bytes: 0 }, before: { turns: 0, bytes: 0 }, duplicates: { turns: 0, bytes: 0 },
      afterDuplicates: { turns: 0, bytes: 0 }, lowValueDropped: { turns: 0, bytes: 0 }, after: { turns: 0, bytes: 0, exchanges: 0, conversations: 0, oversizedExchanges: 0 } })));
    for (const key of ["source", "before", "duplicates", "afterDuplicates", "lowValueDropped"] as const) { sum[key].turns += row[key].turns; sum[key].bytes += row[key].bytes; }
    for (const key of ["turns", "bytes", "exchanges", "conversations", "oversizedExchanges"] as const) sum.after[key] += row.after[key];
  }
  total.before.conversations += stats.before.conversations; total.before.modelCalls += stats.before.modelCalls; total.before.payloadTokens += stats.before.payloadTokens;
  for (const key of ["conversations", "exchanges", "records", "modelCalls", "payloadTokens", "oversizedExchanges"] as const) total.after[key] += stats.after[key];
  total.after.largestRecordTokens = Math.max(total.after.largestRecordTokens, stats.after.largestRecordTokens);
}
console.log(`Window: ${days ? `last ${days} days` : "everything"}. Checkouts: ${args.length}. Prompt overhead per call: about ${total.promptTokensPerCall} tokens.`);
for (const [agent, row] of Object.entries(total.agents)) {
  console.log(`\n${agent}`);
  console.log(`  source turns           ${row.source.turns} (${kb(row.source.bytes)})`);
  console.log(`  previous pipeline      ${row.before.turns} turns (${kb(row.before.bytes)}) after redaction and the 2,000-character cut`);
  console.log(`  duplicates skipped     ${row.duplicates.turns} turns (${kb(row.duplicates.bytes)}) already read through T3 Code`);
  console.log(`  after duplicates       ${row.afterDuplicates.turns} turns (${kb(row.afterDuplicates.bytes)}), nothing cut`);
  console.log(`  empty messages dropped ${row.lowValueDropped.turns} turns (${kb(row.lowValueDropped.bytes)})`);
  console.log(`  final                  ${row.after.turns} turns (${kb(row.after.bytes)}) in ${row.after.exchanges} exchanges, ${row.after.conversations} conversations; ${row.after.oversizedExchanges} exchanges too large to store whole`);
}
console.log(`\nFull backfill, estimated model calls and payload tokens (bytes/4 plus prompt overhead per call)`);
console.log(`  before  ${total.before.conversations} conversations, ${total.before.modelCalls} calls, ${total.before.payloadTokens} tokens`);
console.log(`  after   ${total.after.conversations} conversations, ${total.after.exchanges} exchanges, ${total.after.records} records, ${total.after.modelCalls} calls, ${total.after.payloadTokens} tokens (largest record ${total.after.largestRecordTokens} tokens)`);
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Failed"); process.exit(1); });
