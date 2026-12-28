import "server-only";
import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { withBriefingSearch, type BriefingSearchQuery } from "./briefing-search";
import { id, jobSpec, nodeSpec, openWorkStages as stages, type JobSpec } from "./contract";
import { talkIdOfJob } from "./conversations";
import { validateScopeEntry } from "./delivery";
import { overviewTarget, type OverviewCitation } from "./product-overview-api";
import type { BuildAdmin } from "./project-access";
import { withBriefingSnapshot } from "./subject-briefing";
import { planKey } from "./talk-policy";
import { matchesTalkSubject, savedPlan, type TalkSubject } from "./talk-subject";

type Tx = Pick<Prisma.TransactionClient, "$queryRaw">;
const candidateLimit = 32;
const itemLimit = 8;
type State = keyof typeof stages;
type Item = { jobId: string; revision: number; state: State; title: string; stage: typeof stages[State] };
type Candidate = { id: string; key: string; talkId: string | null; plan: unknown };
type Plan = NonNullable<z.infer<typeof savedPlan>>;
type Task = {
  id: string; revision: number; key: string; state: string; spec: unknown;
  talkId: string; validLinks: boolean; privateTitle: boolean; approved: boolean; approvalNodes: unknown;
};
type Node = { id: string; revision: number; spec: unknown };
const approvalNodes = z.array(z.object({ id, revision: z.number().int().positive() }).strict()).max(30);

export function currentPlan(row: Candidate, subject: TalkSubject) {
  const { talkId, key } = row;
  if (!talkId || !id.safeParse(talkId).success || talkId.startsWith("execution-") ||
      talkIdOfJob({ key, checkpoint: null }) !== talkId) return;
  const parsed = savedPlan.safeParse(row.plan);
  if (!parsed.success) return;
  const plan = parsed.data;
  if (!plan?.subject || !plan.runId.trim() || plan.subjectReview || plan.archived ||
      plan.subject.id !== subject.id || plan.subject.revision !== subject.revision || plan.subject.app !== subject.app) return;
  const keys = plan.items.map((_, i) => planKey(talkId, plan.runId, i));
  if (!keys.includes(key) || new Set(plan.started).size !== plan.started.length ||
      plan.started.some(k => !keys.includes(k))) return;
  return { talkId, plan, keys };
}

// Read the authoritative ledger scope. Compare approval and checkpoint references
// inside PostgreSQL. Never load a transcript, report, actor, thread or grant.
async function tasks(tx: Tx, projectId: string, keys: string[]) {
  return tx.$queryRaw<Task[]>`
    SELECT j.id, j.revision, j.key, j.state, j.spec, t.id AS "talkId",
      strpos(j.spec->>'title', t."threadId") > 0 AS "privateTitle",
      (j.checkpoint->'talkId' = to_jsonb(t.id)
        AND (t."threadId" IS NULL OR (t."threadId" ~ '^[a-zA-Z0-9:._-]{1,120}$' AND j.id <> t."threadId"))
        AND NOT j.checkpoint ? 'external'
        AND (NOT j.checkpoint ? 't3' OR j.checkpoint #> '{t3,threadId}' = to_jsonb(t."threadId"))
        AND (j.checkpoint #> '{result,thread}' IS NULL OR
          j.checkpoint #> '{result,thread,threadId}' = j.checkpoint #> '{t3,threadId}')
        AND (j.checkpoint #> '{result,sessionId}' IS NULL OR
          j.checkpoint #> '{result,sessionId}' = to_jsonb(t."threadId"))
        AND NOT EXISTS (
          SELECT 1 FROM (VALUES (j.checkpoint), (j.checkpoint->'delivery'), (j.checkpoint->'evidence')) refs(ref)
          WHERE jsonb_typeof(ref) <> 'object'
            OR (ref ? 'jobId' AND ref->'jobId' <> to_jsonb(j.id))
            OR (ref ? 'projectId' AND ref->'projectId' <> to_jsonb(j."projectId"))
            OR (ref ? 'baseRevision' AND ref->'baseRevision' <> j.spec->'baseRevision')
            OR (ref ? 'deliveryId' AND ref->'deliveryId' <> to_jsonb(encode(sha256(convert_to(j.id,'UTF8')), 'hex')))
        )
        AND NOT EXISTS (
          SELECT 1 FROM "BuildTalk" other WHERE other."projectId" = t."projectId"
            AND other."threadId" = t."threadId" AND other.id <> t.id AND other.state <> 'execution'
        )) AS "validLinks",
      j.approval IS NOT NULL AS approved,
      CASE WHEN j.approval->'spec' = j.spec
        AND (NOT j.approval ? 'projectId' OR j.approval->'projectId' = to_jsonb(j."projectId"))
        AND (NOT j.approval ? 'jobId' OR j.approval->'jobId' = to_jsonb(j.id))
        AND (j.state IN ('revoked','done') OR
          j.approval->'revision' = to_jsonb(j.revision - CASE WHEN j.state = 'stopping' THEN 1 ELSE 0 END))
        THEN j.approval->'nodes' END AS "approvalNodes"
    FROM "BuildJob" j JOIN "BuildTalk" t
      ON t."projectId" = j."projectId" AND t.id = j.checkpoint->>'talkId'
    WHERE j."projectId" = ${projectId} AND j.key = ANY(${keys}::text[])
    LIMIT ${keys.length + 1}`;
}

