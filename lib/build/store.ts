import type { ThreadAction } from "./thread-action";
import { createHash } from "node:crypto";
import db from "@/lib/db";
import { Prisma, type BuildControl, type BuildJob } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { inventoryEvidence, inventoryRepository } from "./inventory-evidence";
import { experienceFor } from "./experience";
import { activePage, removedObservation } from "./pages";
import { describeUrl, watchId, gapRequest } from "./watch";
import { isResearchKey, researchScope, readResearchFinding } from "./watch-finding";
import { watchLimit, watchProtocol, watchResults } from "./watch-receipts";
import { validateScopeEntry } from "./delivery";
import { screenDraft, screenInstruction, undescribed } from "./contract";
import { keepStory, makeStory, storyFrom, storyInput, storyOf } from "./story";
import { setStory } from "./external";
import { releaseFrom } from "./release";
import { readFile } from "node:fs/promises";
import { playbookNames, playbookText, type PlaybookEdits } from "./playbook";
import { memoryHeading, memoryText, remember, type MemoryEntry, type MemoryKind } from "./memory";
import { designSystemCommand } from "./design-system";
import { recordDesignSystem } from "./design-system-store";
import { remainingByBucket, unattendedAllowanceReason, usageFloor, usageSpec } from "./contract";
import { difficulty, profileSpec, type JobSpec } from "./contract";
import { assessDifficulty, autoApprovable, autoApprovePolicy, catalogSpec, proposalDraft, edgeSpec, id, jobSpec, nodeSpec, profilesSpec, selectProfile, validLease, canRevoke } from "./contract";
import { hasActionSource, talkIdOfJob } from "./conversations";
import { matchesTalkSubject, savedPlan, subjectConflict, type TalkSubject } from "./talk-subject";
import { planKey } from "./talk-policy";
import { attemptView, guidanceFiles, reviewFiles, workspaceCheckpoint, workspaceEdge, workspaceNode, workspaceWorker } from "./workspace-view";
import { adminProject, BuildForbidden, controlKey, projectIdOf, type BuildAdmin, type BuildProjectContext } from "./project-access";

export class BuildConflict extends Error {}
export function requireCondition(ok: unknown, message: string): asserts ok { if (!ok) throw new BuildConflict(message); }
function canonical(v: unknown): string { return JSON.stringify(v && typeof v === "object" ? Array.isArray(v) ? v.map(x => JSON.parse(canonical(x))) : Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, JSON.parse(canonical(x))])) : v); }
const checkpointSpec = z.record(z.unknown()).refine(v => Buffer.byteLength(JSON.stringify(v)) <= 256000, "Checkpoint exceeds 256KB; keep full artifacts on worker");
export const json = (value: unknown) => value as Prisma.InputJsonValue;

// Also used by writes which must never create a missing control row.
export async function lockBuildLedger(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
}

// Shared ledger mutations (including pause and approval) keep the existing Build lock.
async function ledgerTransaction<T>(project: BuildProjectContext, admin: BuildAdmin | null, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  const where = controlKey(project);
  return db.$transaction(async tx => {
    await lockBuildLedger(tx);
    if (admin) await checkOperator(tx, admin, "before");
    await tx.buildControl.upsert({ where, create: where.projectId_id, update: {} });
    return admin ? finishAsOperator(tx, admin, () => fn(tx)) : fn(tx);
  }, { timeout: 30000, ...(admin && { isolationLevel: "ReadCommitted" }) });
}

// Non-interactive callers retain their own worker, reporter or CLI authority.
export function mutate<T>(project: BuildProjectContext, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return ledgerTransaction(project, null, fn);
}

// The final account lock follows all Build waits, including row locks acquired by
// DML. Keep effects inside this transaction. Throwing here rolls back the entire
// operation. A concurrent account update either wins the recheck or waits for commit.
export async function checkOperator(tx: Prisma.TransactionClient, admin: BuildAdmin, phase: "before" | "lock") {
  adminProject(admin, "read");
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "User" WHERE id = ${admin.internalUserId} AND "clerkId" = ${admin.clerkUserId}
      AND "authRealm" = 'estio' AND "platformRole" = 'PLATFORM_ADMIN'
    ${phase === "lock" ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  if (rows.length !== 1) throw new BuildForbidden();
}

export async function finishAsOperator<T>(tx: Prisma.TransactionClient, admin: BuildAdmin, run: () => Promise<T>) {
  let result: T;
  try {
    result = await run();
  } catch (error) {
    // A domain conflict after a wait must not disclose details to a revoked user.
    if (error instanceof BuildConflict || error instanceof z.ZodError) await checkOperator(tx, admin, "lock");
    throw error;
  }
  await checkOperator(tx, admin, "lock");
  return result;
}

export type ApproveProposal = (control: PolicyVersion, job: WorkspaceJob) => ReturnType<typeof approveJob>;
export async function mutateAsOperator<T>(admin: BuildAdmin, fn: (tx: Prisma.TransactionClient, approve: ApproveProposal) => Promise<T>) {
  const project = adminProject(admin, "write");
  return ledgerTransaction(project, admin, tx =>
    fn(tx, (control, job) => approveJob(tx, project, control, job, admin.internalUserId)));
}

/** Routing inputs from the worker's reports: subscriptions that hit a limit, and fresh remaining allowance. */
export function routing(worker: unknown) {
  const w = worker as { quotaBuckets?: object; usage?: unknown };
  return { exhaustedBuckets: Object.keys(w.quotaBuckets ?? {}), remaining: remainingByBucket(w.usage) };
}
/** Adds product-memory entries inside the Build lock, re-reading control so concurrent worker updates are kept. */
export async function addMemory(tx: Prisma.TransactionClient, project: BuildProjectContext, entries: { kind: MemoryKind; text: string; pinned?: boolean }[]) {
  const where = controlKey(project);
  if (!entries.length) return;
  const meta = (await tx.buildControl.findUniqueOrThrow({ where })).worker as { memory?: MemoryEntry[] };
  return tx.buildControl.update({ where, select: { revision: true }, data: { worker: json({ ...meta, memory: remember(meta.memory, entries) }) } });
}
type Merge = { state: "queued" | "merging" | "resolving" | "merged" | "failed"; at: string; actor?: string; sha?: string; reason?: string; threadId?: string; branch?: string; local?: string; targetSha?: string; taskSha?: string };
/** A task can be merged when it changed code, its T3 branch exists and the fence passed. */
function mergeable(job: { state: string; spec: unknown; checkpoint: unknown }) {
  const spec = jobSpec.parse(job.spec), c = (job.checkpoint ?? {}) as { t3?: { branch?: string; worktreePath?: string }; evidence?: { ok?: boolean; files?: string[] }; merge?: Merge };
  return spec.taskType === "implementation" && ["review", "done"].includes(job.state) && !!c.t3?.branch && !!c.t3.worktreePath && c.evidence?.ok === true && !!c.evidence.files?.length
    && !["queued", "merging", "resolving", "merged"].includes(c.merge?.state ?? "");
}
/** The live release, from the manifest the owned deploy writes on this server; null when it can't be read. */
async function liveRelease() {
  try { return releaseFrom(JSON.parse(await readFile(process.env.BUILD_RELEASE_MANIFEST ?? "/home/martin/.deploy-state/current-release.json", "utf8"))); } catch { return null; }
}
const jobFields = { id: true, key: true, projectId: true, revision: true, state: true, spec: true, approval: true, checkpoint: true } as const;
type WorkspaceJob = Prisma.BuildJobGetPayload<{ select: typeof jobFields }>;
const approvalLinks = z.object({
  nodes: z.array(z.object({ id })).optional(),
  spec: z.object({ nodeIds: z.array(id) }).optional(),
});

// Check the stored scope as well as the proposed scope. A key can retain a
// conversation link even after an older worker replaced the checkpoint.
function jobLinks(job: WorkspaceJob) {
  const scope = jobSpec.safeParse(job.spec);
  const approved = approvalLinks.nullable().safeParse(job.approval);
  requireCondition(scope.success && approved.success, "Invalid task scope");
  const explicit = (job.checkpoint as { talkId?: unknown } | null)?.talkId;
  const implicit = talkIdOfJob({ key: job.key, checkpoint: null });
  requireCondition(explicit === undefined || (id.safeParse(explicit).success && (!implicit || implicit === explicit)), "Invalid conversation link");
  const approvalIds = approved.data?.nodes?.map(n => n.id) ?? [];
  const nodeIds = [...scope.data.nodeIds, ...approvalIds, ...(approved.data?.spec?.nodeIds ?? [])];
  return { talkId: talkIdOfJob(job), nodeIds };
}

async function scopedNodes(tx: Prisma.TransactionClient, project: BuildProjectContext, nodeIds: string[]) {
  const projectId = projectIdOf(project), ids = [...new Set(nodeIds)];
  const nodes = ids.length ? await tx.buildNode.findMany({ where: { projectId, id: { in: ids } }, select: { id: true, revision: true } }) : [];
  requireCondition(nodes.length === ids.length, "Unknown affected row");
  return nodes;
}

// Keep the selection stable through commit, including independent Talk creation.
// Check affected rows in one scoped read, never by title, aliases or story.
export async function currentTalkSubject(tx: Prisma.TransactionClient, project: BuildProjectContext,
  subject: TalkSubject, tasks: JobSpec[] = []) {
  try { for (const task of tasks) task.scope.forEach(validateScopeEntry); }
  catch { return false; }
  const ids = [...new Set([subject.id, ...tasks.flatMap(task => task.nodeIds)])];
  const nodes = await tx.$queryRaw<{ id: string; spec: unknown; revision: number }[]>`
    SELECT id, spec, revision FROM "BuildNode" WHERE "projectId" = ${projectIdOf(project)}
      AND id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`;
  return matchesTalkSubject(subject, nodes, tasks);
}

async function checkJobLinks(tx: Prisma.TransactionClient, project: BuildProjectContext, job: WorkspaceJob) {
  const projectId = projectIdOf(project);
  requireCondition(job.projectId === projectId, "Task not found");
  const { nodeIds, talkId } = jobLinks(job);
  await scopedNodes(tx, project, nodeIds);
  if (talkId) requireCondition(await tx.buildTalk.count({ where: { projectId, id: talkId } }), "Conversation not found");
}

/** Read a single Product destination without the workspace window or housekeeping. */
export async function linkedJobSummary(tx: Prisma.TransactionClient, project: BuildProjectContext, id: string) {
  const job = await tx.buildJob.findUnique({ where: { projectId: projectIdOf(project), id }, select: jobFields });
  if (!job) return null;
  await checkJobLinks(tx, project, job);
  return { id: job.id, title: jobSpec.parse(job.spec).title, state: job.state };
}

async function currentJob(tx: Prisma.TransactionClient, project: BuildProjectContext, input: { id: string; revision: number }) {
  const projectId = projectIdOf(project);
  requireCondition(input.id && Number.isInteger(input.revision), "Task changed; reload");
  const job = await tx.buildJob.findUnique({ where: { projectId, id: input.id, revision: input.revision }, select: jobFields });
  requireCondition(job, "Task changed; reload");
  await checkJobLinks(tx, project, job);
  return job;
}

export async function snapshot(project: BuildProjectContext) {
  const projectId = projectIdOf(project);
  const [control, nodes, edges, jobs, release] = await Promise.all([
    db.buildControl.findUnique({ where: controlKey(project), select: { paused: true, revision: true, profiles: true, worker: true } }),
    db.buildNode.findMany({ where: { projectId }, orderBy: { id: "asc" }, select: { id: true, revision: true, spec: true } }),
    db.buildEdge.findMany({ where: { projectId, scopedFrom: { projectId }, scopedTo: { projectId } },
      select: { id: true, fromId: true, toId: true, kind: true, evidence: true } }),
    db.buildJob.findMany({ where: { projectId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 200,
      select: { ...jobFields, createdAt: true, updatedAt: true, attempt: true } }),
    liveRelease(),
  ]);
  const known = new Set(nodes.map(n => n.id)), links = jobs.map(jobLinks);
  requireCondition(links.every(link => link.nodeIds.every(nodeId => known.has(nodeId))), "Unknown affected row");
  const talks = [...new Set(links.flatMap(link => link.talkId ? [link.talkId] : []))];
  if (talks.length) requireCondition(await db.buildTalk.count({ where: { projectId, id: { in: talks } } }) === talks.length, "Conversation not found");
  const profiles = profilesSpec.safeParse(control?.profiles ?? []);
  requireCondition(profiles.success, "Invalid profile policy");
  const listed = control && { ...control, profiles: profiles.data, worker: workspaceWorker(control.worker) };
  return { control: listed, release, nodes: nodes.map(workspaceNode), edges: edges.map(workspaceEdge),
    jobs: jobs.map(({ id, key, revision, state, spec, createdAt, updatedAt, checkpoint, attempt }) => ({
      id, key, revision, state, spec, createdAt, updatedAt,
      checkpoint: workspaceCheckpoint(checkpoint, control?.worker), attempt: attemptView.parse(attempt) })),
    execution: "Inspection available. Subscription CLI review and isolated delivery require explicit Mac worker opt-in. No merge or deploy" };
}

export async function jobFile(project: BuildProjectContext, jobId: string, path: string) {
  const projectId = projectIdOf(project);
  requireCondition(jobId && path, "File not in this task's result");
  const job = await db.buildJob.findUnique({ where: { projectId, id: jobId }, select: jobFields });
  requireCondition(job, "File not in this task's result");
  await checkJobLinks(db, project, job);
  const files = reviewFiles.safeParse((job.checkpoint as { review?: unknown } | null)?.review);
  const file = files.success && files.data.find(f => f.path === path);
  requireCondition(file && file.text !== undefined, "File not in this task's result");
  return file;
}

export async function guidanceDoc(project: BuildProjectContext, path: string) {
  const where = controlKey(project);
  requireCondition(path, "Document not reported by the Mac");
  const control = await db.buildControl.findUnique({ where, select: { worker: true } });
  const docs = guidanceFiles.safeParse((control?.worker as { docs?: unknown } | undefined)?.docs);
  const file = docs.success && docs.data.files.find(f => f.path === path);
  requireCondition(file, "Document not reported by the Mac");
  return file;
}
const ordinaryNode = nodeSpec.refine(spec => !spec.productIdentity, "Use product confirmation");
export const operatorCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("merge"), id, revision: z.number().int() }).strict(),
  z.object({ action: z.literal("continue-workflow"), id, revision: z.number().int(), text: z.string().trim().min(3).max(2000) }).strict(),
  z.object({ action: z.literal("check-workflow"), id, revision: z.number().int() }).strict(),
  z.object({ action: z.literal("deploy"), id, revision: z.number().int(), sha: z.string().regex(/^[a-f0-9]{40}$/) }).strict(),
  z.object({ action: z.literal("memory-add"), text: z.string().trim().min(5).max(400), pinned: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("memory-update"), memoryId: z.string().max(40), pinned: z.boolean().optional(), remove: z.literal(true).optional() }).strict(),
  z.object({ action: z.literal("playbook"), name: z.enum(playbookNames), text: z.string().trim().min(20).max(8000).optional(), reset: z.literal(true).optional() }).strict(),
  z.object({ action: z.literal("pause"), paused: z.boolean() }).strict(),
  designSystemCommand,
  z.object({ action: z.literal("story"), id, story: storyInput }).strict(),
  z.object({ action: z.literal("daily"), gap: gapRequest.optional(), enabled: z.boolean(), profileId: id }).strict(),
  z.object({ action: z.literal("recheck"), bucket: id, evidence: z.string().min(10).max(2000) }).strict(),
  z.object({ action: z.literal("profiles"), revision: z.number().int(), profiles: profilesSpec }).strict(),
  z.object({ action: z.literal("node"), id, revision: z.number().int(), spec: ordinaryNode }).strict(),
  z.object({ action: z.literal("edge"), edge: edgeSpec }).strict(),
  z.object({ action: z.literal("propose"), key: id, spec: jobSpec }).strict(),
  z.object({ action: z.literal("approve"), id, revision: z.number().int() }).strict(),
  z.object({ action: z.literal("revise"), id, revision: z.number().int(), spec: jobSpec }).strict(),
  z.object({ action: z.literal("revoke"), id, revision: z.number().int() }).strict(),
  z.object({ action: z.literal("accept"), id, revision: z.number().int(), note: z.string().trim().max(2000).optional() }).strict(),
  z.object({ action: z.literal("redo"), id, revision: z.number().int(), note: z.string().trim().min(3).max(2000) }).strict(),
  z.object({ action: z.literal("resume"), id, revision: z.number().int(), stoppedEvidence: z.string().trim().min(10).max(2000) }).strict(),
  z.object({ action: z.literal("draft"), id, revision: z.number().int(), decision: z.enum(["confirm", "discard"]) }).strict(),
  z.object({ action: z.literal("auto-approve"), mode: z.enum(["off", "record", "on"]) }).strict(),
  z.object({ action: z.literal("watch"), url: z.string().url().max(400), note: z.string().trim().max(1000).optional(), screenIds: z.array(id).max(20) }).strict(),
  z.object({ action: z.literal("watch-update"), id, status: z.enum(["watching", "adopted", "rejected"]).optional(), seen: z.literal(true).optional() }).strict(),
]);
// Only return mutation receipts. The browser refreshes the workspace after a write.
const jobReceipt = { id: true, key: true, revision: true, state: true } as const;
function jobVersion(project: BuildProjectContext, job: WorkspaceJob) {
  return { projectId_key: { projectId: projectIdOf(project), key: job.key }, id: job.id, revision: job.revision, state: job.state };
}

