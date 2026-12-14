import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod/v4";
import { codingGrantRedaction, codingGrantToken, codingReaderEndpoint, codingReaderRequest, codingReaderTools } from "../lib/studio/knowledge-coding-contract";

async function readGrant(path: string | undefined) {
  if (!path || !isAbsolute(path)) return null;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.() || stat.size > 80) return null;
    const buffer = Buffer.alloc(81);
    const { bytesRead } = await file.read(buffer);
    const token = buffer.subarray(0, bytesRead).toString("utf8").trim();
    return codingGrantToken.test(token) ? token : null;
  } finally {
    await file.close();
  }
}

const errorResult = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });

async function main() {
  const endpoint = codingReaderEndpoint(process.env.KNOWLEDGE_READER_ORIGIN);
  const grantPath = process.env.KNOWLEDGE_READER_TOKEN_FILE;
  if (!endpoint || !grantPath || !isAbsolute(grantPath)) throw new Error("Missing reader settings");
  const server = new Server({ name: "estio-knowledge", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: Object.entries(codingReaderTools).map(([name, { description, input }]) => ({
      name, description, inputSchema: z.toJSONSchema(input, { io: "input" }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const input = codingReaderRequest.safeParse({ tool: params.name, input: params.arguments ?? {} });
    if (!input.success) return errorResult("Invalid Knowledge tool or arguments.");
    try {
      const token = await readGrant(grantPath);
      if (!token) return errorResult("Knowledge grant file unavailable.");
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(input.data), redirect: "error", signal: AbortSignal.timeout(15000),
      });
      if (response.status === 401) return errorResult("Knowledge grant unavailable.");
      if (response.status === 404) return errorResult("Knowledge unavailable.");
      if (!response.ok) return errorResult("Knowledge reader unavailable.");
      const result = await response.json();
      return { content: [{ type: "text", text: JSON.stringify(result).replace(codingGrantRedaction, "[redacted]") }] };
    } catch {
      return errorResult("Knowledge reader unavailable. Check the connection and grant file.");
    }
  });
  await server.connect(new StdioServerTransport());
}

main().catch(() => {
  console.error("Set the Knowledge reader origin and absolute grant file path.");
  process.exitCode = 1;
});
