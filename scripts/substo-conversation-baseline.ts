import { realpath } from "node:fs/promises";
import { z } from "zod";
import { knowledgeConversationEnds } from "../lib/studio/companion/knowledge-conversations";
import { CONVERSATION_AGENTS } from "../lib/studio/knowledge-conversations-policy";
import { configuredKnowledgeRepositories } from "../lib/studio/knowledge-watches-repository";

async function main() {
  const { repoPath, agents } = z.object({ repoPath: z.string().startsWith("/"), agents: z.array(z.enum(CONVERSATION_AGENTS)).min(1) })
    .parse(JSON.parse(process.env.STUDIO_BASELINE_TARGET ?? "{}"));
  const allowed = await Promise.all(configuredKnowledgeRepositories().map(path => realpath(path).catch(() => null)));
  if (!allowed.includes(await realpath(repoPath))) throw new Error("Checkout not allowlisted");
  process.stdout.write(JSON.stringify(await knowledgeConversationEnds(repoPath, agents)));
}

main().catch(() => {
  console.error("Could not capture conversation positions from the allowlisted checkout on this Mac.");
  process.exitCode = 1;
});