// A checkpoint can change without advancing the revision. Bind every action write
// to the same raw source we checked, including fields omitted from the delivery receipt.
function actionVersion(project: BuildProjectContext, job: WorkspaceJob) {
  requireCondition(hasActionSource(job), "This action requires an internal execution conversation");
  return { ...jobVersion(project, job), checkpoint: { equals: json(job.checkpoint) } };
}

function actionWriteFailure(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025")
    throw new BuildConflict("Task changed; reload");
  throw error;
}

export async function operator(admin: BuildAdmin, input: z.infer<typeof operatorCommand>) {
  const project = adminProject(admin, "write"), actor = admin.internalUserId;
  const projectId = projectIdOf(project);
  const nodeKey = (id: string) => ({ projectId_id: { projectId, id } });
  return mutateAsOperator(admin, async (tx, approve) => {
    const control = await tx.buildControl.findUniqueOrThrow({ where: controlKey(project) });
    const policy = { ...controlKey(project), revision: control.revision };
    const updateControl = (data: Prisma.BuildControlUpdateInput) =>
      tx.buildControl.update({ where: policy, data, select: { paused: true, revision: true } });
    switch (input.action) {
      case "daily": {
        const profile = profilesSpec.parse(control.profiles).find(p => p.id === input.profileId);
        requireCondition(!input.enabled || (profile?.enabled && profile.taskTypes.includes("review") && profile.tools.includes("git-read")), "Choose an enabled read-only review profile");
        const meta = control.worker as { daily?: { lastRunDate?: string; lastNodeId?: string } };
        let pin: {gap: z.infer<typeof gapRequest>; ownerVersion:string} | undefined;
        if (input.gap) {
          requireCondition(input.enabled, "Enable the research grant explicitly");
          const [member] = await tx.$queryRaw<{version:string}[]>`SELECT "reviewVersion" as version FROM "BuildProjectMember"
            WHERE "projectId"=${projectId} AND "userId"=${actor} AND role='OWNER' AND "revokedAt" IS NULL FOR SHARE`;
          requireCondition(member, "Owner membership required");
          await scopedNodes(tx, project, [input.gap.feature,input.gap.source,input.gap.page]);
          pin = {gap:input.gap, ownerVersion:member.version};
        }
        if (meta.daily?.lastNodeId != null) await scopedNodes(tx, project, [meta.daily.lastNodeId]);
        return updateControl({ worker: json({ ...meta, daily: { ...pin, enabled: pin ? false : input.enabled, actor, profileId: input.profileId, grantId: randomUUID(), policyRevision: control.revision, lastRunDate: meta.daily?.lastRunDate ?? null, lastNodeId: meta.daily?.lastNodeId ?? null } }) });
      }
      case "recheck": {
        const meta = control.worker as { quotaBuckets?: Record<string, unknown> };
        const buckets = { ...meta.quotaBuckets };
        requireCondition(Object.hasOwn(buckets, input.bucket), "Capacity limit not found");
        delete buckets[input.bucket];
        return updateControl({ worker: json({ ...meta, quotaBuckets: buckets, capacityRecheck: { actor, evidence: input.evidence, at: new Date().toISOString() } }) });
      }
      case "playbook": {
        // One level of undo: the text it replaced is kept as previous.
        const meta = control.worker as { playbook?: PlaybookEdits };
        const edits = { ...meta.playbook };
        requireCondition(input.reset || input.text, "Write the new text or reset to the default");
        if (input.reset) delete edits[input.name];
        else edits[input.name] = { text: input.text!, at: new Date().toISOString(), previous: playbookText(meta.playbook, input.name) };
        return updateControl({ worker: json({ ...meta, playbook: edits }) });
      }
      case "continue-workflow":
      case "check-workflow":
      case "merge":
      case "deploy": {
        const job = await currentJob(tx, project, input);
        const where = actionVersion(project, job);
        const c = job.checkpoint as { merge?: Merge; workflow?: ThreadAction };
        const save = (workflow: ThreadAction & { claim?: undefined }) => tx.buildJob.update({
          where, select: jobReceipt, data: { revision: { increment: 1 }, checkpoint: json({ ...c, workflow }) },
        }).catch(actionWriteFailure);
        if (input.action === "continue-workflow") {
          requireCondition(c.workflow?.state === "blocked" && c.workflow.stopped === true, "Check that the previous conversation turn stopped before continuing");
          return save({ ...c.workflow, state: "queued", stopped: false, reconcile: false, resume: c.workflow.dispatched === true, comment: input.text, reason: undefined });
        }
        if (input.action === "check-workflow") {
          requireCondition(c.workflow && ["running", "blocked"].includes(c.workflow.state), "No interrupted action to check");
          // Retire any interrupted claim, including one issued before attempt IDs existed.
          return save({ ...c.workflow, claim: undefined, state: "queued", reconcile: true, stopped: false });
        }
        requireCondition(!c.workflow || c.workflow.state === "done" || (c.workflow.state === "blocked" && c.workflow.stopped === true), "This conversation already has an action in progress");
        if (input.action === "merge") requireCondition(mergeable(job), "Only verified returned code can be merged");
        else requireCondition(c.merge?.state === "merged" && (control.worker as { canonicalHead?: string }).canonicalHead === input.sha, "Approve the exact merged revision before deploying");
        return save({ id: randomUUID(), kind: input.action, state: "queued", at: new Date().toISOString(), ...(input.action === "deploy" ? { revision: input.sha } : {}) });
      }
      case "memory-add": return addMemory(tx, project, [{ kind: "note", text: input.text, pinned: input.pinned ?? true }]);
      // The project's design system: stored on control and given to agents as one pinned memory note.
      case "design-system": return recordDesignSystem(tx, project, input, actor);
      case "memory-update": {
        const meta = control.worker as { memory?: MemoryEntry[] };
        requireCondition(meta.memory?.some(m => m.id === input.memoryId), "Memory entry not found");
        const memory = (meta.memory ?? []).flatMap(m => m.id !== input.memoryId ? [m] : input.remove ? [] : [{ ...m, pinned: input.pinned ?? m.pinned }]);
        return updateControl({ worker: json({ ...meta, memory }) });
      }
      case "story": return setStory(tx, project, input.id, input.story, "owner");
      case "pause": return updateControl({ paused: input.paused });
      case "profiles": {
        requireCondition(control.revision === input.revision, "Profile policy changed; reload");
        const catalog = catalogSpec.safeParse((control.worker as { catalog?: unknown }).catalog);
        const missing = input.profiles.filter(p => p.enabled && !(catalog.success && catalog.data.some(c => c.provider === p.provider && c.model === p.model)));
        requireCondition(!missing.length, `Not in the Mac worker's T3 catalog: ${missing.map(p => p.model).join(", ")}. Start the worker and reload`);
        return updateControl({ profiles: json(input.profiles), revision: { increment: 1 } });
      }
      case "node": {
        input.spec = ordinaryNode.parse(input.spec);
        const old = await tx.buildNode.findUnique({ where: nodeKey(input.id) });
        requireCondition((old?.revision ?? 0) === input.revision, "Node changed; reload");
        const previous = old && nodeSpec.parse(old.spec);
        requireCondition(!previous?.productIdentity, "Use product confirmation");
        // An owner rename is kept; scanner derivation never overwrites it.
        if (previous && previous.name !== input.spec.name) input.spec = { ...input.spec, naming: "owner" };
        const select = { id: true, revision: true };
        if (!old) return tx.buildNode.create({ data: { projectId, id: input.id, spec: json(input.spec) }, select });
        return tx.buildNode.update({ where: { ...nodeKey(input.id), revision: input.revision }, select, data: { spec: json(input.spec), revision: { increment: 1 } } });
      }
      case "draft": {
        const node = await tx.buildNode.findUniqueOrThrow({ where: nodeKey(input.id) });
        requireCondition(node.revision === input.revision, "Screen changed; reload");
        const { draft, ...spec } = nodeSpec.parse(node.spec);
        requireCondition(spec.kind === "page" && draft, "No draft on this screen");
        if (input.decision === "discard") return tx.buildNode.update({ where: { ...nodeKey(node.id), revision: node.revision }, select: { id: true, revision: true }, data: { spec: json(spec), revision: { increment: 1 } } });
        // Confirming makes the draft the screen's description and approved intent, and adds its features under the screen.
        const confirmed = { ...spec, purpose: draft.purpose, journey: draft.journey, intent: draft.purpose, coverage: "confirmed" as const };
        await tx.buildNode.update({ where: { ...nodeKey(node.id), revision: node.revision }, select: { id: true, revision: true }, data: { spec: json(confirmed), revision: { increment: 1 } } });
        for (const f of draft.features) {
          const featureId = `feature-${createHash("sha256").update(`${node.id}:${f.name.toLowerCase()}`).digest("hex").slice(0, 24)}`;
          const feature = nodeSpec.parse({ ...confirmed, name: f.name, purpose: f.purpose, intent: f.purpose, journey: f.journey || "Not described", kind: "feature", observed: `Drafted by review ${draft.from}; confirmed by owner`, freshness: "unknown", coverage: "confirmed", checks: [], evidenceRevision: undefined, naming: "owner", route: confirmed.route });
          // A generated key cannot establish ownership. Preserve repeated legacy
          // drafts only when this page already contains that unmanaged feature.
          const existing = await tx.buildNode.findUnique({ where: nodeKey(featureId), select: { spec: true } });
          if (existing) {
            const prior = nodeSpec.parse(existing.spec);
            const linked = await tx.buildEdge.findFirst({ where: { projectId, fromId: node.id, toId: featureId, kind: "contains" } });
            requireCondition(linked && !prior.productIdentity && prior.kind === "feature" &&
              prior.name === feature.name && prior.app === feature.app, "Feature ownership needs review");
            continue;
          }
          await tx.buildNode.create({ data: { projectId, id: featureId, spec: json(feature) } });
          await tx.buildEdge.upsert({ where: { projectId_fromId_toId_kind: { projectId, fromId: node.id, toId: featureId, kind: "contains" } }, create: { projectId, fromId: node.id, toId: featureId, kind: "contains", evidence: { source: "Owner confirmed draft", revision: confirmed.sourceRevision, coverage: "confirmed" } }, update: {} });
        }
        return { confirmed: node.id, features: draft.features.length };
      }
      case "auto-approve": {
        const meta = control.worker as object;
        return updateControl({ worker: json({ ...meta, autoApprove: { mode: input.mode, actor, at: new Date().toISOString() } }) });
      }
      case "watch": {
        const kind = describeUrl(input.url), nodeId = watchId(input.url);
        requireCondition(!(await tx.buildNode.findUnique({ where: nodeKey(nodeId) })), "Already on the watch list");
        await scopedNodes(tx, project, input.screenIds);
        const note = input.note || "Added from link; what to take is not decided yet";
        await tx.buildNode.create({ data: { projectId, id: nodeId, spec: json(nodeSpec.parse({ name: kind.name, purpose: note, app: "both", product: "shared", kind: "reference", intent: note,
          observed: kind.github ? "Not checked yet; the Mac worker checks GitHub daily" : "One-off link; not automatically checked", journey: "Not applicable", sourceRefs: [input.url],
          sourceRevision: "watch", freshness: "unknown", checks: [], coverage: "unknown", section: "Watch list", area: kind.area, naming: "owner",
          watch: { status: "watching", url: input.url, checkable: !!kind.github } })) } });
        if (input.screenIds.length) await tx.buildEdge.createMany({ data: [...new Set(input.screenIds)].map(toId => ({ projectId, fromId: nodeId, toId, kind: "inspires", evidence: { source: "Owner link", revision: "watch", coverage: "confirmed" } })) });
        return { id: nodeId };
      }
      case "watch-update": {
        const node = await tx.buildNode.findUniqueOrThrow({ where: nodeKey(input.id) });
        const spec = nodeSpec.parse(node.spec);
        requireCondition(spec.kind === "reference" && spec.watch, "Not a watch-list item");
        const watch = { ...spec.watch, ...(input.status ? { status: input.status } : {}), ...(input.seen ? { seen: spec.watch.latest } : {}) };
        return tx.buildNode.update({ where: { ...nodeKey(node.id), revision: node.revision }, select: { id: true, revision: true }, data: { spec: json({ ...spec, watch }), revision: { increment: 1 } } });
      }
      case "edge": {
        const { fromId, toId, kind, evidence } = input.edge;
        await scopedNodes(tx, project, [fromId, toId]);
        const key = { projectId, fromId, toId, kind };
        return tx.buildEdge.upsert({ where: { projectId_fromId_toId_kind: key }, create: { ...key, evidence: json(evidence) },
          update: { evidence: json(evidence) }, select: { id: true } });
      }
      case "propose": {
        requireCondition(!isResearchKey(input.key), "Reserved research key");
        input.spec = await routed(tx, project, control, input.spec);
        const existing = await tx.buildJob.findUnique({ where: { projectId_key: { projectId, key: input.key } }, select: jobFields });
        if (existing) {
          await checkJobLinks(tx, project, existing);
          requireCondition(canonical(existing.spec) === canonical(input.spec), "Duplicate key belongs to a different scope");
          const { id, key, revision, state } = existing;
          return { id, key, revision, state };
        }
        requireCondition(!talkIdOfJob({ key: input.key, checkpoint: null }), "Use the conversation to propose plan tasks");
        return autoDecide(tx, project, control, await tx.buildJob.create({ data: { projectId, key: input.key, spec: json(input.spec) }, select: jobFields }));
      }
      default: {
        const job = await currentJob(tx, project, input);
        const workflow = (job.checkpoint as { workflow?: ThreadAction } | null)?.workflow;
        // A normal resume clears the grant and returns a regular proposal.
        // Research may only close an expired lease or stop the existing job.
        if (isResearchKey(job.key) && input.action !== "revoke") {
          requireCondition(input.action === "resume" && job.state === "blocked-lease-expired",
            "Research cannot become a regular task");
          return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: {
            state: "revoked", revision: { increment: 1 }, leaseToken: null, leaseUntil: null,
            checkpoint: json({ ...(job.checkpoint as object), recovery: {
              actor, at: new Date().toISOString(), stoppedEvidence: input.stoppedEvidence,
            } }),
          } });
        }
        requireCondition(!workflow || workflow.state === "done" || (workflow.state === "blocked" && workflow.stopped === true), "Conversation action owns this task; check its status first");
        if (input.action === "revise" || input.action === "resume" || input.action === "redo") {
          await lockApprovalPlan(tx, project, job, input.action === "revise" ? input.spec : undefined);
        }
        if (input.action === "revise") {
          requireCondition(job.state === "proposed", "Recover to proposal before changing scope");
          input.spec = await routed(tx, project, control, input.spec);
          return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: { spec: json(input.spec), revision: { increment: 1 }, approval: Prisma.DbNull, attempt: Prisma.DbNull } });
        }
        if (input.action === "resume") {
          requireCondition(["waiting-for-capacity", "blocked-configuration", "blocked-stale-approval", "blocked-lease-expired", "failed", "revoked"].includes(job.state), "Stop active work before recovery");
          return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: { state: "proposed", revision: { increment: 1 }, approval: Prisma.DbNull, leaseToken: null, leaseUntil: null, checkpoint: json({ ...(job.checkpoint as object), recovery: { actor, at: new Date().toISOString(), stoppedEvidence: input.stoppedEvidence } }) } });
        }
        if (input.action === "revoke") {
          requireCondition(canRevoke(job.state), "Writer may still exist; use explicit stopped-writer recovery");
          // A working lease remains fenced until its worker acknowledges stop or expiry is reconciled.
          return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: { state: job.state === "working" ? "stopping" : "revoked", revision: { increment: 1 } } });
        }
        // Owner feedback lives in checkpoint.feedback; the worker sends unsent notes to the same T3 thread.
        const feedback = [...(((job.checkpoint as { feedback?: unknown[] } | null)?.feedback) ?? [])].slice(-19);
        if (input.action === "accept") {
          requireCondition(job.state === "review", "Only reviewed results may be accepted");
          if (input.note) feedback.push({ at: new Date().toISOString(), actor, decision: "accept", note: input.note });
          const accepted = jobSpec.parse(job.spec);
          await addMemory(tx, project, [{ kind: "done", text: `${accepted.title}: ${accepted.outcome}` }, ...(input.note ? [{ kind: "feedback" as const, text: `On "${accepted.title}": ${input.note}` }] : [])]);
          return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: { state: "done", revision: { increment: 1 }, checkpoint: json({ ...(job.checkpoint as object), feedback }) } });
        }
        if (input.action === "redo") {
          requireCondition(["review", "failed"].includes(job.state), "Only a returned result can be redone");
          const spec = jobSpec.parse(job.spec);
          const profile = selectProfile(profilesSpec.parse(control.profiles), spec, routing(control.worker));
          requireCondition(profile, "No enabled approved model can take this redo");
          const nodes = await scopedNodes(tx, project, spec.nodeIds);
          feedback.push({ at: new Date().toISOString(), actor, decision: "redo", note: input.note });
          await addMemory(tx, project, [{ kind: "feedback", text: `On "${spec.title}": ${input.note}` }]);
          // Redo is a fresh owner approval of the same scope and base, bound to current revisions.
          return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: { state: "approved", revision: { increment: 1 },
            checkpoint: json({ ...(job.checkpoint as object), feedback, reason: undefined, nextStep: "Redo queued with owner feedback" }),
            approval: json({ actor, at: new Date().toISOString(), revision: job.revision + 1, spec, policyRevision: control.revision, profile, redo: true, nodes }) } });
        }
        requireCondition(job.state === "proposed", "Only current proposals can be approved");
        return approve(control, job);
      }
    }
  });
}
type PolicyVersion = { id: string; projectId: string; revision: number };

