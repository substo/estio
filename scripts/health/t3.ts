import { agentReceipt, type AgentReceipt } from "../../lib/platform-health/agent";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { z } from "zod";
import { readJson, save } from "../../lib/platform-backups/state";
import { actions, fresh, minute, type Issue } from "../../lib/platform-health/report";
import { read } from "../../lib/platform-health/state";
import { brief, describe, openChecks, type Brief } from "./brief";
import { routingCapacity, type Allowance, type CapacityMap } from "../../lib/platform-health/subscriptions";
import {
  childLinks,
  digest,
  fingerprint,
  finishResearch,
  maintainHistory,
  newEvidence,
  planResearch,
  research,
  signature,
} from "./research";
import { investigation, relevant, routing } from "./investigation";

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
export const deliveryState = z.object({
  history: research.optional(),
  observed: z.array(signature).max(48).optional(),
  projectId: id.optional(),
  activation: z.number().optional(),
  threadId: id,
  through: z.number(),
  open: z.array(z.custom<Issue>((k) => typeof k === "string" && Object.hasOwn(actions, k))).max(32),
  attempts: z.array(z.number()).max(4),
  uncertain: z.boolean(),
  run: z
    .object({
      id: z.string().regex(/^[A-Za-z0-9:._%-]{1,512}$/),
      update: z.boolean(),
      reuse: z.boolean().optional(),
      refs: z.array(signature).max(48).optional(),
    })
    .optional(),
  receipt: agentReceipt.optional(),
});
type State = z.infer<typeof deliveryState>;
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
  send: (prompt: string) => unknown,
  probe: () => Promise<CapacityMap> = async () => ({}),
) {
  const b: Brief = brief.parse(raw);
  if (!fresh(b.at, now, 20 * minute) || b.at < config.since) return "missing" as const;
  b.events = b.events.filter((e) => e.start >= config.since);
  const last: State =
    previous?.threadId === config.threadId &&
    previous.through >= config.since &&
    (!previous.projectId || previous.projectId === config.projectId) &&
    (!previous.activation || previous.activation === config.since)
      ? previous
      : { threadId: config.threadId, through: config.since, open: [], attempts: [], uncertain: false };
  const through = Math.max(last.through, config.since);
  if (b.at <= through) return;
  // Never replace a live run or its reservation with another notification.
  if (last.run && (last.receipt?.stage === "queued" || last.receipt?.stage === "running")) return;
  if (last.history?.length) {
    const history = maintainHistory(last.history, b);
    if (history.length !== last.history.length || history.some((row, i) => row !== last.history?.[i])) {
      await persist({ ...last, history });
    }
  }
  const open = openChecks(b).map((e) => e.key);
  const recent = relevant(b, through)
    .filter((e) => e.end !== null)
    .map((e) => e.key);
  // Retain a fatal transition through cooldown and recovery, even when the issue key stays unchanged.
  const escalated = relevant(b, through).some(
    (e) =>
      newEvidence(b, e, last.observed ?? [], through) ||
      (e.fatalAt ?? 0) > through ||
      (e.dualAt ?? 0) > through ||
      (!last.uncertain &&
        e.end === null &&
        [30, 120].some((minutes) => e.start + minutes * minute > through && e.start + minutes * minute <= b.at)),
  );
  const retry =
    !last.uncertain &&
    last.receipt?.stage === "deferred" &&
    b.at - last.through >= 10 * minute &&
    b.events.some((e) => e.end === null || (e.end >= through && fresh(e.end, b.at, 60 * minute)));
  const changed =
    escalated ||
    retry ||
    open.join() !== last.open.join() ||
    recent.length > 0 ||
    b.events.some((e) => e.end === null && e.start > through);
  if (!changed) return;
  const attempts = last.attempts.filter((at) => now - at < 60 * minute);
  if (attempts.length >= 4 || attempts.some((at) => now - at < 10 * minute)) return "limited" as const;
  if (!available()) return "blocked" as const;
  const plan = planResearch(b, relevant(b, through), last.history ?? [], through, retry, last.observed);
  const newIncident = plan.keys.length > 0;
  const capacity = newIncident ? await probe().catch(() => ({})) : {};
  if (newIncident && !available()) return "blocked" as const;
  const scoped = newIncident ? { ...b, events: b.events.filter((e) => plan.keys.includes(e.key)) } : b;
  if (newIncident && !routing(scoped, through, capacity).ranked.length) return "capacity" as const;
  const instructions = investigation(scoped, through, capacity, !newIncident, plan.context);
  const prior = [...new Set([...last.open, ...recent])].join(",");
  const { subject, lines } = describe(b, open.length ? "incident" : "recovery", prior);
  // Reserve before sending. Never repeat an ambiguous CLI submission or answer a pending approval.
  const receipt: AgentReceipt = {
    at: now,
    stage: "uncertain",
    incident: b.at,
    lastReport: last.receipt?.lastReport,
  };
  const next: State = {
    threadId: config.threadId,
    projectId: config.projectId,
    activation: config.since,
    history: plan.history,
    observed: openChecks(b).map((e) => fingerprint(b, e)),
    through: b.at,
    open,
    attempts: [...attempts, now],
    uncertain: true,
    receipt,
  };
  await persist(next);
  const result = send([instructions, "", subject, ...lines].join("\n"));
  const run =
    typeof result === "string"
      ? {
          id: result,
          update: !newIncident,
          reuse: !newIncident && plan.links.length > 0 && (plan.repeat || open.length > 0),
          refs: plan.links.map(digest),
        }
      : undefined;
  await persist(
    deliveryState.parse({
      ...next,
      run,
      uncertain: false,
      receipt: { ...receipt, stage: "queued", accepted: now },
    }),
  );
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
// Read exactly one final assistant reply only after the bound run completes.
// No result text, provider error or identifier enters the owner status.
export function observeRun(old: State, b: Binding, now: number, show: (messages: number) => unknown): State {
  if (!old.run || !old.receipt || old.uncertain || !["queued", "running"].includes(old.receipt.stage)) return old;
  const snapshot = show(0);
  const t = z
    .object({
      thread: z.object({
        threadId: z.literal(b.threadId),
        projectId: z.literal(b.projectId),
        worktreePath: z.null(),
        latestRunId: z.string().nullable(),
        activeRunId: z.string().nullable(),
        status: z.string(),
        model: z.literal(b.model),
        providerInstanceId: z.literal("codex"),
        runtimeMode: z.literal("approval-required"),
      }),
    })
    .parse(snapshot).thread;
  const receipt = { ...old.receipt, at: now };
  let history = old.history ?? [];
  if (t.activeRunId === old.run.id && ["running", "starting"].includes(t.status)) {
    receipt.stage = "running";
    receipt.started ??= now;
  } else if (t.latestRunId === old.run.id && t.status === "completed" && !t.activeRunId) {
    const final = show(1);
    const valid = z
      .object({
        thread: z.object({
          latestRunId: z.literal(old.run.id),
          threadId: z.literal(b.threadId),
          status: z.literal("completed"),
          projectId: z.literal(b.projectId),
          activeRunId: z.null(),
          worktreePath: z.null(),
        }),
        messages: z.tuple([
          z.object({ role: z.literal("assistant"), runId: z.literal(old.run.id), text: z.string() }),
        ]),
      })
      .safeParse(final);
    const reply = valid.success ? valid.data.messages[0].text.trim() : "";
    const marker = reply.split("\n").at(-1)?.trim();
    const expected = old.run.update ? "UPDATE" : "REPORT";
    const links = childLinks(reply);
    const refs = old.run.refs ?? [];
    const children = links.filter(
      (link) => !refs.includes(digest(link)) && !history.some((row) => row.link === link),
    );
    const link = children.length === 1 ? children[0] : undefined;
    const confirmed = old.run.update
      ? !old.run.reuse || (refs.length > 0 && refs.every((hash) => links.some((l) => digest(l) === hash)))
      : !!link;
    if (confirmed && marker === "HEALTH-" + expected + "-" + old.through) {
      receipt.stage = old.run.update ? (old.run.reuse ? "reused" : "updated") : "reported";
      receipt.completed = now;
      if (!old.run.update) {
        receipt.lastReport = now;
        history = finishResearch(history, old.through, now, link, reply, false);
      }
    } else if (!old.run.update && marker === "HEALTH-DEFERRED-" + old.through && !children.length) {
      receipt.stage = "deferred";
      history = finishResearch(history, old.through, now, undefined, "", true);
    } else receipt.stage = "unconfirmed";
  } else if (t.latestRunId === old.run.id && ["failed", "interrupted", "cancelled"].includes(t.status))
    receipt.stage = "failed";
  else if (now - (receipt.accepted ?? now) > 30 * minute) receipt.stage = "unconfirmed";
  return { ...old, receipt, history };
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
  let previous = await readJson(name, dir)
    .then((data) => deliveryState.parse(data))
    .catch((e) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
  if (
    previous &&
    (previous.threadId !== bound.threadId ||
      previous.through < bound.since ||
      (previous.projectId && previous.projectId !== bound.projectId) ||
      (previous.activation && previous.activation !== bound.since))
  )
    previous = null;
  const show = (n: number) => JSON.parse(cli(["show", config.threadId, "--messages", String(n)]));
  const persist = async (value: State) => {
    await save(name, value, dir);
    previous = value;
  };
  if (previous?.run) {
    const next = observeRun(previous, bound, Date.now(), show);
    if (next !== previous) await persist(next);
  }
  const status = !raw
    ? "missing"
    : await forward(
        bound,
        raw,
        previous,
        Date.now(),
        persist,
        () => ready(JSON.parse(cli(["show", config.threadId, "--messages", "0"])), bound),
        (prompt) => {
          return z
            .object({
              threadId: z.literal(config.threadId),
              delivery: z.enum(["started", "queued"]),
              runId: z.string().min(1),
            })
            .parse(JSON.parse(cli(["send", config.threadId, "-"], prompt))).runId;
        },
        async () => routingCapacity(sample, Date.now()),
      ).catch(() => (previous?.uncertain ? ("uncertain" as const) : ("unavailable" as const)));
  const latest = previous?.receipt;
  return agentReceipt.parse({
    ...latest,
    at: Date.now(),
    stage: status ?? (previous?.uncertain ? "uncertain" : (latest?.stage ?? "idle")),
  });
}
