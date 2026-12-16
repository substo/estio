import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { knowledgeAgentMcpTools, knowledgeAgentToolsFor, knowledgeAgentTools, knowledgeAgentWriteTools, type KnowledgeAgentTool } from "./tools";

const toolList = (names: KnowledgeAgentTool[]) => ({ tools: knowledgeAgentMcpTools.filter(tool => names.includes(tool.name)) });

export class KnowledgeAgentToolInventoryError extends Error {}

type Dispatch = (name: KnowledgeAgentTool, input: unknown) => Promise<Record<string, unknown>>;
type ToolRoundBudget = {
  before: (params: unknown) => Record<string, unknown> | undefined;
  after: (result: Record<string, unknown>) => Record<string, unknown> | undefined;
};

export async function withKnowledgeAgentMcp<T>(dispatch: Dispatch, run: (connection: { command: string; args: string[] }, invoke: (line: string) => ReturnType<typeof mcpReply>) => Promise<T>, names = knowledgeAgentToolsFor(false),
  onToolError?: (code: string) => void, checkBudget?: (value: string, operation: string) => Record<string, unknown> | undefined,
  remainingBudget?: () => Record<string, number>, direct = false, projectReadBudget?: number, rounds?: ToolRoundBudget): Promise<T> {
  if (!ListToolsResultSchema.safeParse(toolList(names)).success) throw new KnowledgeAgentToolInventoryError();
  let budget = 60;
  let responseBytes = 0;
  const readBudget = projectReadBudget ?? (names.includes("read_thread") ? 400_000 : 100_000);
  const takeCall = (line: string) => {
    if (Buffer.byteLength(line) <= 24_000 && budget-- > 0) return true;
    onToolError?.("transport_limit");
    return false;
  };
  const invoke = async (line: string) => mcpReply(line, names, async (name, args) => {
    if (name === "read_comparison") {
      // The outer MCP call already used one slot. Keep the existing limit on
      // underlying operations even when the model batches them.
      budget -= knowledgeAgentTools.read_comparison.input.parse(args).reads.length - 1;
      if (budget < 0) return { error: "transport_limit", message: "The read batch exceeds the remaining tool calls." };
    }
    const reading = !knowledgeAgentWriteTools.has(name);
    if (reading && responseBytes >= readBudget) return { error: "budget_exhausted", message: "The read budget is exhausted. Report remaining coverage." };
    const callLimit = checkBudget?.(JSON.stringify(args), name);
    if (callLimit) return callLimit;
    const result = await dispatch(name, args);
    if (reading) {
      const serialized = JSON.stringify(result);
      const bytes = Buffer.byteLength(serialized);
      const resultLimit = checkBudget?.(serialized, name);
      if (resultLimit) return resultLimit;
      if (responseBytes + bytes > readBudget) return {
        error: "knowledge_context_limit", message: "The complete tool result exceeds this session's context allowance.",
      };
      responseBytes += bytes;
    }
    return remainingBudget && !result.error ? { ...result, runBudgetRemaining: remainingBudget() } : result;
  }, onToolError, rounds);
  if (direct) return run({ command: "", args: [] }, async line => takeCall(line) ? invoke(line) : undefined);
  // The shim carries only a private Unix socket path. The device and run credentials stay in this process.
  const root = await mkdtemp(join(tmpdir(), "kb-"));
  const path = join(root, "rpc");
  const sockets = new Set<Socket>();
  let pending = Promise.resolve();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => sockets.delete(socket));
    const input = createInterface({ input: socket, crlfDelay: Infinity });
    input.on("line", line => {
      if (!takeCall(line)) {
        socket.destroy();
        return;
      }
      pending = pending.then(async () => {
        if (socket.destroyed) return;
        const reply = await invoke(line);
        if (reply) socket.write(JSON.stringify(reply) + "\n");
      }).catch(() => {
        onToolError?.("transport_error");
        socket.destroy();
      });
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    return await run({ command: process.execPath, args: ["-e",
      'const s=require("node:net").connect(process.argv[1]);s.on("error",()=>process.exit(1));process.stdin.pipe(s);s.pipe(process.stdout);', path] }, invoke);
  } finally {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    await pending;
    await rm(root, { force: true, recursive: true });
  }
}

const rpc = z.object({ jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.record(z.unknown()).optional() });
export async function mcpReply(line: string, names: KnowledgeAgentTool[], dispatch: Dispatch, onToolError?: (code: string) => void, rounds?: ToolRoundBudget) {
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
  if (method === "tools/list") return { ...envelope, result: toolList(names) };
  if (method !== "tools/call") return { ...envelope, error: { code: -32601, message: "Method unavailable" } };
  const name = params?.name as KnowledgeAgentTool;
  const parsed = names.includes(name) ? knowledgeAgentTools[name].input.safeParse(params?.arguments ?? {}) : null;
  const limit = rounds?.before(params ?? {});
  let result: Record<string, unknown>;
  if (limit) result = limit;
  else if (!parsed) result = { error: "unknown_tool", message: "Use a tool listed by this server." };
  else if (!parsed.success) result = { error: "invalid_input", message: parsed.error.issues.map(issue => issue.path.join(".") + ": " + (issue.code === "custom" ? issue.message : issue.code)).join("; ") };
  else {
    try { result = await dispatch(name, parsed.data); }
    catch { result = { error: "unavailable", message: "Studio could not process this call. Retry within this run." }; }
  }
  if (!limit) result = rounds?.after(result) ?? result;
  if (typeof result.error === "string") onToolError?.(result.error);
  if (name === "propose_paste_change" && typeof result.error !== "string") result = { ...result, next: "This proposal covers one sentence. Before complete_intake, check that every other fact-stating sentence of the paste, including an unrelated new fact, has its own proposal or a reasoned Skip. Then call the complete_intake tool listing every proposal ID. Your reply is a tool error unless that call happens first, and the reply is then only the status word." };
  return { ...envelope, result: { isError: Boolean(result.error), content: [{ type: "text", text: JSON.stringify(result) }] } };
}