async function currentPolicy(tx: Prisma.TransactionClient, project: BuildProjectContext, expected: PolicyVersion) {
  const where = controlKey(project);
  requireCondition(expected.projectId === where.projectId_id.projectId && expected.id === "build" && Number.isInteger(expected.revision), "Profile policy changed; reload");
  return tx.buildControl.findUniqueOrThrow({ where: { ...where, revision: expected.revision } });
}

// Only the worker sync path supplies provenance from a fresh Start. Interactive
// approvals use the callback bound to the guarded transaction above.
export function relayedApproval(tx: Prisma.TransactionClient, project: BuildProjectContext, digest: string): ApproveProposal {
  requireCondition(/^[a-f0-9]{64}$/.test(digest), "Invalid Start");
  return (control, job) => approveJob(tx, project, control, job, `t3:${digest}`);
}

// A legacy checkpoint can lose talkId. Always inspect the key's conversation
// too, without turning a legacy key alone into permission to resume the queue.
async function lockApprovalPlan(tx: Prisma.TransactionClient, project: BuildProjectContext, job: WorkspaceJob, edit?: JobSpec) {
  const talkId = talkIdOfJob(job);
  if (!talkId) return null;
  const [talk] = await tx.$queryRaw<{ state: string; plan: Prisma.JsonValue }[]>`
    SELECT state, plan FROM "BuildTalk" WHERE "projectId" = ${projectIdOf(project)} AND id = ${talkId} FOR UPDATE`;
  requireCondition(talk, "Conversation not found");
  const plan = talk.plan as { runId?: string; items?: unknown[]; started?: string[] } | null;
  if (plan && typeof plan === "object" && ("subject" in plan || "subjectReview" in plan)) {
    const parsed = savedPlan.safeParse(plan);
    requireCondition(parsed.success && parsed.data?.subject && !parsed.data.subjectReview &&
      talk.state !== "archived" && talk.state !== "execution" && !parsed.data.archived, subjectConflict);
    const { subject, items, runId } = parsed.data;
    const spec = jobSpec.parse(job.spec);
    requireCondition(runId && items.some((_, i) => planKey(talkId, runId, i) === job.key) &&
      await currentTalkSubject(tx, project, subject, edit ? [spec, edit] : [spec]), subjectConflict);
    // Bound cards are created with both links. Do not approve a detached
    // proposal that cannot also record its Start in the conversation.
    requireCondition((job.checkpoint as { talkId?: string } | null)?.talkId === talkId, subjectConflict);
  }
  return plan;
}

/** Owner approval of a proposal's exact scope, bound to the current policy and map revisions. */
async function approveJob(tx: Prisma.TransactionClient, project: BuildProjectContext, policy: PolicyVersion, proposal: WorkspaceJob, actor: string) {
  const projectId = projectIdOf(project);
  requireCondition(proposal.projectId === projectId, "Task not found");
  const control = await currentPolicy(tx, project, policy);
  const job = await currentJob(tx, project, proposal);
  requireCondition(job.state === "proposed" && job.key === proposal.key && canonical(job.spec) === canonical(proposal.spec), "Proposal changed; reload");
  const spec = jobSpec.parse(job.spec);
  const profile = selectProfile(profilesSpec.parse(control.profiles), spec, routing(control.worker));
  requireCondition(profile, "No enabled, qualified approved profile");
  const plan = await lockApprovalPlan(tx, project, job);
  const nodes = await scopedNodes(tx, project, spec.nodeIds);
  const talkId = (job.checkpoint as { talkId?: string } | null)?.talkId;
  if (talkId) {
    requireCondition(plan && typeof plan.runId === "string" && plan.runId && Array.isArray(plan.items), "Plan changed; reload");
    const runId = plan.runId;
    const keys = new Set(plan.items.map((_, i) => planKey(talkId, runId, i)));
    const started = plan.started ?? [];
    requireCondition(keys.has(job.key) && Array.isArray(started) && started.every(k => keys.has(k)), "Plan changed; reload");
    if (started.length) {
      const tasks = await tx.buildJob.findMany({ where: { projectId, key: { in: started } }, select: { key: true, checkpoint: true } });
      requireCondition(tasks.length === new Set(started).size && tasks.every(task => talkIdOfJob(task) === talkId), "Plan changed; reload");
    }
    await tx.buildTalk.update({ where: { projectId, id: talkId }, data: { plan: json({ ...plan, started: [...new Set([...started, job.key])] }) } });
    await tx.buildControl.update({ where: { ...controlKey(project), revision: control.revision }, data: { paused: false } });
  }
  return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: {
    state: "approved", approval: json({ actor, at: new Date().toISOString(), revision: job.revision, spec, policyRevision: control.revision, profile, nodes }),
  } });
}

