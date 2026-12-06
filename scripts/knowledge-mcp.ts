/**
 * Read-only MCP server over stdio: approved Knowledge for coding agents in this repository.
 * It runs the same reader as Ask AI (studio.studio_knowledge_read) and the agent's read_code, so answers carry the same section ids.
 *
 * Required environment: DIRECT_URL (database), KNOWLEDGE_LOCATION_ID, KNOWLEDGE_SUBJECT_ID.
 */
import { createInterface } from "node:readline";
import { PrismaClient } from "@prisma/client";
import { mcpReply } from "../lib/studio/knowledge-agent/broker";
import { readCode } from "../lib/studio/companion/knowledge-read-code";
import type { KnowledgeAgentTool } from "../lib/studio/knowledge-agent/tools";

const { DIRECT_URL, KNOWLEDGE_LOCATION_ID: location, KNOWLEDGE_SUBJECT_ID: subject } = process.env;
if (!DIRECT_URL || !location || !subject) {
  console.error("Set DIRECT_URL, KNOWLEDGE_LOCATION_ID and KNOWLEDGE_SUBJECT_ID.");
  process.exit(1);
}
const db = new PrismaClient({ datasourceUrl: DIRECT_URL });
const names: KnowledgeAgentTool[] = ["list_outline", "search_knowledge", "read_section", "read_source_chunk", "read_code"];

async function dispatch(name: KnowledgeAgentTool, input: unknown): Promise<Record<string, unknown>> {
  if (name === "read_code") return readCode(input as Parameters<typeof readCode>[0], [process.cwd()]);
  try {
    const [row] = await db.$queryRaw<{ result: Record<string, unknown> }[]>`
      SELECT studio.studio_knowledge_read(${location}, ${subject}::uuid, ${name}, ${JSON.stringify(input)}::jsonb, 'owner') AS result`;
    return { ...row.result, citation: "Cite approved sections by their id and revision." };
  } catch (error) {
    return { error: "unavailable", message: error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "Knowledge could not be read." };
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", async line => {
  if (!line.trim()) return;
  try {
    const reply = await mcpReply(line, names, dispatch);
    if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
  } catch { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error" } }) + "\n"); }
});
lines.on("close", () => { void db.$disconnect(); });
