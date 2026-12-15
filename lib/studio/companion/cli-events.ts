import { z } from "zod";

export const cliEventObject = z.record(z.unknown());
type CliEvent = z.infer<typeof cliEventObject>;
type ResultReason = "malformed_event" | "turn_failed" | "harness_error" | "in_turn_error" | "invalid_turn_order"
  | "context_limit" | "missing_completion" | "multiple_results" | "result_failed" | "unexpected_tool" | "invalid_tool_inventory"
  | "missing_final_result" | "invalid_final_result" | "missing_answer_receipt" | "result_too_large" | "cli_failed" | "cli_timeout" | "cli_output_limit";

export class InvalidProviderResult extends Error {
  constructor(public readonly reason: ResultReason) { super("invalid_provider_result"); }
}

export function readCliEvents(stdout: string): Array<CliEvent | null> {
  return stdout.split("\n").filter(line => line.trim()).map(line => {
    try { return cliEventObject.parse(JSON.parse(line)); } catch { return null; }
  });
}

const eventTypes = new Set(["thread.started", "turn.started", "turn.completed", "turn.failed", "error",
  "item.started", "item.updated", "item.completed", "system", "assistant", "user", "result", "rate_limit_event", "stream_event"]);
const itemTypes = new Set(["agent_message", "reasoning", "todo_list", "mcp_tool_call", "error",
  "command_execution", "file_change", "web_search"]);
const subtypes = new Set(["init", "api_retry", "warning", "success", "error_during_execution", "error_max_turns",
  "error_max_budget_usd", "error_max_structured_output_retries"]);
export type CliEventTrace = {
  count: number;
  events: Array<{ type: string; itemType?: string; subtype?: string; phase: "startup" | "turn" | "after_turn"; message?: "[redacted]"; diagnostic?: true }>;
};

const known = (value: unknown, types: Set<string>) => typeof value === "string" && types.has(value) ? value : "other";

export function summarizeCliEvents(events: Array<CliEvent | null>): CliEventTrace {
  let phase: CliEventTrace["events"][number]["phase"] = "startup";
  const sample: CliEventTrace["events"] = [];
  for (const [index, event] of events.entries()) {
    if (event?.type === "turn.started" || event?.type === "assistant" || event?.type === "user") phase = "turn";
    if (index < 8 || index >= events.length - 24) {
      const item = cliEventObject.safeParse(event?.item).data;
      const diagnostic = phase !== "turn" && (item?.type === "error" || event?.type === "system" && event.subtype === "warning");
      // Event payloads can contain arbitrary source text and secrets. Keep only allowlisted labels and a fixed marker.
      sample.push({
        type: event ? known(event.type, eventTypes) : "malformed",
        phase,
        ...(item && { itemType: known(item.type, itemTypes) }),
        ...(event?.subtype !== undefined && { subtype: known(event.subtype, subtypes) }),
        ...((event?.message !== undefined || event?.error !== undefined || item?.message !== undefined
          || event?.errors !== undefined || event?.result !== undefined) && { message: "[redacted]" }),
        ...(diagnostic && { diagnostic: true }),
      });
    }
    if (event?.type === "turn.completed" || event?.type === "turn.failed" || event?.type === "result") phase = "after_turn";
  }
  return { count: events.length, events: sample };
}

function contextFailure(value: unknown): boolean {
  if (typeof value === "string") return /\b(?:context_length_exceeded|context_window_exceeded|contextWindowExceeded|prompt is too long|context window (?:is full|exceeded))\b/i.test(value);
  const object = cliEventObject.safeParse(value).data;
  return !!object && [object.code, object.message, object.type, object.codexErrorInfo].some(value => typeof value === "string" && contextFailure(value));
}

export function codexKnowledgeResult(events: CliEvent[], tools: readonly string[]): unknown {
  let phase: "startup" | "turn" | "after_turn" = "startup";
  let text: unknown;
  for (const event of events) {
    switch (event.type) {
      case "turn.failed": throw new InvalidProviderResult(contextFailure(event.error) ? "context_limit" : "turn_failed");
      case "error": throw new InvalidProviderResult(contextFailure(event.error) || contextFailure(event.message) ? "context_limit" : "harness_error");
      case "turn.started":
        if (phase !== "startup") throw new InvalidProviderResult("invalid_turn_order");
        phase = "turn";
        break;
      case "turn.completed":
        if (phase !== "turn") throw new InvalidProviderResult("invalid_turn_order");
        phase = "after_turn";
        break;
      case "item.started":
      case "item.updated":
      case "item.completed": {
        const item = cliEventObject.safeParse(event.item).data;
        if (!item) throw new InvalidProviderResult("malformed_event");
        // Codex emits both configuration warnings and turn errors as error items.
        // Only a completed diagnostic item outside the turn can be ignored.
        if (item.type === "error") {
          if (phase === "turn" || event.type !== "item.completed") throw new InvalidProviderResult(contextFailure(item.message) ? "context_limit" : "in_turn_error");
          break;
        }
        if (phase !== "turn") throw new InvalidProviderResult("invalid_turn_order");
        if (item.type === "agent_message" && event.type === "item.completed") text = item.text;
        if (["agent_message", "reasoning", "todo_list"].includes(String(item.type))) break;
        if (item.type !== "mcp_tool_call" || item.server !== "knowledge" || typeof item.tool !== "string" || !tools.includes(item.tool))
          throw new InvalidProviderResult("unexpected_tool");
        break;
      }
    }
  }
  if (phase !== "after_turn") throw new InvalidProviderResult("missing_completion");
  return text;
}

export function claudeResult(events: CliEvent[], tools?: readonly string[]): CliEvent {
  const results = events.filter(event => event.type === "result");
  if (results.length === 0) throw new InvalidProviderResult("missing_completion");
  if (results.length !== 1) throw new InvalidProviderResult("multiple_results");
  const [result] = results;
  if (result.is_error !== false || result.subtype !== "success") {
    throw new InvalidProviderResult(tools && (contextFailure(result.result) || Array.isArray(result.errors) && result.errors.some(contextFailure))
      ? "context_limit" : "result_failed");
  }
  if (tools) {
    const init = events.find(event => event.type === "system" && event.subtype === "init");
    const expected = tools.map(name => `mcp__knowledge__${name}`).sort();
    if (!Array.isArray(init?.tools) || JSON.stringify([...init.tools].sort()) !== JSON.stringify(expected)
      || !Array.isArray(init.skills) || init.skills.length !== 0
      || !Array.isArray(init.mcp_servers) || init.mcp_servers.length !== 1
      || init.mcp_servers[0]?.name !== "knowledge" || init.mcp_servers[0]?.status !== "connected")
      throw new InvalidProviderResult("invalid_tool_inventory");
    // Claude retries via system events. Assistant error envelopes and top-level errors signal a failed run.
    if (events.some(event => event.type === "assistant" && typeof event.error === "string" || event.type === "error"))
      throw new InvalidProviderResult("harness_error");
  }
  return result;
}