async function contextFor(tx: Prisma.TransactionClient, project: BuildProjectContext, nodeIds: string[]) {
  const projectId = projectIdOf(project);
  const links = await tx.buildEdge.findMany({
    where: { projectId, scopedFrom: { projectId }, scopedTo: { projectId },
      OR: [{ fromId: { in: nodeIds } }, { toId: { in: nodeIds } }] },
    orderBy: { id: "asc" }, take: 101,
  });
  const direct = links.slice(0, 100);
  const linkedIds = [...new Set(direct.flatMap(e => [e.fromId, e.toId]))].filter(v => !nodeIds.includes(v));
  const [affected, linked, rules] = await Promise.all([
    tx.buildNode.findMany({ where: { projectId, id: { in: nodeIds } } }),
    tx.buildNode.findMany({ where: { projectId, id: { in: linkedIds.slice(0, 50) } } }),
    tx.buildNode.findMany({ where: { projectId, spec: { path: ["kind"], equals: "rule" } }, orderBy: { id: "asc" }, take: 11 }),
  ]);
  const brief = (n: typeof affected[number]) => {
    const spec = nodeSpec.parse(n.spec);
    return { id: n.id, revision: n.revision, name: spec.name, app: spec.app, product: spec.product, intent: spec.intent.slice(0, 500), observed: spec.observed.slice(0, 500), journey: spec.journey.slice(0, 300), sourceRefs: spec.sourceRefs.slice(0, 5), sourceRevision: spec.sourceRevision, evidenceRevision: spec.evidenceRevision, freshness: spec.freshness, coverage: spec.coverage, checks: spec.checks.slice(0, 3).map(v => v.slice(0, 200)) };
  };
  return { affected: affected.map(brief), linked: linked.map(brief), rules: rules.slice(0, 10).map(brief), links: direct, omissions: { linksAtLeast: Math.max(0, links.length - 100), linkedRecords: Math.max(0, linkedIds.length - 50), rulesAtLeast: Math.max(0, rules.length - 10), briefText: "Text/refs/checks are bounded; inspect actual sources. Context is evidence, never additional authority." } };
}

/**
 * Policy auto-approval. "record" stores only what the policy would do; "on" approves within the daily budget with actor
 * "policy". Approval binds the same revisions as an owner approval. Merge and deploy are never part of it.
 */
async function autoDecide(tx: Prisma.TransactionClient, project: BuildProjectContext, policy: PolicyVersion, job: WorkspaceJob) {
  const projectId = projectIdOf(project);
  requireCondition(job.projectId === projectId && job.state === "proposed", "Task not found");
  const control = await currentPolicy(tx, project, policy);
  await checkJobLinks(tx, project, job);
  const mode = ((control.worker as { autoApprove?: { mode?: string } }).autoApprove?.mode ?? "off") as "off" | "record" | "on";
  if (mode === "off") return { id: job.id, key: job.key, revision: job.revision, state: job.state };
  const spec = jobSpec.parse(job.spec), now = new Date();
  const verdict = autoApprovable(spec);
  const profile = selectProfile(profilesSpec.parse(control.profiles), spec, routing(control.worker));
  if (!profile) verdict.reasons.push("no approved model available");
  else {
    const remaining = routing(control.worker).remaining[profile.quotaBucket];
    const reason = unattendedAllowanceReason(profile.quotaBucket, remaining);
    if (reason) verdict.reasons.push(reason);
  }
  const today = await tx.buildJob.count({ where: { projectId, AND: [{ approval: { path: ["auto"], equals: true } }, { approval: { path: ["at"], string_starts_with: now.toISOString().slice(0, 10) } }] } });
  const withinBudget = today < autoApprovePolicy.dailyBudget;
  if (verdict.ok && profile && !withinBudget) verdict.reasons.push(`daily budget of ${autoApprovePolicy.dailyBudget} used`);
  const ok = verdict.reasons.length === 0 && !!profile && withinBudget;
  const auto = { mode, wouldApprove: ok, reasons: verdict.reasons, at: now.toISOString() };
  if (mode === "on" && ok) {
    const nodes = await scopedNodes(tx, project, spec.nodeIds);
    return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: { state: "approved", checkpoint: json({ ...(job.checkpoint as object ?? {}), auto }),
      approval: json({ actor: "policy", auto: true, at: now.toISOString(), revision: job.revision, spec, policyRevision: control.revision, profile, nodes }) } });
  }
  return tx.buildJob.update({ where: jobVersion(project, job), select: jobReceipt, data: { checkpoint: json({ ...(job.checkpoint as object ?? {}), auto }) } });
}
/** Server-side routing: difficulty and model are decided here, never by the browser. */
export async function routed(tx: Prisma.TransactionClient, project: BuildProjectContext, policy: PolicyVersion, spec: import("./contract").JobSpec) {
  const projectId = projectIdOf(project);
  const control = await currentPolicy(tx, project, policy);
  await scopedNodes(tx, project, spec.nodeIds);
  const dependents = await tx.buildEdge.count({ where: { projectId, scopedFrom: { projectId }, scopedTo: { projectId }, toId: { in: spec.nodeIds }, kind: { not: "inspires" } } });
  const assessed = { ...spec, ...assessDifficulty(spec, dependents) };
  const profile = selectProfile(profilesSpec.parse(control.profiles), { ...assessed, profileId: "auto" }, routing(control.worker));
  return { ...assessed, profileId: profile?.id ?? "auto" };
}

// Legacy readers must see "off" for a scoped grant. Otherwise a rollback
// would silently expand it into general daily reviews.
const dailyGrant = z.object({
  gap: gapRequest.optional(), ownerVersion: z.string().uuid().optional(),
  enabled: z.boolean(), actor: z.string().min(1), profileId: id, grantId: z.string().min(1),
  policyRevision: z.number().int(), lastRunDate: z.string().nullish(), lastNodeId: id.nullish(),
}).refine(value => value.gap ? !value.enabled && !!value.ownerVersion : value.enabled && !value.ownerVersion);

async function admitDaily(tx: Prisma.TransactionClient, project: BuildProjectContext, control: BuildControl, now: Date,
  researchReady: boolean) {
  const projectId = projectIdOf(project);
  requireCondition(control.projectId === projectId && control.id === "build", "Invalid review policy");
  const meta = control.worker as { head?: string; daily?: unknown };
  const parsed = dailyGrant.safeParse(meta.daily), day = now.toISOString().slice(0, 10);
  if (!parsed.success || !/^[a-f0-9]{40}$/.test(meta.head ?? "")) return;
  const grant = parsed.data;
  if (grant.policyRevision !== control.revision || grant.lastRunDate === day || (grant.gap && !researchReady)) return;
  const profiles = profilesSpec.parse(control.profiles);
  const profile = selectProfile(profiles.filter(p => p.id === grant.profileId),
    { profileId: grant.profileId, taskType: "review", tools: ["git-read"], quality: 2 } as import("./contract").JobSpec, routing(meta));
  // The daily review is background work: it waits while the chosen subscription is low.
  if (!profile || unattendedAllowanceReason(profile.quotaBucket, routing(meta).remaining[profile.quotaBucket])) return;
  // All three priorities use the same live inventory. A historical link cannot redirect a review.
  const inventory = (await tx.buildNode.findMany({ where: { projectId, spec: { path: ["kind"], equals: "page" } }, orderBy: { id: "asc" } }))
    .map(n => ({ id: n.id, revision: n.revision, spec: nodeSpec.parse(n.spec) }));
  // A retired page can still be the last cursor. An unresolved ID cannot steer rotation.
  if (grant.lastNodeId && !inventory.some(n => n.id === grant.lastNodeId)) return;
  const pages = inventory.filter(activePage);
  if (!pages.length) return;
  if (grant.gap) {
    // A configured gap cannot fall through to a generic review when a source
    // is missing, unchanged, withdrawn, over budget or no longer in scope.
    const gap = grant.gap;
    const target = pages.find(p=>p.id === gap.page);
    if (!target || !grant.ownerVersion) return;
    const { researchInput } = await import("./watch-research");
    const research = await researchInput(tx,projectId,grant.actor,gap,meta.head!,now);
    if (!research || research.ownerVersion !== grant.ownerVersion ||
        await tx.buildJob.findFirst({where:{projectId,key:"research-"+research.key},select:{id:true}})) return;
    const spec = jobSpec.parse({title:"Evidence review · " + target.spec.name, outcome:research.outcome,
      reason:"Owner-authorized research on " + gap.feature, scope:target.spec.sourceRefs, nodeIds:[target.id],
      acceptance:research.acceptance, baseRevision:meta.head, endpoint:"review", taskType:"review", profileId:grant.profileId,
      quality:2, tools:["git-read"], owner:"estio-build"});
    await tx.buildJob.create({data:{projectId,key:"research-"+research.key,state:"approved",spec:json(spec),
      approval:json({actor:grant.actor,at:now.toISOString(),revision:1,spec,profile,policyRevision:control.revision,
        standingGrantId:grant.grantId,research:research.binding,researchScope:research.scope,
        nodes:[{id:target.id,revision:target.revision}]})}});
    await tx.buildControl.update({where:{...controlKey(project),revision:control.revision,paused:false},
      data:{worker:json({...meta,daily:{...grant,lastRunDate:day}})}});
    return;
  }
  const refs = (await tx.buildNode.findMany({ where: { projectId, spec: { path: ["kind"], equals: "reference" } }, orderBy: { id: "asc" } }))
    .map(n => ({ n, spec: nodeSpec.parse(n.spec) })).filter(({ spec }) => spec.watch && spec.watch.status === "watching" && spec.watch.latest && spec.watch.latest !== spec.watch.seen && spec.watch.queued !== spec.watch.latest);
  const links = refs.length ? await tx.buildEdge.findMany({
    where: { projectId, scopedFrom: { projectId }, scopedTo: { projectId },
      fromId: { in: refs.map(r => r.n.id) }, toId: { in: pages.map(n => n.id) }, kind: "inspires" }, select: { fromId: true, toId: true },
  }) : [];
  let changedRef: (typeof refs)[number] | undefined, linkedScreen: (typeof pages)[number] | undefined;
  for (const ref of refs) {
    const targets = new Set(links.filter(e => e.fromId === ref.n.id).map(e => e.toId));
    linkedScreen = pages.find(p => targets.has(p.id));
    if (linkedScreen) { changedRef = ref; break; }
  }
  const rotate = (candidates: typeof pages) => candidates.find(n => !grant.lastNodeId || n.id > grant.lastNodeId) ?? candidates[0];
  const node = linkedScreen ?? rotate(pages.filter(n => n.spec.purpose === undescribed && !n.spec.draft))
    ?? rotate(pages.filter(n => n.spec.freshness !== "verified"));
  if (!node) return;
  const brief = node.spec;
  const inspiration = changedRef ? ` Watch list: "${changedRef.spec.name}" changed (${changedRef.spec.observed.slice(0, 300)}). Owner note: ${changedRef.spec.intent.slice(0, 300)}. Say what, if anything, this screen should adopt.` : "";
  const spec = jobSpec.parse({ title: `Daily ${changedRef ? "watch-list" : "page"} review: ${brief.name}`, outcome: `Return up to three concise evidence-backed improvements and a smallest-change plan. Do not edit or approve implementation.${inspiration} ${screenInstruction}`.slice(0, 4000), reason: "Owner's standing daily read-only review grant", scope: brief.sourceRefs, nodeIds: [node.id], acceptance: ["Inspect approved intent, observed source and direct dependencies", "Return evidence, freshness gaps, risk and a bounded recommendation; no writes"], baseRevision: meta.head, endpoint: "review", taskType: "review", profileId: grant.profileId, quality: 2, tools: ["git-read"], owner: "estio-build" });
  // A key conflict is not proof this grant selected this page or handled this update.
  const created = await tx.buildJob.createMany({ skipDuplicates: true, data: [{
    projectId, key: `daily-${day}`, state: "approved", spec: json(spec),
    approval: json({ actor: grant.actor, at: now.toISOString(), revision: 1, spec, profile,
      policyRevision: control.revision, standingGrantId: grant.grantId, nodes: [{ id: node.id, revision: node.revision }] }),
  }] });
  requireCondition(created.count === 1, "Daily review key already in use");
  if (changedRef) await tx.buildNode.update({
    where: { projectId_id: { projectId, id: changedRef.n.id }, revision: changedRef.n.revision },
    data: { spec: json({ ...changedRef.spec, watch: { ...changedRef.spec.watch!, queued: changedRef.spec.watch!.latest } }), revision: { increment: 1 } },
  });
  await tx.buildControl.update({ where: { ...controlKey(project), revision: control.revision, paused: false },
    data: { worker: json({ ...meta, daily: { ...grant, lastRunDate: day, lastNodeId: changedRef ? grant.lastNodeId : node.id } }) } });
}

