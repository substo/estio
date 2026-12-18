import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { z } from "zod";
import { fresh, minute } from "../../lib/platform-health/report";

export const providers = ["codex", "claude"] as const;
export type Provider = (typeof providers)[number];
export type Capacity = {
  session?: number;
  daily?: number;
  weekly?: number;
  opus?: number;
  sonnet?: number;
  astra?: number;
  sol?: number;
};
export type CapacityMap = Partial<Record<Provider, Capacity>>;
const window = z.object({
  usedPercent: z.number().min(0).max(100),
  isSyntheticPlaceholder: z.boolean().nullish(),
  windowMinutes: z.number().int().positive().nullish(),
  resetsAt: z.string().nullish(),
  title: z.string().nullish(),
});
const payload = z.object({
  provider: z.enum(providers),
  source: z.string(),
  diagnostic: z.never().nullish(),
  error: z.never().nullish(),
  usage: z.object({
    updatedAt: z.string(),
    primary: window.nullish(),
    secondary: window.nullish(),
    tertiary: window.nullish(),
    extraRateWindows: z
      .array(z.object({ title: z.string(), window, usageKnown: z.boolean().nullish() }))
      .max(32)
      .nullish(),
  }),
});

// Only numeric allowance leaves this adapter. Never estimate percentages from tokens or costs.
export function capacity(raw: unknown, provider: Provider, now: number): Capacity {
  const parsed = z.array(payload).length(1).safeParse(raw);
  if (!parsed.success) return {};
  const [row] = parsed.data;
  if (
    row.provider !== provider ||
    ![provider, provider + "-cli", "cli"].includes(row.source) ||
    !fresh(Date.parse(row.usage.updatedAt), now, 3 * minute)
  )
    return {};
  const out: Capacity = {};
  function add(w: z.infer<typeof window> | null | undefined, key: keyof Capacity) {
    if (!w || w.isSyntheticPlaceholder || (w.resetsAt != null && !(Date.parse(w.resetsAt) > now))) return;
    out[key] = Math.min(out[key] ?? 100, 100 - w.usedPercent);
  }
  const u = row.usage;
  for (const [w, fallback] of [
    [u.primary, "session"],
    [u.secondary, "weekly"],
  ] as const) {
    const duration = w?.windowMinutes;
    if (duration == null) add(w, fallback);
    else if (duration === 1440) add(w, "daily");
    else if (duration === 10080) add(w, "weekly");
    else if (duration < 1440) add(w, "session");
  }
  function model(title: string, w: z.infer<typeof window>) {
    for (const k of ["opus", "sonnet", "astra", "sol"] as const)
      if (new RegExp("\\b" + k + "\\b", "i").test(title)) add(w, k);
  }
  if (u.tertiary?.title) model(u.tertiary.title, u.tertiary);
  for (const e of u.extraRateWindows ?? []) if (e.usageKnown !== false) model(e.title, e.window);
  return out;
}

const run = promisify(execFile);
async function probe(provider: Provider) {
  const home = homedir();
  const support = home + "/Library/Application Support/QuotaCell";
  const env = {
    HOME: home,
    PATH: home + "/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
    USER: process.env.USER,
    LOGNAME: process.env.LOGNAME,
    TMPDIR: process.env.TMPDIR,
    LANG: "en_US.UTF-8",
    TERM: "xterm-256color",
    CODEXBAR_CONFIG: support + "/backend.json",
    CODEXBAR_DISABLE_KEYCHAIN_ACCESS: "1",
  };
  const options = {
    cwd: support,
    env,
    maxBuffer: 131072,
    timeout: 45000,
    killSignal: "SIGKILL" as const,
    encoding: "utf8" as const,
  };
  const auth = provider === "codex" ? ["login", "status"] : ["auth", "status", "--json"];
  const status = await run(home + "/.local/bin/" + provider, auth, { ...options, timeout: 10000 });
  if (provider === "codex") {
    if (!/logged in using chatgpt/i.test(status.stdout + status.stderr)) return {};
  } else {
    const account = JSON.parse(status.stdout);
    if (account.loggedIn !== true || account.authMethod !== "claude.ai") return {};
  }
  const result = await run(
    home + "/Applications/QuotaCell.app/Contents/Helpers/CodexBarCLI",
    ["usage", "--provider", provider, "--source", "cli", "--format", "json", "--no-credits"],
    options,
  );
  return capacity(JSON.parse(result.stdout), provider, Date.now());
}
export async function readCapacity(): Promise<CapacityMap> {
  const [codex, claude] = await Promise.all(providers.map((p) => probe(p).catch(() => ({}))));
  return { codex, claude };
}
