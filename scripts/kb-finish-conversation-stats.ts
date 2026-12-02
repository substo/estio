// Read-only local run of the conversation collector. Writes per-agent counts only, never transcript content.
// Usage: npx tsx scripts/kb-finish-conversation-stats.ts /path/to/checkout [output.json]
import { writeFile } from "node:fs/promises";
import { collectKnowledgeConversations, knowledgeT3ConversationCapability } from "../lib/studio/companion/knowledge-conversations";
import { CONVERSATION_AGENTS, type ConversationAgent, type ConversationBatch } from "../lib/studio/knowledge-conversations-policy";

const [repoPath, output = "coverage/kb-finish/stats.json"] = process.argv.slice(2);
if (!repoPath) throw new Error("Pass the allowlisted checkout path.");

async function measure(agent: ConversationAgent) {
  let positions: ConversationBatch["positions"] = {};
  let progress: ConversationBatch["progress"];
  const stat = { turns: 0, bytes: 0, redactions: 0, batches: 0, roles: { user: 0, assistant: 0, tool: 0 }, subAgentTurns: 0, conversations: new Set<string>(), t3: undefined as string | undefined };
  for (let guard = 0; guard < 5000; guard++) {
    const batch = await collectKnowledgeConversations({ repoPath, agents: [agent], since: "1970-01-01T00:00:00.000Z", positions, progress }, {});
    stat.batches++;
    stat.redactions += batch.redactions;
    stat.t3 = batch.t3 ?? stat.t3;
    for (const turn of batch.turns) {
      stat.turns++;
      stat.bytes += Buffer.byteLength(turn.text);
      stat.roles[turn.role]++;
      stat.conversations.add(turn.conversation);
      if (/^\[Sub-agent /.test(turn.text)) stat.subAgentTurns++;
    }
    positions = { ...positions, ...batch.positions };
    progress = batch.progress;
    if (!batch.more) break;
  }
  const { conversations, ...rest } = stat;
  return { ...rest, conversations: conversations.size };
}

async function main() {
  const stats: Record<string, unknown> = { generatedAt: new Date().toISOString(), checkout: repoPath.split("/").pop(), t3Capability: await knowledgeT3ConversationCapability() };
  for (const agent of CONVERSATION_AGENTS) stats[agent] = await measure(agent);
  await writeFile(output, JSON.stringify(stats, null, 2) + "\n");
  console.log(JSON.stringify(stats, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
