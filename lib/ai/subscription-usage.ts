import { usageSpec } from "../build/contract";
import { claudeAllowanceSchema, type ClaudeAllowanceWindow } from "../studio/claude-allowance";
import { nativeSubscriptionSignedIn, usageBuckets } from "../studio/subscription-readiness";
import type { SafeChatGptUsageLimits } from "./codex-device-auth";

export const subscriptionNames = { codex: "Codex", claude: "Claude", personal: "My ChatGPT", chatgpt: "Location ChatGPT" } as const;

export type SubscriptionWindow = { label: string; remaining: number; resetsAt?: string; modelSpecific?: boolean };
export type SubscriptionUsage = {
  provider: keyof typeof subscriptionNames;
  deviceName?: string;
  state: "current" | "stale" | "missing" | "offline";
  windows: SubscriptionWindow[];
};

const freshMs = 30 * 60_000;
const claudeLabels: Record<ClaudeAllowanceWindow, string> = {
  session: "5-hour window", daily: "24-hour window", weekly: "7-day window",
  sonnet: "Sonnet limit", opus: "Opus limit",
};

function windowLabel(minutes: number, fallback: string) {
  if (!Number.isSafeInteger(minutes) || minutes < 1) return fallback;
  if (minutes % 1440 === 0) return `${minutes / 1440}-day window`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour window`;
  return `${minutes}-minute window`;
}

function reading(windows: SubscriptionWindow[], at: string | null | undefined, now: number): Pick<SubscriptionUsage, "state" | "windows"> {
  if (!windows.length) return { state: "missing", windows: [] };
  const time = Date.parse(at ?? "");
  if (!(time <= now && now - time < freshMs)) return { state: "stale", windows: [] };
  const current = windows.filter(window => !window.resetsAt || Date.parse(window.resetsAt) > now);
  if (!current.length) return { state: "stale", windows: [] };
  return { state: "current", windows: current };
}

const object = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};

export function pairedSubscriptionUsage(deviceName: string, report: Record<string, unknown>, online: boolean, now: number): SubscriptionUsage[] {
  return (["codex", "claude"] as const).flatMap<SubscriptionUsage>(provider => {
    if (!nativeSubscriptionSignedIn(provider, object(report[provider]))) return [];
    const source = { provider, deviceName };
    if (!online) return [{ ...source, state: "offline", windows: [] } satisfies SubscriptionUsage];
    if (provider === "claude") {
      const parsed = claudeAllowanceSchema.safeParse(report.claudeUsage);
      const windows = parsed.data?.windows.map(({ kind, remaining, resetsAt }) => ({
        label: claudeLabels[kind], remaining, resetsAt, modelSpecific: kind === "sonnet" || kind === "opus",
      })) ?? [];
      return [{ ...source, ...reading(windows, parsed.data?.at, now) }];
    }
    const key = usageBuckets.codex;
    const parsed = usageSpec.safeParse({ [key]: object(report.usage)[key] });
    const data = parsed.data?.[key];
    const windows = (data?.windows ?? []).flatMap(({ label, remaining, resetsAt }) => {
      const duration = /^(\d+) min$/.exec(label);
      if (!duration && label !== "Primary" && label !== "Secondary") return [];
      return [{ label: windowLabel(Number(duration?.[1]), `${label} window`), remaining, resetsAt }];
    });
    return [{ ...source, ...reading(windows, data?.at, now) }];
  });
}

export function locationChatGptUsage(limits: SafeChatGptUsageLimits | null | undefined, verifiedAt: string | null | undefined, now: number): SubscriptionUsage {
  const windows = (["primary", "secondary"] as const).flatMap(key => {
    const window = limits?.[key];
    if (!window || !Number.isFinite(window.usedPercent) || window.usedPercent < 0 || window.usedPercent > 100) return [];
    // Older connection snapshots stored a missing reset as zero.
    const reset = typeof window.resetsAt === "number" && window.resetsAt !== 0 ? new Date(window.resetsAt * 1000) : null;
    if (reset && !Number.isFinite(reset.getTime())) return [];
    return [{
      label: windowLabel(window.windowDurationMins ?? 0, key === "primary" ? "Primary window" : "Secondary window"),
      remaining: 100 - window.usedPercent,
      ...(reset ? { resetsAt: reset.toISOString() } : {}),
    }];
  });
  return { provider: "chatgpt", ...reading(windows, verifiedAt, now) };
}

export function subscriptionHeadlines(subscriptions: SubscriptionUsage[]) {
  return (Object.keys(subscriptionNames) as SubscriptionUsage["provider"][]).flatMap(provider => {
    const matches = subscriptions.filter(subscription => subscription.provider === provider);
    if (!matches.length) return [];
    // A model limit does not mean the whole subscription ran out.
    const windows = matches.flatMap(subscription => subscription.windows.filter(window => !window.modelSpecific));
    return [{ name: subscriptionNames[provider], remaining: windows.length ? Math.min(...windows.map(window => window.remaining)) : undefined }];
  });
}