function validTask(job: Task, spec: JobSpec, plan: Plan, index: number, nodes: Map<string, Node>) {
  if (!job.validLinks || !id.safeParse(job.id).success || job.id.startsWith("external-t3:") ||
      job.revision < 1 || spec.taskType !== "implementation") return false;
  try { spec.scope.forEach(validateScopeEntry); }
  catch { return false; }
  // An owner can revise an individual card without replacing its plan key.
  const item = plan.items[index];
  if (job.revision === 1 && (spec.title !== item.title || spec.outcome !== item.outcome ||
      !isDeepStrictEqual(spec.scope, item.scope) || !isDeepStrictEqual(spec.acceptance, item.acceptance))) return false;
  const started = plan.started.includes(job.key);
  if (job.state === "revoked" && !job.approved) return true;
  if (job.state === "proposed") return !job.approved && (!started || job.revision > 1);
  const settled = job.state === "revoked" || job.state === "done";
  if ((!settled && !Object.hasOwn(stages, job.state)) || !started || !job.approved) return false;
  const approved = approvalNodes.safeParse(job.approvalNodes);
  return approved.success && approved.data.length === spec.nodeIds.length &&
    new Set(approved.data.map(n => n.id)).size === approved.data.length &&
    // A historical discussion retains its reviewed revision after a rename.
    // Overview only admits plans bound to the current revision.
    approved.data.every(n => spec.nodeIds.includes(n.id) && (settled ||
      (n.id === plan.subject?.id ? plan.subject.revision : nodes.get(n.id)?.revision) === n.revision));
}

function titleOf(title: string) {
  // Free text stays untrusted. Withhold technical paths and thread references.
  if (/[/\\]|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|\bthread[:=-]/i.test(title)) return "[title withheld]";
  return Array.from(title.replace(/\s+/g, " ")).slice(0, 160).join("");
}

// Internal snapshot check shared by overview and planning discussion discovery.
// Only a complete plan can supply evidence, even when opening a single card.
export async function verifyPlanCards(tx: Tx, projectId: string, subject: TalkSubject,
  plans: ReadonlyMap<string, { talkId: string; plan: Plan; keys: string[] }>) {
  let unresolved = false;
  const keys = [...plans.values()].flatMap(p => p.keys);
  const jobs = keys.length ? await tasks(tx, projectId, keys) : [];
  const byKey = new Map(jobs.map(j => [j.key, j]));
  if (byKey.size !== jobs.length || new Set(jobs.map(j => j.id)).size !== jobs.length)
    return { failure: "links" } as const;
  const specs = new Map<string, JobSpec>();
  for (const job of jobs) {
    const parsed = jobSpec.safeParse(job.spec);
    if (parsed.success) specs.set(job.key, parsed.data);
  }
  const ids = [...new Set([...specs.values()].flatMap(spec => spec.nodeIds))];
  if (ids.length > 256) return { failure: "limit" } as const;
  const linked = ids.length ? await tx.$queryRaw<Node[]>`
    SELECT id, revision, spec FROM "BuildNode" WHERE "projectId" = ${projectId}
      AND id = ANY(${ids}::text[]) AND spec->>'app' IN (${subject.app}, 'both')
    LIMIT ${ids.length + 1}` : [];
  const nodes = new Map(linked.filter(n => nodeSpec.safeParse(n.spec).success).map(n => [n.id, n]));
  if (new Set(linked.map(n => n.id)).size !== linked.length)
    return { failure: "links" } as const;

  // A plan must be complete, including earlier starts. Never accept a key
  // that points to another discussion or a sibling with conflicting scope.
  const verified = new Set<string>();
  const checkedNodes = [...nodes.values()];
  for (const { talkId, plan, keys } of plans.values()) {
    const valid = keys.every((key, i) => {
      const job = byKey.get(key), spec = specs.get(key);
      return job?.talkId === talkId && spec && validTask(job, spec, plan, i, nodes) &&
        matchesTalkSubject(subject, checkedNodes, [spec]);
    });
    if (valid) keys.forEach(key => verified.add(key));
    else unresolved = true;
  }
  return { verified, byKey, specs, unresolved };
}

