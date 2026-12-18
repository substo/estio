import { homedir, tmpdir } from "node:os";
import { z } from "zod";
import { readNativeUsage } from "../../lib/studio/companion/native-usage";
import { runNativeProcess, type ProcessRunner } from "../../lib/studio/companion/process";
import { claudeLoginMethod } from "../../lib/studio/companion/providers";
import { minute } from "../../lib/platform-health/report";
import {
  allowance,
  type Allowance,
  type Capacity,
  type CapacityMap,
} from "../../lib/platform-health/subscriptions";

// Use Estio's existing account RPC. A weekly-only account must not get a fabricated session limit.
async function codexCapacity(run: ProcessRunner): Promise<Capacity> {
  const { codex } = await readNativeUsage(run);
  const out: Capacity = {};
  for (const w of codex?.windows ?? []) {
    const duration = /^(\d+) min$/.exec(w.label);
    const mins = duration ? Number(duration[1]) : null;
    const k = mins === 10080 ? "weekly" : mins === 1440 ? "daily" : mins && mins < 1440 ? "session" : null;
    if (k) out[k] = Math.min(out[k] ?? 100, w.remaining);
  }
  return out;
}

const requestId = "estio-plan-limits";
const request =
  JSON.stringify({
    type: "control_request",
    request_id: requestId,
    request: { subtype: "get_usage", skip_behaviors: true },
  }) + "\n";
const window = z.object({ utilization: z.number().min(0).max(100).nullish(), resets_at: z.string().nullish() });
const limits = z.object({
  five_hour: window.nullish(),
  one_day: window.nullish(),
  seven_day: window.nullish(),
  seven_day_sonnet: window.nullish(),
  seven_day_opus: window.nullish(),
  model_scoped: z
    .array(window.extend({ display_name: z.string().max(120) }))
    .max(32)
    .nullish(),
});
const reply = z.object({
  type: z.literal("control_response"),
  response: z.object({
    subtype: z.literal("success"),
    request_id: z.literal(requestId),
    response: z.object({
      subscription_type: z.string().min(1),
      rate_limits_available: z.literal(true),
      rate_limits: limits,
    }),
  }),
});

function response(stdout: string) {
  for (const line of stdout.split("\n")) {
    if (!line.includes(requestId)) continue;
    try {
      const data = JSON.parse(line);
      if (data?.type === "control_response" && data.response?.request_id === requestId) return data;
    } catch {
      /* Wait for the rest of the line. */
    }
  }
  return null;
}
export function parseClaudeCapacity(stdout: string, now = Date.now()): Capacity {
  const result = reply.safeParse(response(stdout));
  if (!result.success) return {};
  const data = result.data.response.response.rate_limits;
  const out: Capacity = {};
  function add(key: keyof Capacity, w?: z.infer<typeof window> | null) {
    if (w?.utilization == null || (w.resets_at != null && !(Date.parse(w.resets_at) > now))) return;
    // The control reply reports percent used (0–100), unlike streamed rate-limit events.
    out[key] = Math.min(out[key] ?? 100, 100 - w.utilization);
  }
  add("session", data.five_hour);
  add("daily", data.one_day);
  add("weekly", data.seven_day);
  add("opus", data.seven_day_opus);
  add("sonnet", data.seven_day_sonnet);
  for (const w of data.model_scoped ?? []) {
    if (/\bopus\b/i.test(w.display_name)) add("opus", w);
    if (/\bsonnet\b/i.test(w.display_name)) add("sonnet", w);
  }
  return out;
}

async function claudeCapacity(run: ProcessRunner): Promise<Capacity> {
  const options = { command: "claude", cwd: tmpdir(), maxOutputBytes: 128 * 1024 };
  const auth = await run({ ...options, args: ["auth", "status", "--json"] });
  if (claudeLoginMethod(JSON.parse(auth.stdout)) !== "claudeai") return {};
  const { stdout } = await run({
    ...options,
    args: [
      "--print",
      "--verbose",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--restricted",
      "--strict-mcp-config",
      "--tools",
      "",
      "--no-session-persistence",
      "--settings",
      JSON.stringify({ disableAllHooks: true, remoteControlAtStartup: false }),
    ],
    input: request,
    until: (output) => response(output) !== null,
  });
  return parseClaudeCapacity(stdout);
}

export async function readCapacity(runner: ProcessRunner = runNativeProcess): Promise<CapacityMap> {
  const home = homedir();
  // launchd has a minimal PATH. Never pass the backup watcher's storage environment to a CLI.
  const env = {
    HOME: home,
    PATH: home + "/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
    USER: process.env.USER,
    LOGNAME: process.env.LOGNAME,
    TMPDIR: process.env.TMPDIR,
    LANG: "en_US.UTF-8",
  };
  const run: ProcessRunner = (spec) => runner({ ...spec, env, timeoutMs: 20000 });
  const started = Date.now();
  const [codex, claude] = await Promise.all([
    codexCapacity(run).catch(() => ({})),
    claudeCapacity(run).catch(() => ({})),
  ]);
  const elapsed = Date.now() - started;
  return elapsed >= 0 && elapsed < 3 * minute ? { codex, claude } : {};
}

export async function sampleAllowance(
  probe: () => Promise<CapacityMap> = readCapacity,
): Promise<Allowance | null> {
  const at = Date.now();
  try {
    const { codex = {}, claude = {} } = await probe();
    return allowance.parse({ at, codex, claude });
  } catch {
    return null;
  }
}
