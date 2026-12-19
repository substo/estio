import { homedir } from "node:os";
import { parseClaudeAllowance, readClaudeAllowance } from "../../lib/studio/companion/claude-allowance";
import { readNativeUsage } from "../../lib/studio/companion/native-usage";
import { runNativeProcess, type ProcessRunner } from "../../lib/studio/companion/process";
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

function claudeCapacity(usage: ReturnType<typeof parseClaudeAllowance>): Capacity {
  return Object.fromEntries(usage?.windows.map(window => [window.kind, window.remaining]) ?? []);
}

export function parseClaudeCapacity(stdout: string, now = Date.now()): Capacity {
  return claudeCapacity(parseClaudeAllowance(stdout, now));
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
    readClaudeAllowance(run).then(claudeCapacity).catch(() => ({})),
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
