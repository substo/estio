import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { knowledgeAgentMcpTools, knowledgeAgentToolsFor, knowledgeAgentTools, type KnowledgeAgentTool } from "./tools";

type Dispatch = (name: KnowledgeAgentTool, input: unknown) => Promise<Record<string, unknown>>;

export async function withKnowledgeAgentMcp<T>(dispatch: Dispatch, run: (connection: { command: string; args: string[] }) => Promise<T>, names = knowledgeAgentToolsFor(false)): Promise<T> {
  // The shim carries only a private Unix socket path. The device and run credentials stay in this process.
  const root = await mkdtemp(join(tmpdir(), "kb-"));
  const path = join(root, "rpc");
  const sockets = new Set<Socket>();
  let budget = 60;
  let responseBytes = 0;
  const readBudget = names.includes("read_thread") ? 400_000 : 100_000;
  let pending = Promise.resolve();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => sockets.delete(socket));
    const input = createInterface({ input: socket, crlfDelay: Infinity });
    input.on("line", line => {
      if (Buffer.byteLength(line) > 24_000 || budget-- <= 0) { socket.destroy(); return; }
      pending = pending.then(async () => {
        if (socket.destroyed) return;
        const reply = await mcpReply(line, names, async (name, args) => {
          const reading = name !== "propose_change" && name !== "complete_intake" && name !== "link";
          if (reading && responseBytes >= readBudget) return { error: "budget_exhausted", message: "The read budget is exhausted. Report remaining coverage." };
          const result = await dispatch(name, args);
          if (reading) responseBytes += Buffer.byteLength(JSON.stringify(result));
          return result;
        });
        if (reply) socket.write(JSON.stringify(reply) + "\n");
      }).catch(() => { socket.destroy(); });
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    return await run({ command: process.execPath, args: ["-e",
      'const s=require("node:net").connect(process.argv[1]);s.on("error",()=>process.exit(1));process.stdin.pipe(s);s.pipe(process.stdout);', path] });
  } finally {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    await pending;
    await rm(root, { force: true, recursive: true });
  }
}

const rpc = z.object({ jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.record(z.unknown()).optional() });
export async function mcpReply(line: string, names: KnowledgeAgentTool[], dispatch: Dispatch) {
  const request = rpc.safeParse(JSON.parse(line));
  if (!request.success) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } };
  const { id, method, params } = request.data;
  if (id === undefined) return;
  const envelope = { jsonrpc: "2.0", id };
  if (method === "initialize") return { ...envelope, result: {
    protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(String(params?.protocolVersion))
      ? params?.protocolVersion : "2025-11-25",
    capabilities: { tools: {} }, serverInfo: { name: "knowledge", version: "1" },
  } };
  if (method === "ping") return { ...envelope, result: {} };
  if (method === "tools/list") return { ...envelope, result: { tools: knowledgeAgentMcpTools.filter(tool => names.includes(tool.name)) } };
  if (method !== "tools/call") return { ...envelope, error: { code: -32601, message: "Method unavailable" } };
  const name = params?.name as KnowledgeAgentTool;
  const parsed = names.includes(name) ? knowledgeAgentTools[name].input.safeParse(params?.arguments ?? {}) : null;
  let result: Record<string, unknown>;
  if (!parsed) result = { error: "unknown_tool", message: "Use a tool listed by this server." };
  else if (!parsed.success) result = { error: "invalid_input", message: parsed.error.issues.map(issue => issue.path.join(".") + ": " + issue.code).join("; ") };
  else {
    try { result = await dispatch(name, parsed.data); }
    catch { result = { error: "unavailable", message: "Studio could not process this call. Retry within this run." }; }
  }
  return { ...envelope, result: { isError: Boolean(result.error), content: [{ type: "text", text: JSON.stringify(result) }] } };
}
