import { tmpdir } from "node:os";
import { z } from "zod";
import type { ClaudeAllowance, ClaudeAllowanceWindow } from "../claude-allowance";
import { runNativeProcess, type ProcessRunner } from "./process";
import { claudeLoginMethod } from "./providers";

const requestId = "estio-plan-limits";
const request = JSON.stringify({
  type: "control_request",
  request_id: requestId,
  request: { subtype: "get_usage", skip_behaviors: true },
}) + "\n";

const windowSchema = z.object({ utilization: z.number().min(0).max(100).nullish(), resets_at: z.string().nullish() });
const reply = z.object({
  type: z.literal("control_response"),
  response: z.object({
    subtype: z.literal("success"),
    request_id: z.literal(requestId),
    response: z.object({
      subscription_type: z.string().min(1),
      rate_limits_available: z.literal(true),
      rate_limits: z.object({
        five_hour: windowSchema.nullish(),
        one_day: windowSchema.nullish(),
        seven_day: windowSchema.nullish(),
        seven_day_sonnet: windowSchema.nullish(),
        seven_day_opus: windowSchema.nullish(),
        model_scoped: z.array(windowSchema.extend({ display_name: z.string().max(120) })).max(32).nullish(),
      }),
    }),
  }),
});

function response(stdout: string) {
  for (const line of stdout.split("\n")) {
    if (!line.includes(requestId)) continue;
    try {
      const data = JSON.parse(line);
      if (data?.type === "control_response" && data.response?.request_id === requestId) return data;
    } catch { /* Wait for the rest of the line. */ }
  }
  return null;
}

export function parseClaudeAllowance(stdout: string, now = Date.now()): ClaudeAllowance | undefined {
  const result = reply.safeParse(response(stdout));
  if (!result.success) return undefined;
  const data = result.data.response.response.rate_limits;
  const windows = new Map<ClaudeAllowanceWindow, ClaudeAllowance["windows"][number]>();
  function add(kind: ClaudeAllowanceWindow, window?: z.infer<typeof windowSchema> | null) {
    if (window?.utilization == null) return;
    const reset = window.resets_at == null ? null : Date.parse(window.resets_at);
    if (reset !== null && !(reset > now)) return;
    // The control reply reports percent used (0–100), unlike streamed rate-limit events.
    const remaining = 100 - window.utilization;
    const previous = windows.get(kind);
    if (previous && remaining >= previous.remaining) return;
    windows.set(kind, { kind, remaining, ...(reset === null ? {} : { resetsAt: new Date(reset).toISOString() }) });
  }
  add("session", data.five_hour);
  add("daily", data.one_day);
  add("weekly", data.seven_day);
  add("sonnet", data.seven_day_sonnet);
  add("opus", data.seven_day_opus);
  for (const window of data.model_scoped ?? []) {
    if (/\bopus\b/i.test(window.display_name)) add("opus", window);
    if (/\bsonnet\b/i.test(window.display_name)) add("sonnet", window);
  }
  return windows.size ? { at: new Date(now).toISOString(), windows: [...windows.values()] } : undefined;
}

/** Read the signed-in subscription's status through the native CLI. Send only the control request. */
export async function readClaudeAllowance(run: ProcessRunner = runNativeProcess, signal?: AbortSignal) {
  const options = { command: "claude", cwd: tmpdir(), signal, timeoutMs: 10_000, maxOutputBytes: 128 * 1024 };
  const auth = await run({ ...options, args: ["auth", "status", "--json"] });
  if (claudeLoginMethod(JSON.parse(auth.stdout)) !== "claudeai") return undefined;
  const { stdout } = await run({
    ...options,
    args: [
      "--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json",
      "--restricted", "--strict-mcp-config", "--tools", "", "--no-session-persistence",
      "--settings", JSON.stringify({ disableAllHooks: true, remoteControlAtStartup: false }),
    ],
    input: request,
    until: output => response(output) !== null,
  });
  return parseClaudeAllowance(stdout);
}