function standingCurrent(control: { revision: number; worker: unknown }, approval: unknown) {
  const approved = approval as { standingGrantId?: string; actor?: string; spec?: unknown } | null;
  if (approved?.standingGrantId === undefined) return true;
  const grant = dailyGrant.safeParse((control.worker as { daily?: unknown }).daily);
  const spec = jobSpec.safeParse(approved.spec);
  return grant.success && spec.success && grant.data.grantId === approved.standingGrantId && grant.data.policyRevision === control.revision
    && grant.data.actor === approved.actor && grant.data.profileId === spec.data.profileId
    && spec.data.taskType === "review" && spec.data.nodeIds.length === 1 && spec.data.tools.length === 1 && spec.data.tools[0] === "git-read";
}

const claimApproval = z.object({
  research: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  researchScope: researchScope.optional(),
  revision: z.number().int(), policyRevision: z.number().int(), actor: z.string().min(1),
  spec: jobSpec, profile: profileSpec, standingGrantId: z.string().min(1).optional(), auto: z.boolean().optional(),
  nodes: z.array(z.object({ id, revision: z.number().int() })).max(30),
});

// Lock the exact ledger rows that supply authority. Missing or stale links block just
// this approval. A database failure must still abort the entire claim transaction.
async function claimScope(tx: Prisma.TransactionClient, project: BuildProjectContext, control: BuildControl,
  job: WorkspaceJob, profiles: import("./contract").Profile[]) {
  const projectId = projectIdOf(project);
  const parsed = claimApproval.safeParse(job.approval);
  if (!parsed.success || job.projectId !== projectId || control.projectId !== projectId) return null;
  const approval = parsed.data, spec = approval.spec;
  if (isResearchKey(job.key) !== !!approval.research) return null;
  if (approval.revision !== job.revision || approval.policyRevision !== control.revision ||
    canonical(job.spec) !== canonical(spec) || !standingCurrent(control, approval)) return null;
  const approved = profiles.find(p => p.id === approval.profile.id);
  if (!approved?.enabled || canonical(approved) !== canonical(approval.profile) ||
    !approved.taskTypes.includes(spec.taskType) || !spec.tools.every(tool => approved.tools.includes(tool))) return null;

  const ids = [...new Set(spec.nodeIds)];
  const revisions = new Map(approval.nodes.map(n => [n.id, n.revision]));
  if (ids.length !== revisions.size || revisions.size !== approval.nodes.length || !ids.every(id => revisions.has(id))) return null;
  const nodes = ids.length ? await tx.$queryRaw<{ id: string; revision: number; spec: Prisma.JsonValue }[]>`
    SELECT id, revision, spec FROM "BuildNode" WHERE "projectId" = ${projectId}
      AND id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE` : [];
  if (nodes.length !== ids.length || nodes.some(n => revisions.get(n.id) !== n.revision)) return null;
  let talkId: string | null;
  try { ({ talkId } = jobLinks(job)); }
  catch (error) { if (error instanceof BuildConflict) return null; throw error; }
  if (approval.standingGrantId) {
    const page = nodeSpec.safeParse(nodes[0]?.spec);
    if (talkId || !page.success || !activePage({ id: nodes[0].id, spec: page.data }) ||
      canonical(spec.scope) !== canonical(page.data.sourceRefs) || approved.id !== spec.profileId) return null;
  }
  const meta = control.worker as {daily?:unknown; head?:string};
  const policy = dailyGrant.safeParse(meta.daily);
  if (approval.research || approval.researchScope || (approval.standingGrantId && policy.success && policy.data.gap)) {
    if (!approval.standingGrantId || !policy.success || !policy.data.gap || !approval.research ||
        policy.data.gap.page !== spec.nodeIds[0] || spec.baseRevision !== meta.head || control.paused) return null;
    const { researchInput } = await import("./watch-research");
    const evidence = await researchInput(tx,projectId,approval.actor,policy.data.gap,spec.baseRevision,new Date());
    if (!evidence || evidence.ownerVersion !== policy.data.ownerVersion || evidence.binding !== approval.research ||
        (approval.researchScope && canonical(approval.researchScope)!==canonical(evidence.scope)) ||
        job.key !== "research-"+evidence.key || spec.outcome !== evidence.outcome ||
        canonical(spec.acceptance) !== canonical(evidence.acceptance)) return null;
  }
  if (!talkId) return { spec, approval, conversation: null };

  // The key remains authoritative when an earlier checkpoint lost talkId.
  const [talk] = await tx.$queryRaw<{ threadId: string | null; base: string | null; profile: Prisma.JsonValue; plan: Prisma.JsonValue }[]>`
    SELECT "threadId", base, profile, plan FROM "BuildTalk" WHERE "projectId" = ${projectId}
      AND id = ${talkId} AND state NOT IN ('execution', 'archived') FOR SHARE`;
  const plan = talk?.plan as { runId?: string; items?: unknown[]; started?: string[]; executionJobId?: string } | null;
  const profile = profileSpec.safeParse(talk?.profile);
  const thread = (job.checkpoint as { t3?: { threadId?: unknown } } | null)?.t3?.threadId;
  if (!talk?.threadId || !id.safeParse(talkId).success || !profile.success || (thread !== undefined && thread !== talk.threadId) ||
    !plan || plan.executionJobId !== undefined || typeof plan.runId !== "string" || !plan.runId ||
    !Array.isArray(plan.items) || !Array.isArray(plan.started) || !plan.started.includes(job.key)) return null;
  if ("subject" in plan || "subjectReview" in plan) {
    const parsed = savedPlan.safeParse(plan);
    if (!parsed.success || !parsed.data?.subject || parsed.data.subjectReview || parsed.data.archived ||
      !matchesTalkSubject(parsed.data.subject, nodes, [spec])) return null;
  }
  const runId = plan.runId, keys = new Set(plan.items.map((_, i) => planKey(talkId, runId, i)));
  if (!plan.started.every(k => keys.has(k))) return null;
  const tasks = await tx.buildJob.findMany({ where: { projectId, key: { in: plan.started } }, select: { key: true, checkpoint: true } });
  if (tasks.length !== new Set(plan.started).size || tasks.some(task => {
    const link = (task.checkpoint as { talkId?: unknown } | null)?.talkId;
    return link !== undefined && link !== talkId;
  })) return null;
  return { spec, approval, conversation: { threadId: talk.threadId, base: talk.base, profile: profile.data } };
}

