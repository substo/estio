import "server-only";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { id, nodeSpec, openWorkStages } from "./contract";
import { confirmedProductSubject } from "./product-identity-store";
import { overviewTarget } from "./product-overview-api";
import { BuildForbidden } from "./project-access";
import { withLibraryReviewNote, type ReviewHistoryEntry } from "./review-note-history";
import type { RoutingPreviewInput } from "./routing-preview";
import { discussionWindow } from "./subject-discussions";

type Tx = Pick<Prisma.TransactionClient, "$queryRaw">;
type Snapshot = RoutingPreviewInput["snapshot"];
type Event = Pick<Snapshot, "projectId" | "eventId" | "editionKey">;
const selection = z.object({
  projectId: id, eventId: z.string(), editionKey: overviewTarget.shape.app,
  status: z.literal("confirmed"), revision: overviewTarget.shape.revision, subject: overviewTarget,
}).strict();

// Trusted server dependency, never request JSON. Read the current owner decision
// for this event in the author's transaction. There is no default decision store.
type ReadSelection = (tx: Tx, event: Readonly<Event>) => Promise<z.infer<typeof selection> | null>;
const workLimit = 32;
type Job = { key: string; talkId: string | null; state: string };
type Node = { id: string; revision: number; spec: unknown };

// Look in the other direction too. A missing checkpoint, replaced plan or
// conflicting legacy key must not turn a busy discussion into an idle one.
// Keep the implicit link in sync with talkIdOfJob. Affected IDs can veto a
// result but cannot assign the work to an edition or discussion.
async function pendingJobs(tx: Tx, projectId: string, subject: Snapshot["subject"]) {
  const other = subject.app === "estio" ? "substo" : "estio";
  return tx.$queryRaw<Job[]>`
    SELECT j.key, t.id AS "talkId", j.state
    FROM "BuildJob" j
    LEFT JOIN "BuildTalk" t ON t."projectId" = j."projectId" AND t.id = j.checkpoint->>'talkId'
    LEFT JOIN "BuildTalk" k ON k."projectId" = j."projectId"
      AND k.id = substring(j.key FROM '^talk-(.+)-[0-9a-f]{8}-[0-9]+$')
    WHERE j."projectId" = ${projectId}
      AND (j.state NOT IN ('done','revoked','external-done')
        OR (j.checkpoint ? 'workflow' AND j.checkpoint #>> '{workflow,state}' IS DISTINCT FROM 'done')
        OR (j.checkpoint ? 'merge' AND j.checkpoint #>> '{merge,state}' IS DISTINCT FROM 'merged'))
      AND (j.spec->'nodeIds' ? ${subject.id} OR j.approval #> '{spec,nodeIds}' ? ${subject.id}
        OR j.approval->'nodes' @> jsonb_build_array(jsonb_build_object('id', ${subject.id}::text))
        OR t.plan #>> '{subject,id}' = ${subject.id} OR k.plan #>> '{subject,id}' = ${subject.id})
      AND NOT coalesce(t.id = k.id AND t.plan #>> '{subject,id}' = ${subject.id}
        AND t.plan #>> '{subject,app}' = ${other}, false)
    LIMIT ${workLimit + 1}`;
}