export async function openWork(tx: Tx, projectId: string, subject: TalkSubject) {
  // Scope before limiting. A subject ID alone can flag unresolved work but
  // cannot supply its edition. Never use a workspace read (it can archive).
  const rows = await tx.$queryRaw<Candidate[]>`
    SELECT j.id, j.key, t.id AS "talkId",
      CASE WHEN t.state IN ('queued','thinking','idle','waiting','error')
        AND t.plan #>> '{subject,id}' = ${subject.id} AND t.plan #>> '{subject,app}' = ${subject.app}
        THEN t.plan END AS plan
    FROM "BuildJob" j LEFT JOIN "BuildTalk" t
      ON t."projectId" = j."projectId" AND t.id = j.checkpoint->>'talkId'
    WHERE j."projectId" = ${projectId} AND j.state NOT IN ('done','revoked','external-done')
      AND (j.spec->'nodeIds' ? ${subject.id} OR t.plan #>> '{subject,id}' = ${subject.id})
      AND t.plan #>> '{subject,app}' IS DISTINCT FROM ${subject.app === "estio" ? "substo" : "estio"}
    ORDER BY j.id COLLATE "C" LIMIT ${candidateLimit + 1}`;
  const items: Item[] = [];
  const incomplete = { status: "review", reason: "limit", items } as const;
  if (rows.length > candidateLimit) return incomplete;
  if (new Set(rows.map(r => r.id)).size !== rows.length || new Set(rows.map(r => r.key)).size !== rows.length)
    return { status: "review", reason: "links", items } as const;
  const plans = new Map<string, NonNullable<ReturnType<typeof currentPlan>>>();
  let unresolved = false;
  for (const row of rows) {
    const binding = currentPlan(row, subject);
    if (!binding) unresolved = true;
    else plans.set(binding.talkId, binding);
  }

  const cards = await verifyPlanCards(tx, projectId, subject, plans);
  if (cards.failure === "limit") return incomplete;
  if (cards.failure) return { status: "review", reason: "links", items } as const;
  const { verified, byKey, specs } = cards;
  unresolved ||= cards.unresolved;
  for (const { key } of rows) {
    if (!verified.has(key)) continue;
    const { id: jobId, revision, state, privateTitle } = byKey.get(key)!;
    if (!Object.hasOwn(stages, state)) continue;
    if (items.length === itemLimit) return incomplete;
    const title = privateTitle ? "[title withheld]" : titleOf(specs.get(key)!.title);
    items.push({ jobId, revision, state: state as State, stage: stages[state as State], title });
  }
  if (unresolved) return { status: "review", reason: "links", items } as const;
  return { status: items.length ? "verified" : "unknown", items } as const;
}

/** A ledger observation cannot establish delivery or the absence of constraints. */
export function readBriefingWithWork(input: BriefingSearchQuery, issued?: BuildAdmin, source?: "owner-chat", related?:import("./briefing-search").RelatedFeature) {
  return withBriefingSearch(input, async (tx, projectId, memory) => {
    if (!("subject" in memory) || !memory.subject) return memory;
    return { ...memory, openWork: await openWork(tx, projectId, memory.subject), release: { status: "unknown" } } as const;
  }, issued, source, related);
}

export function ownerCitation({ subjectId, app, recordId, revision }: OverviewCitation) {
  return { subjectId, app, recordId, revision };
}

// A selected Product record needs no search or synthetic question. Keep the
// direct reader's complete-unit budget, even though only references leave here.
export function readProductOverview(target: TalkSubject, issued: BuildAdmin) {
  return withBriefingSnapshot(async (tx, projectId, direct) => {
    const selection = overviewTarget.parse(target);
    const memory = await direct(selection);
    if (!("subject" in memory) || !memory.subject) return memory;
    const { id, revision, app, name, kind, scope } = memory.subject;
    const work = await openWork(tx, projectId, memory.subject);
    const items = work.items.map(({ jobId, revision, title, state, stage }) => ({ jobId, revision, title, state, stage }));
    return {
      status: memory.status, ...(memory.status !== "found" && { reason: memory.reason }),
      subject: { id, revision, app, name, kind, scope },
      scopes: memory.scopes.map(({ app, accepted, omitted }) => ({
        app, omitted, accepted: accepted.map(unit => ({
          kind: unit.kind, text: unit.text, reason: unit.reason,
          citation: ownerCitation(unit.citation), feedbackCitation: ownerCitation(unit.feedback.citation),
        })),
      })),
      openWork: {
        status: work.status, ...(work.status === "review" && { reason: work.reason }),
        proposals: items.filter(item => item.stage === "proposal"),
        tasks: items.filter(item => item.stage !== "proposal"),
      },
      release: { status: "unknown" },
    } as const;
  }, issued);
}
