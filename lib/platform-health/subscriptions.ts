import { z } from "zod";
import { fresh, minute } from "./report";

export const providers = ["codex", "claude"] as const;
const pct = z.number().min(0).max(100).optional();
const shared = z.object({ session: pct, daily: pct, weekly: pct });
export const allowance = z
  .object({
    at: z.number().int().positive().max(8640000000000000),
    codex: shared.extend({ astra: pct, sol: pct }).strict(),
    claude: shared.extend({ opus: pct, sonnet: pct }).strict(),
  })
  .strict();
export type Allowance = z.infer<typeof allowance>;
export type Capacity = Allowance["codex"] & Allowance["claude"];
export type CapacityMap = Partial<Record<(typeof providers)[number], Capacity>>;
export const reserve = 3;
export const displayAge = 30 * minute;

// An optional measurement must never invalidate a backup receipt or carry provider metadata.
export function reportedAllowance(raw: unknown, heartbeat: number, now: number) {
  const result = allowance.safeParse(raw);
  if (!result.success || !fresh(result.data.at, heartbeat, 3 * minute) || !fresh(heartbeat, now, displayAge))
    return null;
  return result.data;
}

export function routingCapacity(sample: Allowance | null, now: number): CapacityMap {
  return sample && fresh(sample.at, now, 3 * minute) ? { codex: sample.codex, claude: sample.claude } : {};
}
const models = {
  codex: { hard: "gpt-6.3-astra", medium: "gpt-6.2-sol" },
  claude: { hard: "claude-opus-5-5", medium: "claude-sonnet-5-5" },
} as const;
export function routes(usage: CapacityMap, level: "hard" | "medium") {
  return providers
    .flatMap((p) => {
      const u = usage[p];
      if (!u) return [];
      const shared = [u.session, u.daily, u.weekly].filter((n): n is number => n !== undefined);
      const specific = p === "codex" ? (level === "hard" ? u.astra : u.sol) : level === "hard" ? u.opus : u.sonnet;
      if (!shared.length) return [];
      const remaining = Math.min(...shared, specific ?? 100);
      if (!Number.isFinite(remaining) || remaining <= reserve || remaining > 100) return [];
      return [
        {
          providerInstanceId: p === "codex" ? "codex" : "claudeAgent",
          model: models[p][level],
          options: p === "codex" ? { reasoningEffort: "high" } : { effort: "high" },
          remaining,
        },
      ];
    })
    .sort((a, b) => b.remaining - a.remaining);
}
