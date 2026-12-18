import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { z } from "zod";
import { readJson, save } from "../../lib/platform-backups/state";
import { actions, fresh, minute, type Issue } from "../../lib/platform-health/report";
import { read } from "../../lib/platform-health/state";
import { brief, describe, openChecks, type Brief } from "./brief";

const dir = homedir() + "/.config/estio/backup-monitor";
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/);
export const binding = z
  .object({
    threadId: id,
    model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,119}$/),
    since: z.number().int().positive(),
  })
  .strict();
type Binding = z.infer<typeof binding>;
export const enabledThread = () => read(binding, dir + "/health-thread.json", 512);
const state = z.object({
  threadId: id,
  through: z.number(),
  open: z.array(z.custom<Issue>((k) => typeof k === "string" && Object.hasOwn(actions, k))).max(32),
  attempts: z.array(z.number()).max(4),
  uncertain: z.boolean(),
});
type State = z.infer<typeof state>;
const instructions = [
  "Give Martin a short System Health update in this thread. Use only the measurements below. Do not use any tools, contact anyone, change files or take action.",
  "Lead with impact on Estio and Substo. Explain what changed, timing and urgency. Distinguish evidence from possible causes. Give one safe next check or say when no action is needed.",
  "A failed probe does not establish an outage. A cleared reading does not prove a permanent fix. Use plain English and at most 110 words.",
].join(" ");

export function ready(raw: unknown, b: Binding) {
  const t = z.object({
    thread: z.object({
      threadId: z.literal(b.threadId),
      runtimeMode: z.literal("approval-required"),
      providerInstanceId: z.literal("codex"),
      model: z.literal(b.model),
      status: z.enum(["idle", "completed"]),
      activeRunId: z.null(),
      pendingRequestCount: z.literal(0),
      archived: z.literal(false),
      settled: z.literal(false),
      snoozed: z.literal(false),
    }),
  });
  return t.safeParse(raw).success;
}

export async function forward(
  config: Binding,
  raw: unknown,
  previous: State | null,
  now: number,
  persist: (s: State) => Promise<void>,
  available: () => boolean,
  send: (prompt: string) => void,
) {
  const b: Brief = brief.parse(raw);
  if (!fresh(b.at, now, 20 * minute) || b.at < config.since) return;
  const last =
    previous?.threadId === config.threadId
      ? previous
      : { threadId: config.threadId, through: config.since, open: [], attempts: [], uncertain: false };
  if (b.at <= last.through) return;
  const open = openChecks(b).map((e) => e.key);
  const recent = b.events
    .filter((e) => e.end !== null && e.end > last.through && e.end >= now - 60 * minute)
    .map((e) => e.key);
  const changed =
    open.join() !== last.open.join() ||
    recent.length > 0 ||
    b.events.some((e) => e.end === null && e.start > last.through);
  if (!changed) return;
  const attempts = last.attempts.filter((at) => now - at < 60 * minute);
  if (attempts.length >= 4 || attempts.some((at) => now - at < 10 * minute) || !available()) return;
  const prior = [...new Set([...last.open, ...recent])].join(",");
  const { subject, lines } = describe(b, open.length ? "incident" : "recovery", prior);
  // Reserve before sending. Never repeat an ambiguous CLI submission or answer a pending approval.
  const next = { threadId: config.threadId, through: b.at, open, attempts: [...attempts, now], uncertain: true };
  await persist(next);
  send([instructions, "", subject, ...lines].join("\n"));
  await persist({ ...next, uncertain: false });
}

export function cli(args: string[], input?: string) {
  const home = homedir();
  return execFileSync(home + "/.t3/bin/t3", ["thread", ...args, "--json"], {
    cwd: home,
    env: { HOME: home, PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", LANG: "en_US.UTF-8" },
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 12000,
    maxBuffer: 131072,
  });
}
export async function postToThread(config: Binding, raw: unknown) {
  const name = "health-delivery.json";
  const previous = await readJson(name, dir)
    .then((data) => state.parse(data))
    .catch((e) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
  await forward(
    config,
    raw,
    previous,
    Date.now(),
    (s) => save(name, s, dir),
    () => ready(JSON.parse(cli(["show", config.threadId, "--messages", "0"])), config),
    (prompt) => {
      cli(["send", config.threadId, "-"], prompt);
    },
  );
}
