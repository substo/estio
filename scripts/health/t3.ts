import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { z } from "zod";
import { readJson, save } from "../../lib/platform-backups/state";
import { actions, fresh, minute, type Issue } from "../../lib/platform-health/report";
import { read } from "../../lib/platform-health/state";
import { brief, describe, openChecks, type Brief } from "./brief";
import { routingCapacity, type Allowance, type CapacityMap } from "../../lib/platform-health/subscriptions";
import { investigation, relevant } from "./investigation";

const dir = homedir() + "/.config/estio/backup-monitor";
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/);
export const binding = z
  .object({
    threadId: id,
    model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,119}$/),
    since: z.number().int().positive(),
  })
  .strict();
export const projectBinding = z
  .object({ projectId: id, threadId: id, since: z.number().int().positive() })
  .strict();
type Binding = z.infer<typeof binding> & { projectId?: string };
export async function enabledThread() {
  const config = await read(binding, dir + "/health-thread.json", 512);
  const project = await read(projectBinding, dir + "/health-project.json", 512);
  if (!config || !project || project.threadId !== config.threadId) return null;
  return { ...config, projectId: project.projectId, since: Math.max(config.since, project.since) };
}
const state = z.object({
  threadId: id,
  through: z.number(),
  open: z.array(z.custom<Issue>((k) => typeof k === "string" && Object.hasOwn(actions, k))).max(32),
  attempts: z.array(z.number()).max(4),
  uncertain: z.boolean(),
});
type State = z.infer<typeof state>;
export function ready(raw: unknown, b: Binding) {
  const t = z.object({
    thread: z.object({
      threadId: z.literal(b.threadId),
      ...(b.projectId ? { projectId: z.literal(b.projectId), worktreePath: z.null() } : {}),
      runtimeMode: z.literal("approval-required"),
      providerInstanceId: z.literal("codex"),
      model: z.literal(b.model),
      status: z.enum(["idle", "completed"]),
      activeRunId: z.null(),
      pendingRequestCount: z.literal(0),
      archived: z.literal(false),
      // T3 reopens a settled thread on send. Only allow this for the enrolled
      // project root. Quiet polls must never change sidebar state.
      settled: b.projectId ? z.boolean() : z.literal(false),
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
  probe: () => Promise<CapacityMap> = async () => ({}),
) {
  const b: Brief = brief.parse(raw);
  if (!fresh(b.at, now, 20 * minute) || b.at < config.since) return;
  b.events = b.events.filter((e) => e.start >= config.since);
  const last =
    previous?.threadId === config.threadId && previous.through >= config.since
      ? previous
      : { threadId: config.threadId, through: config.since, open: [], attempts: [], uncertain: false };
  const through = Math.max(last.through, config.since);
  if (b.at <= through) return;
  const open = openChecks(b).map((e) => e.key);
  const recent = relevant(b, through)
    .filter((e) => e.end !== null)
    .map((e) => e.key);
  const changed =
    open.join() !== last.open.join() ||
    recent.length > 0 ||
    b.events.some((e) => e.end === null && e.start > through);
  if (!changed) return;
  const attempts = last.attempts.filter((at) => now - at < 60 * minute);
  if (attempts.length >= 4 || attempts.some((at) => now - at < 10 * minute) || !available()) return;
  const newIncident = relevant(b, through).some(
    (e) => e.start > through || (e.end === null && !last.open.includes(e.key)),
  );
  const capacity = newIncident ? await probe().catch(() => ({})) : {};
  // Subscription checks can take seconds. Never use a stale readiness check to answer a pending prompt.
  if (newIncident && !available()) return;
  const instructions = investigation(b, through, capacity, !newIncident);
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
    env: {
      NODE_ENV: "production",
      HOME: home,
      PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
      LANG: "en_US.UTF-8",
    },
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 45000,
    maxBuffer: 131072,
  });
}
export async function postToThread(config: Required<Binding>, raw: unknown, sample: Allowance | null) {
  const bound = await enabledThread();
  if (
    !bound ||
    bound.threadId !== config.threadId ||
    bound.projectId !== config.projectId ||
    bound.model !== config.model ||
    bound.since !== config.since
  )
    throw Error("Incident project binding changed");
  const name = "health-delivery.json";
  const previous = await readJson(name, dir)
    .then((data) => state.parse(data))
    .catch((e) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
  await forward(
    bound,
    raw,
    previous,
    Date.now(),
    (s) => save(name, s, dir),
    () => ready(JSON.parse(cli(["show", config.threadId, "--messages", "0"])), bound),
    (prompt) => {
      cli(["send", config.threadId, "-"], prompt);
    },
    async () => routingCapacity(sample, Date.now()),
  );
}