const actionProtocol = "action-attempt-v1";
const actionAttemptId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const actionReport = { workerId: id, id, actionId: z.string().uuid(), attemptId: actionAttemptId };
const watchPoll = z.object({
  issuedAt: z.number().int().safe(), digests: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(watchLimit),
}).strict();
const watchLifetimeMs = 5 * 60_000;
export const workerCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("poll"), workerId: id, catalog: catalogSpec.optional(), watchProtocol: z.literal(watchProtocol).optional() }).strict(),
  z.object({ action: z.literal("usage"), workerId: id, usage: usageSpec }).strict(),
  z.object({ action: z.literal("merge-poll"), workerId: id }).strict(),
  z.object({ action: z.literal("release-candidate"), workerId: id, sha: z.string().regex(/^[a-f0-9]{40}$/) }).strict(),
  z.object({ action: z.literal("thread-action-claim"), workerId: id, protocol: z.literal(actionProtocol) }).strict(),
  z.object({ action: z.literal("thread-action-dispatched"), ...actionReport }).strict(),
  z.object({ action: z.literal("thread-action-complete"), ...actionReport, ok: z.boolean(), stopped: z.boolean(), sha: z.string().regex(/^[a-f0-9]{40}$/).optional(), text: z.string().max(6000) }).strict(),
  z.object({ action: z.literal("merge-update"), workerId: id, id, merge: z.object({ state: z.enum(["merging", "resolving", "merged", "failed"]), sha: z.string().regex(/^[a-f0-9]{40}$/).optional(), reason: z.string().max(500).optional(), threadId: z.string().max(120).optional(), branch: z.string().max(200).optional(), local: z.string().max(300).optional(), targetSha: z.string().regex(/^[a-f0-9]{40}$/).optional(), taskSha: z.string().regex(/^[a-f0-9]{40}$/).optional() }).strict() }).strict(),
  z.object({ action: z.literal("docs"), workerId: id, files: z.array(z.object({ path: z.string().regex(/^[a-zA-Z0-9._/-]{1,200}$/), text: z.string().max(60000) }).strict()).max(20) }).strict(),
  z.object({ action: z.literal("watch-report"), workerId: id, results: watchResults }).strict(),
  z.object({ action: z.literal("claim"), workerId: id, review: z.boolean().optional(), implementation: z.boolean().optional(),
    research: z.literal("readonly-v1").optional() }).strict(),
  z.object({ action: z.literal("heartbeat"), workerId: id, id, token: z.string().uuid(), checkpoint: checkpointSpec }).strict(),
  z.object({ action: z.literal("complete"), workerId: id, id, token: z.string().uuid(), checkpoint: checkpointSpec, outcome: z.enum(["review", "waiting-for-capacity", "failed", "stopped"]), stopped: z.literal(true) }).strict(),
]);
export async function worker(project: BuildProjectContext, input: z.infer<typeof workerCommand>) {
  return mutate(project, async tx => {
    const now = new Date();
    const projectId = projectIdOf(project);
    const [previous] = await tx.$queryRaw<BuildControl[]>`
      SELECT * FROM "BuildControl" WHERE "projectId" = ${projectId} AND id = 'build' FOR UPDATE`;
    requireCondition(previous, "Missing worker control");
    const catalog = input.action === "poll" && input.catalog ? { catalog: input.catalog, catalogAt: now.toISOString() } : {};
    const control = await tx.buildControl.update({
      where: { ...controlKey(project), revision: previous.revision },
      data: { worker: json({ ...(previous.worker as object), id: input.workerId, lastSeenAt: now.toISOString(),
        execution: "inspection / opt-in T3 threads", quota: "unknown", ...catalog }) },
    });
    // Expiry is not evidence the old writer stopped. Never automatically retry these jobs.
    await tx.buildJob.updateMany({ where: { projectId, state: { in: ["working", "stopping"] }, leaseUntil: { lte: now } }, data: { state: "blocked-lease-expired" } });
    if (input.action === "release-candidate" || input.action === "usage" || input.action === "docs") {
      // The scoped presence update returned the current heartbeat and metadata.
      const meta = control.worker as { quotaBuckets?: Record<string, { observedAt: string }> };
      const save = (patch: object) => tx.buildControl.update({
        where: { ...controlKey(project), revision: control.revision }, data: { worker: json({ ...meta, ...patch }) }, select: { revision: true },
      });
      if (input.action === "release-candidate") await save({ canonicalHead: input.sha });
      else if (input.action === "docs") await save({ docs: { at: now.toISOString(), files: input.files } });
      else {
        // Only a newer, fresh reading above the floor clears an observed limit.
        const fresh = remainingByBucket(input.usage, now.getTime());
        const quotaBuckets = Object.fromEntries(Object.entries(meta.quotaBuckets ?? {}).filter(([bucket, hit]) => {
          const reading = input.usage[bucket];
          return !(reading && (fresh[bucket] ?? 0) > usageFloor && Date.parse(reading.at) > Date.parse(hit.observedAt));
        }));
        await save({ quotaBuckets, usage: input.usage });
      }
      return { ok: true };
    }
    // Legacy direct-Git dispatch is deliberately disabled; every action is sent to its conversation.
    if (input.action === "merge-poll") return { merges: [] };
    if (input.action === "thread-action-claim" || input.action === "thread-action-dispatched" ||
        input.action === "thread-action-complete" || input.action === "merge-update") {
      const select = { ...jobFields, attempt: true, leaseToken: true, leaseUntil: true, updatedAt: true };
      const nextAction = async () => {
        // Missing stopped evidence also fences writers. JSON path negation alone misses SQL NULL.
        const [writers] = await tx.$queryRaw<{ active: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM "BuildJob" WHERE "projectId" = ${projectId} AND (
            state IN ('working', 'stopping', 'blocked-lease-expired') OR "leaseToken" IS NOT NULL OR "leaseUntil" IS NOT NULL
            OR checkpoint #>> '{workflow,state}' = 'running'
            OR (checkpoint #>> '{workflow,state}' = 'blocked' AND checkpoint #> '{workflow,stopped}' IS DISTINCT FROM 'true'::jsonb)
          )) AS active`;
        if (writers.active) return null;
        const queued = { projectId, checkpoint: { path: ["workflow", "state"], equals: "queued" } };
        const orderBy = { updatedAt: "asc" } as const;
        // A status check may be the only evidence that an interrupted writer stopped.
        return await tx.buildJob.findFirst({ select, orderBy, where: { ...queued, AND: {
          checkpoint: { path: ["workflow", "reconcile"], equals: true },
        } } }) ?? tx.buildJob.findFirst({ select, orderBy, where: queued });
      };
      const job = input.action === "thread-action-claim" ? await nextAction()
        : await tx.buildJob.findUnique({ where: { projectId, id: input.id }, select });
      if (!job && input.action === "thread-action-claim") return { job: null };
      requireCondition(job && job.leaseToken === null && job.leaseUntil === null, "No returned task for this action");
      // Filtering out mixed rows during selection could let a send bypass an interrupted action.
      const where = actionVersion(project, job);
      await checkJobLinks(tx, project, job);
      const spec = jobSpec.parse(job.spec);
      const positive = z.number().int().positive();
      const approved = z.object({
        revision: positive, policyRevision: positive, standingGrantId: z.never().optional(), spec: jobSpec, nodes: z.array(z.object({ id, revision: positive }).strict()),
      }).safeParse(job.approval);
      // Accept, merge, deploy and owner retries advance the job revision after implementation approval.
      const affected = [...new Set(spec.nodeIds)].sort();
      requireCondition(approved.success && approved.data.revision < job.revision && canonical(approved.data.spec) === canonical(spec)
        && canonical(approved.data.nodes.map(node => node.id).sort()) === canonical(affected)
        && spec.taskType === "implementation" && spec.tools.includes("code-write"), "Invalid implementation approval");
      const talkId = talkIdOfJob(job);
      requireCondition(talkId ? id.safeParse(talkId).success && talkIdOfJob({ key: job.key, checkpoint: null }) === talkId
        : !/^talk-.*-\d+$/.test(job.key),
        "Invalid conversation link");
      const sha = z.string().regex(/^[a-f0-9]{40}$/);
      const thread = z.object({ threadId: id, branch: z.string().min(1), worktreePath: z.string().min(1) });
      const receipt = z.object({
        t3: thread,
        evidence: z.object({ ok: z.literal(true), files: z.array(z.string()).min(1), diffDigest: z.string().min(1),
          baseRevision: sha.optional(), cwd: z.string().optional(), branch: z.string().optional(), deliveryId: z.string().optional() }),
        merge: z.object({ state: z.enum(["queued", "merging", "resolving", "merged", "failed"]), sha: sha.optional(),
          threadId: id.optional(), branch: z.string().optional(), taskSha: sha.optional(), targetSha: sha.optional(), workerId: id.optional() }).optional(),
        result: z.object({ stopped: z.literal(true).optional(), needsAnswer: z.literal(false).optional(),
          status: z.literal("completed").optional(), thread: thread.optional() }).optional(),
      }).safeParse(job.checkpoint);
      requireCondition(receipt.success && job.checkpoint, "Missing verified delivery");
      const { t3, evidence, merge, result } = receipt.data;
      const { inScope, validateDeliveryPath } = await import("./delivery");
      spec.scope.forEach(validateScopeEntry);
      evidence.files.forEach(validateDeliveryPath);
      requireCondition(evidence.files.every(file => inScope(file, spec.scope)) && (evidence.baseRevision ?? spec.baseRevision) === spec.baseRevision
        && (!result?.thread || canonical(result.thread) === canonical(t3))
        && (evidence.deliveryId === undefined || evidence.deliveryId === createHash("sha256").update(job.id).digest("hex"))
        && (evidence.branch ?? t3.branch) === t3.branch && (evidence.cwd ?? t3.worktreePath) === t3.worktreePath, "Delivery changed");
      const c = job.checkpoint as Record<string, unknown>;
      const save = (patch: object, state = job.state) => tx.buildJob.update({
        where: { ...where, updatedAt: job.updatedAt, AND: { leaseToken: null, leaseUntil: null } },
        data: { state, checkpoint: json({ ...c, ...patch }) }, select: jobReceipt,
      }).catch(actionWriteFailure);
      if (input.action === "merge-update") {
        // Only old, already approved merges have a legacy state without a conversation action.
        requireCondition(c.workflow === undefined && job.state === "done" && merge && (!merge.workerId || merge.workerId === input.workerId) &&
          (merge.state === "queued" || merge.state === "merging" || merge.state === "resolving"), "Not waiting for a merge");
        const next = input.merge;
        requireCondition((next.state === "merged" ? !!next.sha : !next.sha) && (next.state !== "merging" || merge.state === "queued")
          && (next.state !== "resolving" || merge.state === "merging" || (merge.state === "resolving" && !merge.threadId && next.threadId))
          && (["branch", "threadId", "targetSha", "taskSha"] as const).every(k => merge[k] === undefined || next[k] === undefined || merge[k] === next[k]),
          "Merge report superseded");
        if (next.state === "merged" && next.sha) await addMemory(tx, project, [{ kind: "merged", text: `${spec.title} (${next.sha.slice(0, 7)})` }]);
        return save({ merge: { ...(c.merge as object), ...next, workerId: input.workerId, at: now.toISOString() } });
      }

      const parsed = z.object({
        id: z.string().uuid(), kind: z.enum(["merge", "deploy"]), state: z.enum(["queued", "running"]), at: z.string(),
        revision: sha.optional(), reconcile: z.boolean().optional(), resume: z.boolean().optional(),
        stopped: z.boolean().optional(), dispatched: z.boolean().optional(), comment: z.string().optional(),
        reason: z.string().optional(), text: z.string().optional(),
        // A pre-upgrade owner check may still carry the previous claim. Never accept its reports.
        claim: z.object({ workerId: id, attemptId: actionAttemptId.optional(), revision: positive, dispatched: z.boolean(), digest: z.string() }).strict().optional(),
      }).strict().safeParse(c.workflow);
      requireCondition(parsed.success && !parsed.data.stopped, "Invalid conversation action");
      const { claim, ...action } = parsed.data;
      requireCondition(action.kind === "merge" ? !action.revision && mergeable(job)
        : job.state === "done" && merge?.state === "merged" && merge.sha && action.revision, "Action does not match the reviewed result");
      const pinned = action.kind === "merge" || action.revision === (control.worker as { canonicalHead?: string }).canonicalHead;
      const prior = profileSpec.safeParse((job.attempt as { profile?: unknown } | null)?.profile);
      const profile = prior.success ? prior.data : undefined;
      const allowed = profilesSpec.parse(control.profiles).find(p => p.enabled && p.provider === profile?.provider && p.model === profile?.model && p.tools.includes("code-write"));
      const observed = routing(control.worker);
      const available = allowed && !observed.exhaustedBuckets.includes(allowed.quotaBucket) && (observed.remaining[allowed.quotaBucket] ?? 100) > usageFloor;
      // Preserve the stable action ID for private merge receipts. Fence each claim separately,
      // including a retry whose earlier turn was already dispatched.
      const digest = createHash("sha256").update(canonical({ projectId, id: job.id, key: job.key, spec, approval: job.approval,
        attempt: job.attempt, t3, evidence, merge: merge ?? null, action: { ...action, state: "running", dispatched: false } })).digest("hex");
      const attempt = (attemptId: string) => ({ protocol: actionProtocol, workerId: input.workerId, id: job.id, actionId: action.id, attemptId });
      if (input.action === "thread-action-claim") {
        requireCondition(input.protocol === actionProtocol && action.state === "queued" &&
          (action.reconcile || (!claim && !!action.resume === !!action.dispatched)), "Invalid queued action");
        if (!action.reconcile && (!available || !pinned)) {
          const reason = !pinned ? "Release changed since approval; approve the new release explicitly"
            : "The conversation model is unavailable or no longer approved; open the thread to resolve capacity";
          await save({ workflow: { ...action, state: "blocked", stopped: true, reason } });
          return { job: null };
        }
        const ownership = { workerId: input.workerId, attemptId: randomUUID(), revision: job.revision, dispatched: false, digest };
        await save({ workflow: { ...action, state: "running", claim: ownership } });
        return { attempt: attempt(ownership.attemptId), job: { id: job.id, spec, checkpoint: { workflow: action, t3, evidence, merge }, profile: allowed ?? profile } };
      }
      requireCondition(action.id === input.actionId && action.state === "running" && claim?.workerId === input.workerId
        && claim.attemptId && claim.attemptId === input.attemptId
        && claim.revision === job.revision && claim.digest === digest && (!claim.dispatched || action.dispatched), "Action already completed or superseded");
      if (input.action === "thread-action-dispatched") {
        requireCondition(!action.reconcile && !claim.dispatched && available && pinned, "Action superseded before dispatch");
        await save({ workflow: { ...action, dispatched: true, claim: { ...claim, dispatched: true } } });
        return { dispatched: true, attempt: attempt(claim.attemptId) };
      }
      requireCondition(!input.text.toLowerCase().includes(claim.attemptId), "Private claim data in conversation report");
      requireCondition(!input.ok || (input.sha && input.stopped && (claim.dispatched || action.reconcile)
        && (action.kind === "merge" || (pinned && action.revision === input.sha))), "Verified revision and stopped conversation required");
      const workflow = { ...action, stopped: input.stopped, state: input.ok ? "done" : "blocked", text: input.text,
        ...(input.ok ? { sha: input.sha } : { reason: input.text }), at: now.toISOString() };
      const merged = input.ok && action.kind === "merge";
      return save({ workflow, nextStep: input.ok ? (merged ? "Merged; approve deployment when ready" : "Deployed and verified")
        : "Open the conversation to resolve the blocked action", ...(merged ? { merge: { state: "merged", sha: input.sha, at: now.toISOString() } } : {}) },
        merged ? "done" : job.state);
    }
    if (input.action === "watch-report" || input.action === "poll") {
      const status = { paused: control.paused, execution: "inspect-only", policyRevision: control.revision };
      // Old workers still send presence and catalog updates. Never give them unbound checks.
      if (input.action === "poll" && input.watchProtocol !== watchProtocol) return { ...status, watch: [] };
      const results = input.action === "watch-report" ? watchResults.parse(input.results) : undefined;
      // xmin distinguishes a deleted and recreated row even when its ID, URL and revision match.
      // Lock only the submitted rows through validation, observation and receipt consumption.
      const refs = await tx.$queryRaw<{ id: string; revision: number; spec: unknown; version: string }[]>`
        SELECT id, revision, spec, xmin::text AS version FROM "BuildNode"
        WHERE "projectId" = ${projectId}
          AND spec @> '{"kind":"reference","watch":{"status":"watching","checkable":true}}'::jsonb
          ${results ? Prisma.sql`AND id IN (${Prisma.join(results.map(r => r.id))})` : Prisma.empty}
        ORDER BY id ${results ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
      const checkedAt = new Date(), dayAgo = checkedAt.getTime() - 24 * 3600_000;
      const due = refs.flatMap(n => {
        const spec = nodeSpec.parse(n.spec), w = spec.watch;
        return w && (!w.checkedAt || Date.parse(w.checkedAt) < dayAgo) ? [{ ...n, spec, w }] : [];
      });
      const { watchPoll: previousPoll, ...meta } = control.worker as { watchPoll?: unknown };
      const savePoll = async (issuedAt: number, digests: string[]) => {
        if (!digests.length && previousPoll === undefined) return;
        await tx.buildControl.update({ where: { ...controlKey(project), revision: control.revision }, select: { revision: true },
          data: { worker: json(digests.length ? { ...meta, watchPoll: { issuedAt, digests } } : meta) } });
      };
      const digest = (ref: typeof due[number], issuedAt: number, receipt: string) => createHash("sha256")
        .update(JSON.stringify([projectId, input.workerId, ref.id, ref.w.url, ref.revision, ref.version, issuedAt, receipt])).digest("hex");
      if (!results) {
        const issuedAt = checkedAt.getTime(), selected = due.slice(0, watchLimit);
        const watch = selected.map(({ id, revision, w }) => ({ id, revision, url: w.url, receipt: `watch-v1-${randomUUID()}` }));
        // A new poll replaces the previous batch. Only digests survive the response.
        await savePoll(issuedAt, selected.map((ref, i) => digest(ref, issuedAt, watch[i].receipt)));
        return { ...status, watch };
      }
      const stale = "Invalid or expired watch report";
      const pending = watchPoll.safeParse(previousPoll);
      requireCondition(pending.success && due.length === results.length, stale);
      const { issuedAt, digests } = pending.data;
      const current = (time: number) => time >= issuedAt && time - issuedAt < watchLifetimeMs;
      requireCondition(current(checkedAt.getTime()), stale);
      const remaining = new Set(digests);
      for (const r of results) {
        const ref = due.find(n => n.id === r.id);
        requireCondition(ref && r.url === ref.w.url && r.revision === ref.revision
          && remaining.delete(digest(ref, issuedAt, r.receipt)), stale);
        const { id, revision, spec, w } = ref;
        // A failed check advances the interval without establishing a baseline.
        const latest = r.latest ?? w.latest;
        const watch = { ...w, latest, seen: w.seen ?? latest, checkedAt: checkedAt.toISOString() };
        await tx.buildNode.update({ where: { projectId_id: { projectId, id }, revision },
          data: { spec: json({ ...spec, observed: r.summary, watch }), revision: { increment: 1 } } });
      }
      await savePoll(issuedAt, [...remaining]);
      requireCondition(current(Date.now()), stale);
      return { ok: true };
    }
    if (input.action === "claim") {
      if (control.paused) return { job: null };
      const blockers = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "BuildJob" WHERE "projectId" = ${projectId} AND (
          state IN ('working', 'stopping', 'blocked-lease-expired')
          OR checkpoint #>> '{workflow,state}' IN ('queued', 'running')
          OR (checkpoint #>> '{workflow,state}' = 'blocked' AND checkpoint #> '{workflow,stopped}' IS DISTINCT FROM 'true'::jsonb)
        ) LIMIT 1`;
      if (blockers.length) return { job: null };
      const researchReady = !!input.review && input.research === "readonly-v1";
      if (input.review) await admitDaily(tx, project, control, now, researchReady);
      const jobs = await tx.$queryRaw<BuildJob[]>`
        SELECT * FROM "BuildJob" WHERE "projectId" = ${projectId} AND state = 'approved'
          AND "leaseToken" IS NULL AND "leaseUntil" IS NULL
        ORDER BY "createdAt", id LIMIT 100 FOR UPDATE`;
      const profiles = profilesSpec.parse(control.profiles), observed = routing(control.worker);
      for (const job of jobs) {
        if (!researchReady && (job.approval as {research?:unknown}|null)?.research) continue;
        const where = { ...jobVersion(project, job), AND: { leaseToken: null, leaseUntil: null } };
        const scope = await claimScope(tx, project, control, job, profiles);
        if (!scope) {
          await tx.buildJob.update({ where, data: { state: "blocked-stale-approval" } });
          continue;
        }
        const { spec, approval, conversation } = scope;
        const prior = job.attempt as { nextProfileId?: string; profile?: import("./contract").Profile; exhaustedBuckets?: string[]; count?: number; history?: unknown[] } | null;
        const pinned = conversation?.profile;
        const fallback = prior?.nextProfileId;
        const eligible = profiles.filter(p =>
          (!pinned || (p.provider === pinned.provider && p.model === pinned.model && p.quality >= spec.quality)) &&
          (!approval.standingGrantId || p.id === spec.profileId) && (!fallback || p.id === fallback) &&
          (!(approval.standingGrantId || approval.auto) || !unattendedAllowanceReason(p.quotaBucket, observed.remaining[p.quotaBucket])));
        const stopped = (job.checkpoint as { stopped?: unknown } | null)?.stopped === true;
        const previous = fallback ? profiles.find(p => p.id === prior.profile?.id) : undefined;
        const profile = fallback && (!previous || !stopped || !prior.count || prior.count >= previous.maxAttempts ||
          canonical(previous) !== canonical(prior.profile))
          ? null : selectProfile(eligible, spec, { ...observed, previous, stopped });
        const capable = spec.taskType === "inspect" ||
          (spec.taskType === "review" && input.review && spec.tools.every(t => t === "git-read")) ||
          (spec.taskType === "implementation" && input.implementation && spec.tools.includes("code-write"));
        if (!profile || !capable) {
          await tx.buildJob.update({ where, data: {
            state: profile ? "blocked-configuration" : "waiting-for-capacity",
            checkpoint: json({ ...(job.checkpoint as object), stopped: true,
              reason: profile ? "Worker lacks this execution capability; implementation writes disabled" : "No eligible approved profile" }),
          } });
          continue;
        }
        const context = await contextFor(tx, project, spec.nodeIds);
        const claimed = await tx.buildJob.update({ where, data: {
          state: "working", workerId: input.workerId, leaseToken: randomUUID(), leaseUntil: new Date(now.getTime() + 60000),
          attempt: json({ profile, policyRevision: control.revision, startedAt: now.toISOString(), routingReason: prior?.nextProfileId ? "approved fallback after confirmed stopped writer" : "approved primary", quota: "unknown", count: (prior?.count ?? 0) + 1, exhaustedBuckets: prior?.exhaustedBuckets ?? [], history: prior?.history ?? [] }),
        } });
        const edits = (control.worker as { playbook?: PlaybookEdits }).playbook;
        const memory = memoryText((control.worker as { memory?: MemoryEntry[] }).memory, 1500);
        return { job: { ...claimed, context, conversation }, playbook: { task: playbookText(edits, "task"), review: playbookText(edits, "review"), memory: memory ? `${memoryHeading}\n${memory}` : "" } };
      }
      return { job: null };
    }
    // The control lock can wait. Read the lease under its own row lock and use
    // fresh time both here and at the final write, including after any link locks.
    const [job] = await tx.$queryRaw<BuildJob[]>`
      SELECT * FROM "BuildJob" WHERE "projectId" = ${projectId} AND id = ${input.id}
        AND "workerId" = ${input.workerId} AND "leaseToken" = ${input.token} FOR UPDATE`;
    const stale = "Lease stale, duplicate, revoked or owned by another worker";
    const stopping = job?.state === "stopping";
    const acknowledging = input.action === "complete" && input.outcome === "stopped";
    requireCondition(job && job.leaseUntil && (!stopping || input.action === "heartbeat" || acknowledging)
      && validLease(stopping ? { ...job, state: "working" } : job, input.token, input.workerId, new Date()), stale);
    const deadline = job.leaseUntil;
    const save = async (data: Prisma.BuildJobUpdateInput) => {
      const at = new Date();
      requireCondition(deadline > at, stale);
      const saved = await tx.buildJob.update({
        where: { ...jobVersion(project, job), workerId: input.workerId, leaseToken: input.token,
          leaseUntil: { equals: deadline, gt: at } },
        data: { ...data, ...(input.action === "heartbeat" ? { leaseUntil: new Date(at.getTime() + 60000) } : { leaseToken: null, leaseUntil: null }) },
      });
      requireCondition(deadline > new Date(), stale);
      return saved;
    };
    const research = !!(job.approval as {research?:unknown}|null)?.research;
    const finish = (state: string, checkpoint: Record<string, unknown>) => {
      if (research) return save({ state, checkpoint: json(checkpoint) });
      const told = storyOf(String((checkpoint.result as { text?: unknown } | undefined)?.text ?? ""));
      if (told) checkpoint.story = makeStory({ ...told, area: told.area ?? storyFrom(job.checkpoint)?.area }, "task", now);
      return save({ state, checkpoint: json(checkpoint) });
    };
    if (input.action === "heartbeat" && stopping) return { stop: true, reason: "Approval revoked; preserve work and acknowledge stopped" };
    if (input.action === "heartbeat" && control.paused) return { stop: true, reason: "Operator paused" };
    requireCondition(!control.paused || acknowledging, "Paused: stop and preserve checkpoint");

    // A stopped writer must still be able to acknowledge a revoked grant, a
    // changed map or a paused queue. It cannot deliver work or trigger a retry.
    if (input.action === "complete") {
      const result = input.checkpoint.result as { stopped?: unknown; status?: unknown } | undefined;
      requireCondition(input.stopped === true && result?.stopped !== false, "Writer stop unconfirmed");
      if (result?.status !== undefined && (input.outcome === "review" || input.outcome === "waiting-for-capacity")) {
        requireCondition(result.status === (input.outcome === "review" ? "completed" : "capacity"), "Result does not match completion");
      }
    }
    if (acknowledging) {
      await checkJobLinks(tx, project, job);
      const checkpoint = await leaseCheckpoint(tx, project, job, input.checkpoint);
      return finish("revoked", checkpoint);
    }
    const profiles = profilesSpec.parse(control.profiles);
    const scope = await claimScope(tx, project, control, job, profiles);
    const attempt = leaseAttempt.safeParse(job.attempt);
    if (!scope || !attempt.success || attempt.data.policyRevision !== control.revision ||
      !profiles.some(p => canonical(p) === canonical(attempt.data.profile) && leaseProfile(p, scope))) {
      if (input.action === "heartbeat") return { stop: true, reason: "Approval superseded; stop and preserve checkpoint" };
      throw new BuildConflict("Approval superseded; preserve result and stop");
    }
    const { spec, approval } = scope;
    const checkpoint = await leaseCheckpoint(tx, project, job, input.checkpoint);
    if (input.action === "heartbeat") return save({ checkpoint: json(checkpoint) });
    if (input.outcome === "waiting-for-capacity") {
      const { profile, count, history } = attempt.data;
      const exhaustedBuckets = [...new Set([...attempt.data.exhaustedBuckets, profile.quotaBucket])];
      const meta = control.worker as { quotaBuckets?: Record<string, unknown> };
      const buckets = { ...meta.quotaBuckets, [profile.quotaBucket]: { observedAt: new Date().toISOString(), reset: "unknown" } };
      await tx.buildControl.update({ where: { ...controlKey(project), revision: control.revision, paused: false },
        data: { worker: json({ ...meta, quotaBuckets: buckets }) } });
      const observed = routing(control.worker);
      const eligible = profiles.filter(p => leaseProfile(p, scope) && (!(approval.standingGrantId || approval.auto)
        || !unattendedAllowanceReason(p.quotaBucket, observed.remaining[p.quotaBucket])));
      const candidate = count < profile.maxAttempts && selectProfile(eligible, spec,
        { ...observed, previous: profile, stopped: true, exhaustedBuckets: Object.keys(buckets) });
      return save({
        state: candidate ? "approved" : "waiting-for-capacity",
        checkpoint: json({ ...checkpoint, stopped: true, exhaustedBuckets, reason: candidate ? "Stopped; qualified approved fallback pending" : "No eligible fallback or attempt limit reached; owner action required" }),
        attempt: json({ ...attempt.data, exhaustedBuckets, nextProfileId: candidate ? candidate.id : null, history: [...history, { profile, outcome: "capacity", stopped: true, at: now.toISOString() }] }),
      });
    }
    // Older workers can still submit screen drafts and implementation cards.
    // A research grant only authorizes recording the finding. Never route
    // those drafts through the ordinary review or automatic approval path.
    if (approval.research) {
      if (input.outcome !== "review") return finish(input.outcome,checkpoint);
      const finding = readResearchFinding(checkpoint.result,checkpoint.evidence,spec.scope);
      return finish("done",{ ...checkpoint, finding,
        nextStep:finding ? "Read the evidence and its limits in Work" : "No usable research finding was returned" });
    }
    // A draft is not approved intent. Only the single approved active page
    // can receive it, without incrementing its revision.
    const screen = screenDraft.safeParse(checkpoint.screenDraft);
    if (input.outcome === "review" && spec.taskType === "review" && screen.success && spec.nodeIds.length === 1) {
      const where = { projectId_id: { projectId, id: spec.nodeIds[0] }, revision: approval.nodes[0].revision };
      const node = await tx.buildNode.findUniqueOrThrow({ where });
      const current = nodeSpec.parse(node.spec);
      if (activePage({ id: node.id, spec: current }))
        await tx.buildNode.update({ where, data: { spec: json({ ...current, draft: { ...screen.data, at: now.toISOString(), from: spec.title.slice(0, 120) } }) } });
    }
    let state: string = input.outcome;
    if (input.outcome === "review" && spec.taskType === "review" && Array.isArray(checkpoint.proposals)) {
      const head = (control.worker as { head?: string }).head;
      let created = 0, rejected = 0;
      for (const [i, raw] of checkpoint.proposals.slice(0, 3).entries()) {
        const draft = proposalDraft.safeParse(raw);
        if (!draft.success || draft.data.scope.some(f => { try { validateScopeEntry(f); return false; } catch { return true; } })) { rejected++; continue; }
        const key = `from-${job.id}-${i}`;
        const proposal = await routed(tx, project, control, jobSpec.parse({ ...draft.data, reason: `Suggested by review "${spec.title}": ${draft.data.reason}`.slice(0, 4000), nodeIds: spec.nodeIds,
          baseRevision: /^[a-f0-9]{40}$/.test(head ?? "") ? head : spec.baseRevision, endpoint: "review", taskType: "implementation", profileId: "auto", quality: 2, tools: ["git-read", "code-write"], owner: "estio-build" }));
        // Never reuse a pre-existing card, even one still awaiting approval.
        const [card] = await tx.buildJob.createManyAndReturn({ data: [{ projectId, key, spec: json(proposal) }],
          skipDuplicates: true, select: jobFields });
        requireCondition(card, "Review proposal key already in use");
        await autoDecide(tx, project, control, card);
        created++;
      }
      checkpoint.proposalsCreated = created;
      checkpoint.proposalsRejected = rejected + Number(checkpoint.proposalsDropped ?? 0);
      checkpoint.nextStep = created ? `${created} proposal${created === 1 ? "" : "s"} added as unapproved cards` : "Review found nothing worth proposing";
      if (approval.standingGrantId) state = "done";
    }
    return finish(state, checkpoint);
  });
}

const leaseAttempt = z.object({
  profile: profileSpec, policyRevision: z.number().int(), count: z.number().int().positive(),
  exhaustedBuckets: z.array(id).default([]), history: z.array(z.unknown()).default([]),
}).passthrough();

// Claim may have selected a qualified fallback instead of the approval's
// original profile. Keep the same grant and conversation restrictions.
function leaseProfile(p: import("./contract").Profile, scope: NonNullable<Awaited<ReturnType<typeof claimScope>>>) {
  const { spec, approval, conversation } = scope;
  const pinned = conversation?.profile;
  return p.enabled && p.taskTypes.includes(spec.taskType) && spec.tools.every(tool => p.tools.includes(tool))
    && (!approval.standingGrantId || p.id === spec.profileId)
    && (!pinned || (p.provider === pinned.provider && p.model === pinned.model && p.quality >= spec.quality));
}

const threadLink = z.object({
  threadId: z.string().regex(/^[a-zA-Z0-9:._-]{1,120}$/),
  branch: z.string().min(1).optional(), worktreePath: z.string().min(1).optional(),
});

// Checkpoint data can report progress. It cannot grant an action, adopt a
// different task's thread, rewrite owner feedback or replace a newer story.
async function leaseCheckpoint(tx: Prisma.TransactionClient, project: BuildProjectContext, job: BuildJob, report: Record<string, unknown>) {
  const projectId = projectIdOf(project), { talkId } = jobLinks(job);
  const old = (job.checkpoint ?? {}) as Record<string, unknown>;
  const checkpoint = { ...report };
  delete checkpoint.finding;
  if ((job.approval as {research?:unknown}|null)?.research) {
    for (const key of ["proposals","proposalsDropped","proposalsCreated","proposalsRejected","screenDraft"]) delete checkpoint[key];
  }
  const spec = jobSpec.parse(job.spec);
  const mismatch = "Checkpoint does not match the leased task";
  requireCondition((report.jobId === undefined || report.jobId === job.id) &&
    (report.projectId === undefined || report.projectId === projectId) &&
    (report.baseRevision === undefined || report.baseRevision === spec.baseRevision) &&
    (report.talkId === undefined || (talkId && report.talkId === talkId)), mismatch);
  if (talkId) checkpoint.talkId = talkId;
  for (const key of ["workflow", "merge", "external", "auto", "recovery", "rechecked", "stopped", "exhaustedBuckets"]) {
    requireCondition(report[key] === undefined || canonical(report[key]) === canonical(old[key]), mismatch);
    if (old[key] !== undefined) checkpoint[key] = old[key];
  }
  if (report.feedback === undefined && old.feedback !== undefined) checkpoint.feedback = old.feedback;
  if (report.feedback !== undefined) {
    const feedback = z.array(z.object({ sentAt: z.string().optional() }).passthrough());
    const before = feedback.parse(old.feedback), after = feedback.parse(report.feedback);
    requireCondition(before.length === after.length && before.every((entry, i) => {
      const current = after[i];
      if (entry.decision === "redo" && !entry.sentAt && current.sentAt) return canonical({ ...entry, sentAt: current.sentAt }) === canonical(current);
      return canonical(entry) === canonical(current);
    }), mismatch);
  }
  const prior = threadLink.optional().parse(old.t3);
  if (report.t3 === undefined && old.t3 !== undefined) checkpoint.t3 = old.t3;
  const thread = threadLink.optional().parse(checkpoint.t3);
  if (prior) requireCondition(thread && thread.threadId === prior.threadId &&
    (!prior.branch || prior.branch === thread.branch) && (!prior.worktreePath || prior.worktreePath === thread.worktreePath), mismatch);
  for (const value of [report.delivery, report.evidence]) {
    if (!value) continue;
    const link = value as Partial<import("./delivery").DeliveryCheckpoint> & { jobId?: unknown };
    requireCondition((link.jobId === undefined || link.jobId === job.id) &&
      (link.deliveryId === undefined || link.deliveryId === createHash("sha256").update(job.id).digest("hex")) &&
      (link.baseRevision === undefined || link.baseRevision === spec.baseRevision) &&
      (!thread?.branch || link.branch === undefined || link.branch === thread.branch) &&
      (!thread?.worktreePath || link.cwd === undefined || link.cwd === thread.worktreePath), mismatch);
  }
  const result = report.result as { thread?: unknown; sessionId?: unknown } | undefined;
  if (result?.thread !== undefined) {
    const returned = threadLink.parse(result.thread);
    requireCondition(thread && canonical(thread) === canonical(returned) && (!result.sessionId || result.sessionId === thread.threadId), mismatch);
  }
  if (thread) {
    // Several tasks from the same plan may share its thread. A separate
    // execution mirror must still name one of those tasks and its thread.
    const tasks = await tx.buildJob.findMany({ where: { projectId, id: { not: job.id }, OR: [
      { checkpoint: { path: ["t3", "threadId"], equals: thread.threadId } },
      { checkpoint: { path: ["external", "threadId"], equals: thread.threadId } },
    ] }, select: { id: true, key: true, checkpoint: true } });
    requireCondition(tasks.every(task => talkId && talkIdOfJob(task) === talkId), mismatch);
    const bindings = await tx.$queryRaw<{ id: string; threadId: string | null; state: string; task: string | null }[]>`
      SELECT id, "threadId", state, plan->>'executionJobId' AS task FROM "BuildTalk" WHERE "projectId" = ${projectId}
        AND (id = ${talkId} OR id = ${"execution-" + job.id} OR "threadId" = ${thread.threadId}) FOR SHARE`;
    const owners = new Set([job.id, ...tasks.map(task => task.id)]);
    requireCondition(!talkId || bindings.some(b => b.id === talkId && b.state !== "execution"), mismatch);
    requireCondition(bindings.every(b => b.threadId === thread.threadId && (b.state === "execution"
      ? b.task && owners.has(b.task) && b.id === `execution-${b.task}`
      : b.id === talkId && !b.task)), mismatch);
  }
  delete checkpoint.story;
  return keepStory(job.checkpoint, checkpoint);
}

// Deterministic local snapshot reconciliation. Never turns generated descriptions into approved intent.
export async function reconcile(project: BuildProjectContext, input: import("./scanner").Scan, source: "internal" | "worker" = "internal") {
  const where = controlKey(project);
  const { projectId } = where.projectId_id;
  const { reverseAffected, scanSpec, sourceFileId, isScanSource } = await import("./scanner");
  // Validate direct callers too. Imports must resolve inside this exact snapshot.
  const scan = scanSpec.parse(input);
  const files = new Map(scan.files.map(f => [f.id, f]));
  for (const f of scan.files) {
    requireCondition(isScanSource(f.path) && f.id === sourceFileId(f.path), "Invalid inventory file identity");
    requireCondition(new Set(f.imports).size === f.imports.length, "Duplicate inventory import");
  }
  // Direct database fixtures use synthetic maps. HTTP always requires independent server evidence.
  if (source === "worker") {
    requireCondition(process.env.BUILD_INVENTORY_EVIDENCE === inventoryEvidence(projectId, scan), "Inventory evidence unverified");
  }
  return mutate(project, async tx => {
    if (source === "worker") {
      // Hold ownership through commit. A failed check also rolls back the control bootstrap.
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "BuildRepository"
        WHERE "projectId" = ${projectId} AND "id" = ${inventoryRepository.id}
          AND "identity" = ${inventoryRepository.identity} FOR SHARE`;
      requireCondition(rows.length === 1, "Inventory repository unverified");
    }
    const old = await tx.buildNode.findMany({ where: { projectId }, select: { id: true, spec: true } });
    const nodes = new Map(old.map(n => [n.id, nodeSpec.parse(n.spec)]));
    const oldEdges = await tx.buildEdge.findMany({ where: { projectId } });
    // Reject broken links before new nodes could accidentally satisfy an old reference.
    const ownedEdgeIds: string[] = [];
    const curatedUses = new Set<string>();
    for (const e of oldEdges) {
      requireCondition(nodes.has(e.fromId) && nodes.has(e.toId), "Invalid inventory edge");
      if (e.kind !== "uses") continue;
      if ((e.evidence as { source?: string } | null)?.source === "build-static-import") ownedEdgeIds.push(e.id);
      else curatedUses.add(JSON.stringify([e.fromId, e.toId]));
    }
    const nextEdges = scan.files.flatMap(f => f.imports.map(toId => ({ fromId: f.id, toId })));
    const changed = new Set<string>();
    const creates: Prisma.BuildNodeCreateManyInput[] = [];
    const renames: { id: string; patch: object }[] = [];
    const sourcePath = (spec: z.infer<typeof nodeSpec>) =>
      (spec.kind === "page" || spec.kind === "resource") && spec.sourceRefs.length === 1 ? spec.sourceRefs[0] : null;
    for (const f of scan.files) {
      const prior = nodes.get(f.id);
      requireCondition(!prior || sourcePath(prior) === f.path, "Inventory file identity conflict");
      const revision = `${scan.head}:${f.hash}`;
      // Screens come from page routes; everything else is a resource (evidence under screens). Owner renames are kept.
      const screen = experienceFor(f.path);
      const derive = !prior || prior.naming === "derived" || (!prior.naming && prior.name === f.path);
      const derived = derive ? (screen
        ? { name: screen.name, route: screen.route, section: screen.section, area: screen.area, product: screen.product, kind: "page" as const, naming: "derived" as const }
        : { name: f.path, kind: "resource" as const, naming: "derived" as const, product: f.path.includes("studio") ? "studio" as const : prior?.product ?? "shared" as const }) : {};
      const unchanged = prior?.sourceRevision.split(":").at(-1) === f.hash && prior.observed !== removedObservation;
      if (unchanged) {
        // Naming-only refresh: no freshness change and no dependency invalidation.
        if (Object.entries(derived).some(([k, v]) => prior[k as keyof typeof prior] !== v)) {
          nodeSpec.parse({ ...prior, ...derived });
          renames.push({ id: f.id, patch: derived });
        }
        continue;
      }
      changed.add(f.id);
      const spec = nodeSpec.parse({
        name: f.path, purpose: undescribed, app: "both" as const,
        product: f.path.includes("studio") ? "studio" as const : "shared" as const,
        kind: "resource" as const,
        intent: "Not yet approved; curate this source record", journey: "Not yet inspected", checks: [],
        ...prior, ...derived, observed: `Tracked source; ${f.imports.length} resolved imports. ${f.uncertain ? "Unresolved/external/dynamic dependencies present." : "Static imports resolved; runtime dependencies uninspected."}`,
        sourceRefs: [f.path], sourceRevision: revision, freshness: "stale" as const, coverage: "inferred" as const,
      });
      if (!prior) creates.push({ projectId, id: f.id, spec: json(spec) });
      else await tx.buildNode.update({ where: { projectId_id: { projectId, id: f.id } }, data: { spec: json(spec), revision: { increment: 1 } } });
    }
    if (creates.length) await tx.buildNode.createMany({ data: creates });
    // One statement for naming-only refreshes; per-row updates exceed the transaction limit on a full map.
    if (renames.length) {
      const count = await tx.$executeRaw(Prisma.sql`UPDATE "BuildNode" AS n
        SET "spec" = n."spec" || v.patch, "revision" = n."revision" + 1, "updatedAt" = CURRENT_TIMESTAMP
        FROM jsonb_to_recordset(${JSON.stringify(renames)}::jsonb) AS v(id text, patch jsonb)
        WHERE n."projectId" = ${projectId} AND n."id" = v.id`);
      requireCondition(count === renames.length, "Inventory name refresh conflict");
    }
    for (const [id, spec] of nodes) {
      if (!id.startsWith("file-") || files.has(id) || spec.observed === removedObservation) continue;
      // The prefix alone does not establish that the scanner owns a record.
      const path = sourcePath(spec);
      if (!path || sourceFileId(path) !== id) continue;
      changed.add(id);
      await tx.buildNode.update({ where: { projectId_id: { projectId, id } }, data: {
        spec: json({ ...spec, observed: removedObservation, freshness: "stale" }), revision: { increment: 1 },
      } });
    }
    const control = await tx.buildControl.findUniqueOrThrow({ where, select: { worker: true } });
    const meta = control.worker as { head?: string; scannedAt?: string };
    if (changed.size || renames.length || meta.head !== scan.head || !meta.scannedAt) {
      await tx.buildControl.update({ where, data: { worker: json({ ...meta, head: scan.head, scannedAt: new Date().toISOString() }) } });
    }
    if (!changed.size) return { changed: 0, affected: 0, renamed: renames.length, head: scan.head };
    // Include deleted imports before replacing scanner-owned edges. Curated edges remain.
    const globalChange = [...changed].some(id => {
      const file = files.get(id);
      return file?.uncertain || file?.path.endsWith(".css") || nodes.get(id)?.sourceRefs.some(p => p.endsWith(".css"));
    });
    const affected = globalChange ? new Set([...nodes.keys(), ...files.keys()]) : reverseAffected([...changed], [...oldEdges, ...nextEdges]);
    const invalidated = [...affected].filter(id => !changed.has(id));
    if (invalidated.length) {
      const count = await tx.$executeRaw(Prisma.sql`UPDATE "BuildNode"
        SET "spec" = jsonb_set("spec", '{freshness}', '"stale"'::jsonb), "revision" = "revision" + 1, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "projectId" = ${projectId} AND "id" IN (${Prisma.join(invalidated)})`);
      requireCondition(count === invalidated.length, "Inventory invalidation conflict");
    }
    if (ownedEdgeIds.length) {
      const result = await tx.buildEdge.deleteMany({ where: { projectId, id: { in: ownedEdgeIds } } });
      requireCondition(result.count === ownedEdgeIds.length, "Inventory edge conflict");
    }
    // A curated uses link already supplies this relationship. All other unique conflicts must abort.
    const imports = nextEdges.filter(e => !curatedUses.has(JSON.stringify([e.fromId, e.toId])));
    if (imports.length) await tx.buildEdge.createMany({ data: imports.map(e => ({
      projectId, ...e, kind: "uses", evidence: { source: "build-static-import", revision: scan.head, coverage: "inferred" },
    })) });
    return { changed: changed.size, affected: affected.size, head: scan.head };
  });
}
