import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { adminProject, controlKey, ownerMode, projectIdOf, type BuildAdmin, type BuildProjectContext } from "./project-access";
import { backgroundTalkWhere, freshStarts, startDigest, planKey } from "./talk-policy";
import db from "@/lib/db";
import { Prisma, type BuildTalk } from "@prisma/client";
import { z } from "zod";
import { extractPlan, id, jobSpec, difficulty } from "./contract";
import { boundedHistory, dispatch, maxMessages, pendingOwner, promptDigest, reconcileHistory, threadMessage, type TalkMessage } from "./talk-history";
import { talkPollCursor, type PollPosition } from "./talk-poll-cursor";
import { lockTalkPolicy } from "./talk-eligibility";
import { historySize, matchesTalkSubject, savedPlan, subjectConflict, talkSource, talkSubject } from "./talk-subject";
import { validateScopeEntry } from "./delivery";
import { addMemory, checkOperator, currentTalkSubject, finishAsOperator, json, mutate, mutateAsOperator, relayedApproval, requireCondition, routed, type ApproveProposal } from "./store";
import { extractRemember, memoryHeading, memoryText, type MemoryEntry } from "./memory";
import { ownerDelimiter, talkPrompt, type PlaybookEdits } from "./playbook";
import { executionThreadOfJob, threadIdPattern, talkIdOfJob, archivedPlan, autoArchive, reopenedPlan, type PlanLike } from "./conversations";

/**
 * Build conversations. The owner writes on the Build page; the Mac worker relays each turn to one T3 thread and syncs the
 * thread's messages back. Page submissions keep their original IDs. Native T3 messages also appear here.
 * States: idle (agent replied) · queued (owner message not yet relayed) · thinking (T3 run active) · waiting (T3 asks a
 * question only answerable in T3) · error.
 */
export type { TalkMessage } from "./talk-history";
export type TalkPlan = NonNullable<z.infer<typeof savedPlan>>;
const maxPending = 50;
const thread = z.string().regex(threadIdPattern);
const checkpointLinks = z.object({
  talkId: id.optional(), t3: z.object({ threadId: thread.optional() }).optional(),
  external: z.object({ threadId: thread.optional() }).optional(),
}).nullable();
const approvalLinks = z.object({
  nodes: z.array(z.object({ id })).optional(), spec: z.object({ nodeIds: z.array(id) }).optional(),
}).nullable();
const jobFields = { id: true, projectId: true, key: true, revision: true, state: true, spec: true, checkpoint: true, approval: true } as const;
type PlanJob = Prisma.BuildJobGetPayload<{ select: typeof jobFields }>;
type Conversation = Pick<BuildTalk, "id" | "plan" | "state" | "threadId">;
const planReason = (title: string, reason: string) => `From your conversation "${title}": ${reason}`.slice(0, 4000);
const planKeys = (talkId: string, plan: TalkPlan) => plan.items.map((_, i) => planKey(talkId, plan.runId, i));

// JSON links have no foreign keys. Resolve all references in the same project,
// including the original approval and legacy task keys with no checkpoint link.
async function linkedJobs(tx: Prisma.TransactionClient, project: BuildProjectContext, keys: string[], ids: string[]) {
  const projectId = projectIdOf(project);
  const rows = keys.length || ids.length ? await tx.buildJob.findMany({
    where: { projectId, OR: [{ key: { in: keys } }, { id: { in: ids } }] }, select: jobFields,
  }) : [];
  const jobs = rows.flatMap(job => {
    const spec = jobSpec.safeParse(job.spec), approval = approvalLinks.safeParse(job.approval), checkpoint = checkpointLinks.safeParse(job.checkpoint);
    if (!spec.success || !approval.success || !checkpoint.success) return [];
    const implicit = talkIdOfJob({ key: job.key, checkpoint: null }), explicit = checkpoint.data?.talkId;
    const t3 = checkpoint.data?.t3?.threadId, external = checkpoint.data?.external?.threadId;
    if ((implicit && explicit && implicit !== explicit) || (t3 && external && t3 !== external)) return [];
    const nodes = [...spec.data.nodeIds, ...(approval.data?.nodes ?? []).map(n => n.id), ...(approval.data?.spec?.nodeIds ?? [])];
    return [{ job, nodes, spec: spec.data, talkId: explicit ?? implicit, threadId: executionThreadOfJob(job) }];
  });
  const nodeIds = [...new Set(jobs.flatMap(j => j.nodes))], talkIds = [...new Set(jobs.flatMap(j => j.talkId ? [j.talkId] : []))];
  const nodes = new Set(nodeIds.length ? (await tx.buildNode.findMany({ where: { projectId, id: { in: nodeIds } }, select: { id: true } })).map(n => n.id) : []);
  const planning = new Set(talkIds.length ? (await tx.buildTalk.findMany({
    where: { projectId, id: { in: talkIds }, state: { not: "execution" } }, select: { id: true },
  })).map(t => t.id) : []);
  const valid = jobs.filter(j => j.nodes.every(n => nodes.has(n)) && (!j.talkId || planning.has(j.talkId)));
  const validKeys = new Set(valid.map(j => j.job.key));
  return { jobs: valid, invalidKeys: new Set(rows.filter(j => !validKeys.has(j.key)).map(j => j.key)) };
}