export async function projectRoutingWork(tx: Tx, event: Event, chosen: z.infer<typeof selection>, includeEmpty = false) {
  const { projectId } = event;
  const { subject, revision: classificationRevision } = chosen;
  // Even a clean, nonempty window cannot prove global coverage. Only the
  // offline fixture supplies that proof, outcome comparisons and destinations.
  const snapshot = {
    ...event, classificationRevision, subject, coverage: "incomplete", conversations: [],
    worker: "unknown", planning: "withheld",
  } satisfies Snapshot;
  function hold(reason: Exclude<Snapshot["coverage"], "complete">) {
    return { status: reason, snapshot: { ...snapshot, coverage: reason } };
  }

  const nodes = await tx.$queryRaw<Node[]>`
    SELECT id, revision, spec FROM "BuildNode"
    WHERE "projectId" = ${projectId} AND id = ${subject.id} LIMIT 2 FOR SHARE`;
  if (!nodes.length) return hold("incomplete");
  if (nodes.length !== 1) return hold("conflicting");
  const [node] = nodes;
  if (node.revision !== subject.revision) return hold("stale");
  const parsed = nodeSpec.safeParse(node.spec);
  if (!parsed.success || !parsed.data.productIdentity) return hold("incomplete");
  const identity = confirmedProductSubject(projectId, node);
  if (identity.app !== "both" && identity.app !== subject.app) return hold("conflicting");

  const first = parsed.data.productIdentity.confirmations[0].revision;
  const { eligible, plans, cards, count, truncated } = await discussionWindow(tx, projectId, subject, first);
  if (truncated) return hold("incomplete");
  if (cards.failure || eligible.length !== count) return hold("conflicting");

  // An inconsistent state or edition can take a row out of the open list.
  // Never silently promote the surviving discussions in that case.
  const excluded = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "BuildTalk" WHERE "projectId" = ${projectId}
      AND plan #>> '{subject,id}' = ${subject.id}
      AND plan #>> '{subject,app}' IS DISTINCT FROM ${subject.app === "estio" ? "substo" : "estio"}
      AND (plan #>> '{subject,app}' IS DISTINCT FROM ${subject.app} OR plan ? 'executionJobId'
        OR state NOT IN ('queued','thinking','idle','waiting','error','archived')
        OR (state = 'archived') <> (plan ? 'archived'))
    LIMIT 1`;
  if (excluded.length) return hold("conflicting");

  const pending = await pendingJobs(tx, projectId, subject);
  if (pending.length > workLimit) return hold("incomplete");
  const remaining = new Map(pending.map(job => [job.key, job]));
  if (remaining.size !== pending.length) return hold("conflicting");
  const conversations: Snapshot["conversations"] = [];
  for (const row of eligible) {
    const { plan, keys, subjectRevision } = plans.get(row.id)!;
    if (subjectRevision !== subject.revision || plan.subjectReview) return hold("stale");
    const work: Snapshot["conversations"][number]["work"] = [];
    for (const key of keys) {
      const job = cards.byKey.get(key);
      if (!job || job.state === "done" || job.state === "revoked") continue;
      const link = remaining.get(key);
      if (link?.talkId !== row.id || link.state !== job.state || !Object.hasOwn(openWorkStages, job.state))
        return hold("conflicting");
      remaining.delete(key);
      work.push(openWorkStages[job.state as keyof typeof openWorkStages]);
    }
    conversations.push({
      projectId, talkId: row.id, subject, review: false, work,
      state: row.state,
      outcome: "unknown", destination: "unsupported",
    });
  }
  if (remaining.size) return hold("conflicting");
  if (!conversations.length && !includeEmpty) return hold("incomplete");
  // Keep the private identities separate from the preview projection. A
  // replaced discussion or revised card can still have the same work stage.
  const bindings = eligible.map(({ id: talkId, threadId, updatedAt }) => ({
    talkId, threadId, updatedAt: updatedAt.toISOString(),
    jobs: plans.get(talkId)!.keys.flatMap(key => {
      const job = cards.byKey.get(key);
      return job ? [{ id: job.id, revision: job.revision, state: job.state }] : [];
    }),
  }));
  // Compare private row versions across waits, including a replacement that
  // reuses the same ID, thread and update time.
  const versions = eligible.map(row => ({ talkId: row.id, version: row.rowVersion }));
  return { status: "observed", snapshot: { ...snapshot, conversations }, bindings, versions } as const;
}

/** Private Library pilot only. Never return the projection directly to a client. */
export async function readRoutingWorkEvidence(entry: ReviewHistoryEntry, eventId: string, readSelection?: ReadSelection) {
  if (!entry) throw new BuildForbidden();
  return withLibraryReviewNote(eventId, async (tx, projectId, note) => {
    const event = Object.freeze({ projectId, eventId: note.eventId, editionKey: note.edition });
    const parsed = selection.safeParse(await readSelection?.(tx, event));
    if (!parsed.success) return null;
    const chosen = parsed.data;
    if (event.eventId !== eventId || chosen.projectId !== projectId || chosen.eventId !== eventId ||
        chosen.editionKey !== note.edition || chosen.subject.app !== note.edition) return null;
    const { status, snapshot } = await projectRoutingWork(tx, event, chosen);
    return { status, snapshot };
  }, { ...entry });
}