// Batch-check before returning transcripts, polling, or using the plan for any
// mutation. A missing started key cannot be repaired by creating a new proposal.
export async function checkedTalks<T extends Conversation>(tx: Prisma.TransactionClient, project: BuildProjectContext, rows: T[]) {
  const projectId = projectIdOf(project);
  const candidates = rows.flatMap(row => {
    const result = savedPlan.safeParse(row.plan);
    if (!result.success || (row.threadId !== null && !thread.safeParse(row.threadId).success)) return [];
    const plan = result.data, execution = row.state === "execution";
    if (execution !== !!plan?.executionJobId || execution !== row.id.startsWith("execution-")) return [];
    if (execution && (plan?.items.length || plan?.started.length || plan?.runId)) return [];
    if (plan?.items.length && !plan.runId) return [];
    const keys = plan ? planKeys(row.id, plan) : [];
    if (plan && (new Set(plan.started).size !== plan.started.length || !plan.started.every(k => keys.includes(k)))) return [];
    return [{ row, plan, keys }];
  });
  const { jobs, invalidKeys } = await linkedJobs(tx, project, candidates.flatMap(c => c.keys), candidates.flatMap(c => c.plan?.executionJobId ? [c.plan.executionJobId] : []));
  const byKey = new Map(jobs.map(j => [j.job.key, j])), byId = new Map(jobs.map(j => [j.job.id, j]));
  const threads = candidates.flatMap(c => c.row.threadId && !c.plan?.executionJobId ? [c.row.threadId] : []);
  const bindings = threads.length ? await tx.buildTalk.findMany({
    where: { projectId, threadId: { in: threads }, state: { not: "execution" } }, select: { id: true, threadId: true },
  }) : [];
  return candidates.flatMap(({ row, plan, keys }) => {
    if (plan?.executionJobId) {
      const link = byId.get(plan.executionJobId);
      if (!link || row.id !== `execution-${link.job.id}` || !row.threadId || row.threadId !== link.threadId) return [];
    } else if (row.threadId && bindings.some(b => b.threadId === row.threadId && b.id !== row.id)) return [];
    if (keys.some(k => invalidKeys.has(k) || (byKey.has(k) && byKey.get(k)?.talkId !== row.id))) return [];
    const tasks = keys.flatMap(k => byKey.get(k)?.job ?? []);
    if (tasks.length !== keys.length && (tasks.length || plan?.started.length)) return [];
    return [{ talk: row, jobs: tasks }];
  });
}

async function lockTalk(tx: Prisma.TransactionClient, project: BuildProjectContext, talkId: string) {
  const projectId = projectIdOf(project);
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "BuildTalk" WHERE "projectId" = ${projectId} AND "id" = ${talkId} FOR UPDATE`;
  requireCondition(rows.length, "Conversation not found");
  const row = await tx.buildTalk.findUniqueOrThrow({ where: { projectId, id: talkId } });
  const [checked] = await checkedTalks(tx, project, [row]);
  requireCondition(checked, "Invalid conversation links");
  return checked;
}
const messagesOf = (v: unknown) => (Array.isArray(v) ? v : []) as TalkMessage[];
const modelConflict = "That conversation model is unavailable. Check the allowed models and allowance.";

async function currentSelection(tx: Prisma.TransactionClient, project: BuildProjectContext, talk: Conversation, jobs: PlanJob[]) {
  const plan = talk.plan as TalkPlan | null;
  return !plan?.subjectReview && (!plan?.subject ||
    await currentTalkSubject(tx, project, plan.subject, jobs.map(j => jobSpec.parse(j.spec))));
}

export const talkOwnerCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("talk"), talkId: id.optional(), text: z.string().trim().min(1).max(8000), profileId: id.optional(), subject: talkSubject.optional() }).strict(),
  z.object({ action: z.literal("talk-job"), id }).strict(),
  z.object({ action: z.literal("talk-history"), id }).strict(),
  z.object({ action: z.literal("talk-start"), id, runId: z.string().max(200) }).strict(),
  z.object({ action: z.literal("talk-archive"), id }).strict(),
  z.object({ action: z.literal("talk-reopen"), id }).strict(),
]).refine(input => input.action !== "talk" || !input.talkId || !input.subject,
  { path: ["subject"], message: "Select a product record only for a new discussion" });
// Single-conversation work stays independent of the shared Build lock. Lock the
// account last, even for inserts which can wait inside the statement itself.
function talkTransaction<T>(admin: BuildAdmin, run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return db.$transaction(tx => finishAsOperator(tx, admin, () => run(tx)), { isolationLevel: "ReadCommitted" });
}

async function lockOwnerTalk(tx: Prisma.TransactionClient, admin: BuildAdmin, id: string) {
  const checked = await lockTalk(tx, admin.project, id);
  await checkOperator(tx, admin, "before");
  return checked;
}

export async function talkOwner(admin: BuildAdmin, input: z.infer<typeof talkOwnerCommand>) {
  const project = adminProject(admin, "write");
  const projectId = projectIdOf(project);
  input = talkOwnerCommand.parse(input);
  if (input.action === "talk-job") return mutateAsOperator(admin, async tx => {
    const { jobs: [link] } = await linkedJobs(tx, project, [], [input.id]);
    requireCondition(link?.threadId, "Execution history is unavailable for this task");
    const { job, threadId, spec } = link;
    // BuildTalk still has a global primary key. Never rebind an old transcript
    // or turn a conflicting planning conversation into an execution mirror.
    const mirrorId = `execution-${job.id}`;
    const existing = await tx.buildTalk.findUnique({ where: { projectId, id: mirrorId } });
    if (existing) {
      const { talk } = await lockOwnerTalk(tx, admin, mirrorId);
      requireCondition(talk.state === "execution" && talk.threadId === threadId, "Execution conversation changed");
      return talk;
    }
    return tx.buildTalk.create({ data: {
      projectId, id: mirrorId, title: spec.title, state: "execution", threadId, base: spec.baseRevision,
      messages: json([]), plan: json({ runId: "", items: [], started: [], at: new Date().toISOString(), executionJobId: job.id }),
    } });
  });
  if (input.action === "talk-history") return talkTransaction(admin, async tx => {
    const { talk } = await lockOwnerTalk(tx, admin, input.id);
    requireCondition(talk.state !== "archived", "Reopen this conversation to load more history");
    const plan = talk.plan as TalkPlan | null;
    const limit = Math.min(1000, (plan?.historyLimit ?? 60) + 60);
    return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: { plan: json({ runId: "", items: [], started: [], at: new Date().toISOString(), ...plan, historyLimit: limit, historyBaseline: limit }) } });
  });
  if (input.action === "talk") {
    const message: TalkMessage = { id: `o-${randomUUID()}`, role: "owner", text: input.text, at: new Date().toISOString(), sent: false };
    if (!input.talkId) return talkTransaction(admin, async tx => {
      const subject = input.subject;
      if (subject) requireCondition(await currentTalkSubject(tx, project, subject), subjectConflict);
      const policy = await lockTalkPolicy(tx, project);
      await checkOperator(tx, admin, "before");
      const profile = policy.choose(input.profileId);
      requireCondition(profile, modelConflict);
      const head = (policy.worker as { head?: string }).head;
      requireCondition(/^[a-f0-9]{40}$/.test(head ?? ""), "The Mac worker has not reported the code yet; wake the Mac and try again");
      return tx.buildTalk.create({ data: {
        plan: subject ? json({ runId: "", items: [], started: [], at: message.at, subject }) : Prisma.DbNull,
        projectId, title: input.text.split("\n")[0].slice(0, 80).replace(/[\uD800-\uDBFF]$/, ""), state: "queued", base: head, profile: json(profile), messages: json([message]) } });
    });
    return talkTransaction(admin, async tx => {
      const { talk, jobs } = await lockOwnerTalk(tx, admin, input.talkId!);
      requireCondition(!["archived", "execution"].includes(talk.state), "Use task feedback to continue an execution conversation");
      requireCondition(await currentSelection(tx, project, talk, jobs), subjectConflict);
      const profile = (await lockTalkPolicy(tx, project)).pinned(talk.profile);
      requireCondition(profile && (!input.profileId || profile.id === input.profileId), modelConflict);
      const { messages, fits } = boundedHistory([...messagesOf(talk.messages), message]);
      requireCondition(fits, "This conversation is full. Start a new discussion");
      requireCondition(messages.filter(pendingOwner).length <= maxPending, "Wait for pending messages before adding another");
      return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: {
        messages: json(messages), state: talk.state === "thinking" ? "thinking" : "queued", error: null,
      } });
    });
  }
  // Archiving records when and why on the plan JSON; reopening clears it (see conversations.ts).
  if (input.action === "talk-archive" || input.action === "talk-reopen") return talkTransaction(admin, async tx => {
    const { talk } = await lockOwnerTalk(tx, admin, input.id), plan = talk.plan as PlanLike | null;
    requireCondition(talk.state !== "execution", "Execution conversations stay attached to their task");
    if (input.action === "talk-archive") return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: { state: "archived", plan: json(archivedPlan(plan, { at: new Date().toISOString(), by: "owner", reason: "Closed by you." })) } });
    requireCondition(talk.state === "archived", "This conversation is open");
    const reopened = reopenedPlan(plan);
    return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: { state: "idle", plan: reopened ? json(reopened) : Prisma.DbNull } });
  });
  // Start = owner approval of the plan's tasks: each becomes an approved Build task with server-decided difficulty and model.
  return mutateAsOperator(admin, async (tx, approve) => {
    const { talk, jobs } = await lockOwnerTalk(tx, admin, input.id);
    const plan = talk.plan as TalkPlan | null;
    requireCondition(talk.state !== "archived" && talk.state !== "execution" && plan?.items.length && plan.runId === input.runId, "The plan changed or is closed; reload");
    requireCondition(await currentSelection(tx, project, talk, jobs), subjectConflict);
    const tasks = jobs.length ? jobs : await proposePlan(tx, project, talk, plan);
    const started = await startPlan(tx, project, talk, plan, tasks, approve);
    return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: { plan: json(started) } });
  });
}

/** Stable proposal identity shared by plan cards and owner approval. */
async function proposePlan(tx: Prisma.TransactionClient, project: BuildProjectContext, talk: { id: string; title: string; base?: string | null }, plan: TalkPlan) {
  const projectId = projectIdOf(project), jobs: PlanJob[] = [];
  const control = await tx.buildControl.findUniqueOrThrow({ where: controlKey(project) });
  const head = (control.worker as { head?: string }).head;
  requireCondition(/^[a-f0-9]{40}$/.test(head ?? ""), "The Mac worker has not reported the code yet");
  const nodes = await tx.buildNode.findMany({ where: { projectId }, select: { id: true, spec: true } });
  for (const [i, item] of plan.items.entries()) {
    const key = planKey(talk.id, plan.runId, i);
    item.scope.forEach(validateScopeEntry);
    const nodeIds = nodes.filter(n => talkSource(n.spec, item.scope, plan.subject)).map(n => n.id);
    if (plan.subject) nodeIds.unshift(plan.subject.id);
    const spec = await routed(tx, project, control, jobSpec.parse({ ...item, reason: planReason(talk.title, item.reason), nodeIds: [...new Set(nodeIds)].slice(0, 30), baseRevision: talk.base ?? head,
      endpoint: "review", taskType: "implementation", profileId: "auto", quality: difficulty.routine, tools: ["git-read", "code-write"], owner: "estio-build" }));
    // Existing plans were resolved as a unit. Any collision here, including
    // a prior run with the same shortened hash, must roll back the whole plan.
    jobs.push(await tx.buildJob.create({ data: { projectId, key, spec: json(spec), checkpoint: json({ talkId: talk.id }) }, select: jobFields }));
  }
  return jobs;
}

// A revision may retain its key while changing scope. Only an original,
// unchanged proposal can be approved or withdrawn through the plan.
function checkProposal(talk: Pick<BuildTalk, "id" | "title">, plan: TalkPlan, job: PlanJob, i: number) {
  const spec = jobSpec.parse(job.spec), item = plan.items[i];
  requireCondition(job.revision === 1 && !job.approval && !plan.started.includes(job.key)
    && (job.checkpoint as { talkId?: string } | null)?.talkId === talk.id
    && spec.taskType === "implementation" && isDeepStrictEqual(spec.tools, ["git-read", "code-write"])
    && spec.title === item.title && spec.outcome === item.outcome && spec.reason === planReason(talk.title, item.reason)
    && isDeepStrictEqual(spec.scope, item.scope) && isDeepStrictEqual(spec.acceptance, item.acceptance),
  "Proposal changed; review the task");
}

async function startPlan(tx: Prisma.TransactionClient, project: BuildProjectContext, talk: Pick<BuildTalk, "id" | "title">, plan: TalkPlan, jobs: PlanJob[], approve: ApproveProposal) {
  const projectId = projectIdOf(project);
  const control = await tx.buildControl.findUniqueOrThrow({ where: controlKey(project) });
  const started = new Set(plan.started);
  for (const [i, key] of planKeys(talk.id, plan).entries()) {
    const job = jobs[i];
    requireCondition(job && job.key === key && job.projectId === projectId, "Plan changed; reload");
    if (job.state === "proposed") {
      checkProposal(talk, plan, job, i);
      await approve(control, job);
    }
    if (job.state !== "revoked") started.add(key);
  }
  // Only approveJob resumes the queue. An already processed Start is inert.
  return { ...plan, started: [...started] };
}

// Show stale selections even before the next relay. Project only the review
// flag, without modifying the saved plan or the auto-archive comparison.
async function reviewSubjects<T extends Conversation>(project: BuildProjectContext, rows: T[]) {
  const ids = rows.flatMap(row => (row.plan as TalkPlan | null)?.subject?.id ?? []);
  if (!ids.length) return rows;
  const nodes = await db.buildNode.findMany({ where: { projectId: projectIdOf(project), id: { in: ids } },
    select: { id: true, revision: true, spec: true } });
  return rows.map(row => {
    const plan = row.plan as TalkPlan | null;
    if (!plan?.subject || matchesTalkSubject(plan.subject, nodes, [])) return row;
    return { ...row, plan: { ...plan, subjectReview: true } };
  });
}

/**
 * Open conversations, after archiving those whose started work is all finished (autoArchive). Runs when the Build page
 * loads, so it needs no schedule; it is idempotent and only touches conversations that qualify.
 */
export async function talks(admin: BuildAdmin) {
  const project = adminProject(admin, "read");
  const projectId = projectIdOf(project);
  const open = await db.buildTalk.findMany({ where: { projectId, state: { notIn: ["archived", "execution"] } }, orderBy: { updatedAt: "desc" }, take: 20 });
  const checked = await checkedTalks(db, project, open);
  const candidates = checked.flatMap(({ talk, jobs }) => {
    const archived = autoArchive({ state: talk.state, plan: talk.plan as PlanLike | null }, jobs);
    return archived ? [{ talk, archived }] : [];
  });
  const hidden = new Set<string>();
  // One decision for the entire GET. Take only eligible rows in a stable order
  // across overlapping reads. A new message or plan still wins the comparison.
  if (candidates.length && ownerMode() === "normal") await talkTransaction(admin, async tx => {
    const ids = candidates.map(({ talk }) => talk.id);
    await tx.$queryRaw`SELECT id FROM "BuildTalk" WHERE "projectId" = ${projectId}
      AND id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
    await checkOperator(tx, admin, "before");
    for (const { talk: t, archived } of candidates) {
      const r = await tx.buildTalk.updateMany({
        where: { projectId, id: t.id, updatedAt: t.updatedAt, state: t.state, plan: { equals: json(t.plan) } },
        data: { state: "archived", plan: json(archivedPlan(t.plan as PlanLike, archived)) },
      });
      if (r.count) hidden.add(t.id);
    }
  });
  return reviewSubjects(project, checked.flatMap(({ talk }) => hidden.has(talk.id) ? [] : [talk]));
}
/** Archived conversations, newest first, without their transcripts (fetched one at a time with talk()). */
export async function pastTalks(project: BuildProjectContext) {
  const projectId = projectIdOf(project);
  const rows = await db.buildTalk.findMany({ where: { projectId, state: "archived" }, orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, title: true, state: true, threadId: true, plan: true, updatedAt: true } });
  return reviewSubjects(project, (await checkedTalks(db, project, rows)).map(c => c.talk));
}
export async function talk(project: BuildProjectContext, id: string) {
  const projectId = projectIdOf(project);
  const row = await db.buildTalk.findUnique({ where: { projectId, id } });
  const [checked] = row ? await checkedTalks(db, project, [row]) : [];
  requireCondition(checked, "Conversation not found");
  return (await reviewSubjects(project, [checked.talk]))[0];
}

type PollRow = Conversation & Pick<BuildTalk, "profile" | "title" | "base" | "updatedAt"> & { pending: Prisma.JsonValue };
// Keep a turn together. Never split an oversized batch into additional model calls.
const pendingMessages = z.array(z.object({
  role: z.literal("owner"), sent: z.literal(false), id: z.string().min(1).max(40), text: z.string().min(1).max(8000),
})).max(maxPending).refine(rows => new Set(rows.map(m => m.id)).size === rows.length);

const pollBatch = 25, pollLimit = 5;
async function pollTalks(tx: Prisma.TransactionClient, project: BuildProjectContext, workerId: string, cursor?: string) {
  const projectId = projectIdOf(project);
  const token = talkPollCursor(projectId, workerId);
  const positions = await token.read(cursor);
  async function batch(where: Prisma.Sql, position?: PollPosition) {
    // IDs are generated conversation IDs or "execution-" plus a job ID (120 bytes).
    const scope = Prisma.sql`"projectId" = ${projectId} AND ${where} AND octet_length(id) <= 130`;
    // BuildTalk uses timestamp(3) without time zone. Bind UTC text explicitly
    // so the session time zone cannot shift the comparison by several hours.
    const read = (after?: PollPosition) => tx.$queryRaw<PollRow[]>`
      SELECT id, state, "threadId", plan, profile, title, base, "updatedAt",
        jsonb_path_query_array(messages, '$[*] ? (@.role == "owner" && @.sent == false)') AS pending
      FROM "BuildTalk" WHERE ${scope}
        ${after ? Prisma.sql`AND ("updatedAt", id) > (${new Date(after.at).toISOString()}::timestamp, ${after.id})
          AND "updatedAt" <= ${new Date(after.through).toISOString()}::timestamp` : Prisma.empty}
      ORDER BY "updatedAt", id LIMIT ${pollBatch} FOR SHARE SKIP LOCKED`;
    let rows = await read(position);
    if (position && !rows.length) {
      position = undefined;
      rows = await read();
    }
    // A sweep must end even if sync keeps moving history rows to the back.
    // Only a full first page needs a separate lookup of the upper bound.
    let through = position?.through ?? rows.at(-1)?.updatedAt.getTime();
    if (!position && rows.length === pollBatch) {
      const [last] = await tx.$queryRaw<{ updatedAt: Date }[]>`
        SELECT "updatedAt" FROM "BuildTalk" WHERE ${scope} ORDER BY "updatedAt" DESC LIMIT 1`;
      through = last.updatedAt.getTime();
    }
    return { rows, through, eligible: [] as PollRow[] };
  }
  const active = await batch(Prisma.sql`state IN ('queued', 'thinking')`, positions.active);
  const background = await batch(Prisma.sql`state IN (${Prisma.join(backgroundTalkWhere.state.in)}, 'execution') AND "threadId" IS NOT NULL`, positions.background);
  const checked = await checkedTalks(tx, project, [...active.rows, ...background.rows]);
  const candidates = [];
  for (const { talk, jobs } of checked) {
    const pending = pendingMessages.safeParse(talk.state === "execution" ? [] : talk.pending);
    if (!pending.success) continue;
    if (pending.data.length) {
      if (!await currentSelection(tx, project, talk, jobs)) continue;
      if (!talk.threadId && !/^[a-f0-9]{40}$/.test(talk.base ?? "")) continue;
    } else if (!talk.threadId) continue;
    candidates.push({ talk, unsent: pending.data.map(({ id, text }) => ({ id, text })) });
  }
  // Take policy last, after any subject waits. A committed revocation wins.
  const policy = candidates.some(c => c.unsent.length) ? await lockTalkPolicy(tx, project) : null;
  const talks = [];
  for (const { talk, unsent } of candidates) {
    const profile = unsent.length && policy ? policy.pinned(talk.profile) : null;
    if (unsent.length && !profile) continue;
    const group = talk.state === "queued" || talk.state === "thinking" ? active : background;
    group.eligible.push(talk);
    if (group.eligible.length > pollLimit) continue;
    // Bound threads without a send need only the IDs and history window.
    let playbook = "";
    if (policy && profile && !talk.threadId) {
      const meta = policy.worker as { playbook?: PlaybookEdits; memory?: MemoryEntry[] };
      const memory = memoryText(meta.memory, 4000);
      playbook = talkPrompt(meta.playbook, memory ? `${memoryHeading}\n${memory}` : "");
    }
    talks.push({ id: talk.id, ...(talk.state === "execution" ? { execution: true } : {}), threadId: talk.threadId, messageLimit: (talk.plan as TalkPlan | null)?.historyLimit ?? 60,
      title: profile ? talk.title : "", base: profile ? talk.base : null, profile, playbook, delimiter: ownerDelimiter, unsent });
  }
  function next({ rows, through, eligible }: typeof active) {
    // Stop at the fifth result only if a sixth would otherwise be lost.
    // A short, exhausted page restarts its group at the oldest row.
    if (through === undefined || (eligible.length <= pollLimit && rows.length < pollBatch)) return;
    const last = eligible.length > pollLimit ? eligible[pollLimit - 1] : rows[pollBatch - 1];
    return { at: last.updatedAt.getTime(), id: last.id, through };
  }
  return { talks, cursor: await token.write({ active: next(active), background: next(background) }) };
}

export const talkWorkerCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("talk-poll"), workerId: id, cursor: z.string().max(1024).optional() }).strict(),
  z.object({ action: z.literal("talk-sent"), workerId: id, id, threadId: thread, messageIds: z.array(z.string().max(40)).max(maxPending), dispatch: dispatch.optional() }).strict(),
  z.object({ action: z.literal("talk-sync"), workerId: id, id, messages: z.array(threadMessage).max(maxMessages), running: z.boolean(), needsAnswer: z.boolean(), error: z.string().max(500).optional(), base: z.string().regex(/^[a-f0-9]{40}$/).optional(), historyLimit: historySize.optional(), historyMore: z.boolean().optional(), historyShortened: z.boolean().optional() }).strict(),
]);
export async function talkWorker(project: BuildProjectContext, input: z.infer<typeof talkWorkerCommand>) {
  const projectId = projectIdOf(project);
  input = talkWorkerCommand.parse(input);
  if (input.action === "talk-poll") return db.$transaction(tx => pollTalks(tx, project, input.workerId, input.cursor), { isolationLevel: "ReadCommitted" });
  const result = await mutate(project, async tx => {
    const { talk, jobs } = await lockTalk(tx, project, input.id);
    if (talk.state === "archived") return talk;
    if (talk.state === "execution") {
      requireCondition(input.action === "talk-sync", "Execution mirrors cannot dispatch messages");
      const messages = input.messages.filter(m => m.role === "user" || m.role === "assistant").map((m, i) => ({ id: `t-${i}-${m.runId ?? ""}`, role: m.role === "user" ? "owner" : "agent", text: m.text }));
      return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: {
        ...(!input.error ? { messages: json(messages), plan: json({ ...(talk.plan as object), historyMore: input.historyMore, historyShortened: input.historyShortened }) } : {}), error: input.error ?? null,
      } });
    }
    if (input.action === "talk-sent") {
      requireCondition(!talk.threadId || talk.threadId === input.threadId, "Conversation is bound to another thread");
      const current = messagesOf(talk.messages);
      const ack = current.filter(m => m.role === "owner" && m.sent !== undefined && input.messageIds.includes(m.id));
      requireCondition(ack.length && isDeepStrictEqual(ack.map(m => m.id), input.messageIds), "Unknown pending message");
      if (talk.threadId && ack.every(m => m.sent)) return talk;
      requireCondition(ack.every(m => !m.sent), "Delivery changed");
      if (!talk.threadId) {
        requireCondition(!await tx.buildTalk.count({ where: { projectId, threadId: input.threadId } }), "Thread already linked");
      }
      if (talk.threadId && input.dispatch)
        requireCondition(input.dispatch.digest === promptDigest(ack.map(m => m.text).join("\n\n")), "Delivery content changed");
      const delivery = input.dispatch && { dispatch: { ...input.dispatch, batch: ack[0].id } };
      const { messages, fits } = boundedHistory(current.map(m => ack.includes(m) ? { ...m, sent: true, ...delivery } : m));
      requireCondition(fits, "Conversation delivery exceeds the history limit");
      return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: { threadId: input.threadId, messages: json(messages), state: "thinking" } });
    }
    requireCondition(talk.threadId || (input.error && !input.messages.length), "Conversation has no thread");
    if (input.error) return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: { state: "error", error: input.error } });

    const current = messagesOf(talk.messages);
    const history = reconcileHistory(current, input.messages, input.historyMore, input.historyShortened);
    const controls = history.controls && !input.historyShortened;
    let plan = talk.plan as TalkPlan | null, tasks = jobs;
    // Check before replacing the plan, withdrawing old cards or using a Start.
    // Keep syncing transcript and replay evidence on conflict. Never silently
    // refresh a revision or make a delayed Start eligible after a repair.
    if (plan?.subject && !plan.subjectReview && !await currentTalkSubject(tx, project, plan.subject, tasks.map(j => jobSpec.parse(j.spec)))) {
      plan = { ...plan, subjectReview: true };
    }
    const assistant = controls && !plan?.subjectReview && !input.running ? input.messages.findLast(m => m.role === "assistant") : undefined;
    const last = assistant?.runId ? assistant : undefined;
    if (last) {
      const notes = extractRemember(last.text);
      if (notes.length) await addMemory(tx, project, notes.map(text => ({ kind: "decision" as const, text })));
    }
    if (last?.runId && plan?.runId !== last.runId) {
      const found = extractPlan(last.text);
      if (found.found && found.items.length && !found.dropped) {
        requireCondition(!plan?.items.length || tasks.length === plan.items.length, "Previous plan incomplete");
        const old = tasks.flatMap((job, i) => {
          if (job.state !== "proposed") return [];
          checkProposal(talk, plan!, job, i);
          return [job];
        });
        if (old.length) {
          const changed = await tx.buildJob.updateMany({ where: { projectId, state: "proposed",
            OR: old.map(({ id, key, revision }) => ({ id, key, revision })) }, data: { state: "revoked" } });
          requireCondition(changed.count === old.length, "Previous plan changed");
        }
        plan = { runId: last.runId, items: found.items, started: [], at: new Date().toISOString(), approvals: plan?.approvals, subject: plan?.subject,
          historyLimit: plan?.historyLimit, historyBaseline: plan?.historyBaseline };
        tasks = [];
      }
    }
    if (controls && plan?.items.length && !plan.subjectReview) {
      if (!tasks.length) tasks = await proposePlan(tx, project, { ...talk, base: input.base ?? talk.base }, plan);
      const started = tasks.filter(j => !["proposed", "revoked"].includes(j.state)).map(j => j.key);
      plan = { ...plan, started: [...new Set([...plan.started, ...started])] };
    }
    // Only a new, provenance-bearing user message following the already saved plan may approve it.
    // A plan discovered in this snapshot is deliberately ineligible (no retroactive Start).
    const previous = talk.plan as TalkPlan | null;
    if (controls && plan && !plan.subjectReview && !plan.historyBaseline && previous?.runId === plan.runId) {
      // extractPlan drops invalid items. Do not treat a partial match as
      // permission to start the saved subset, even under the same run ID.
      const incomplete = input.messages.findLastIndex(m => m.role === "assistant" && extractPlan(m.text).dropped > 0);
      const [m] = freshStarts(talk.threadId, plan, input.messages.slice(incomplete + 1), plan.approvals ?? []);
      if (m) {
        const provenance = startDigest(talk.threadId, m);
        plan = await startPlan(tx, project, talk, plan, tasks, relayedApproval(tx, project, provenance));
      }
    }
    // Baseline every observed message, including historical Starts before this plan was saved.
    if (plan) plan = { ...plan, approvals: [...new Set([...(plan.approvals ?? []), ...input.messages.filter(m => m.role === "user").map(m => startDigest(talk.threadId, m))])].slice(-2000) };

    if (history.controls && plan?.historyBaseline && (input.historyLimit ?? 0) >= plan.historyBaseline) plan = { ...plan, historyBaseline: undefined };
    const historyShortened = history.incomplete;
    if (plan || history.more || historyShortened) plan = { runId: "", items: [], started: [], at: new Date().toISOString(), ...plan, historyMore: history.more, historyShortened };
    const state = input.needsAnswer ? "waiting" : input.running ? "thinking" : current.some(pendingOwner) ? "queued" : "idle";
    return tx.buildTalk.update({ where: { projectId, id: talk.id }, data: { base: input.base ?? talk.base, messages: json(history.messages), plan: plan ? json(plan) : Prisma.DbNull, state, error: null } });
  });
  // A sync or receipt must never double as a poll for another queued turn.
  return { id: result.id, threadId: result.threadId };
}
