import "server-only";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import { catalogSpec, featureId } from "./contract";
import { BuildForbidden } from "./project-access";
import { isLibraryReviewEventId } from "./review-note";
import { withLibraryReviewIndex, type ReviewHistoryEntry } from "./review-note-history";
import { currentRoutingSelection } from "./routing-association";
import { projectRoutingWork } from "./routing-work-evidence";
import { planningId } from "./subject-discussions-api";
import { inspectTalkDestination, type InspectionAuthority, type InspectionProbe, type TalkInspection } from "./talk-destination";
import { talkPolicy } from "./talk-eligibility";
import { talkSubject } from "./talk-subject";

// The preview selects one local candidate. It cannot supply a thread locator,
// a worker identity, an outcome comparison or permission to inspect.
const candidate = z.object({
  projectId: z.literal("estio-pilot"), editionKey: z.literal("estio"),
  eventId: z.string().refine(isLibraryReviewEventId), classificationRevision: talkSubject.shape.revision,
  subject: talkSubject.extend({ id: featureId, app: z.literal("estio") }), talkId: planningId,
}).strict();
export type RoutingCandidate = z.infer<typeof candidate>;

type Control = { paused: boolean; profiles: unknown; worker: { catalog?: unknown }; versions: string[] };

function confirm(entry: ReviewHistoryEntry, input: RoutingCandidate, a: TalkInspection) {
  return withLibraryReviewIndex(entry, async (tx, scope, authority) => {
    const { projectId, editionKey, eventId, subject, classificationRevision, talkId } = input;
    if (projectId !== scope.projectId || editionKey !== scope.editionKey) throw new BuildForbidden();
    const notes = await tx.$queryRaw<{ version: string }[]>`
      SELECT xmin::text AS version FROM public."BuildReviewNote"
      WHERE "projectId" = ${projectId} AND "eventId" = ${eventId} AND "reviewerId" = ${scope.reviewerId}
        AND origin = ${scope.origin} AND environment = ${scope.environment} AND "editionKey" = ${editionKey}
        AND "routeTemplate" = ${scope.routeTemplate} LIMIT 2`;
    if (notes.length !== 1) throw new BuildForbidden();
    const event = { projectId, editionKey, eventId };
    const filing = await currentRoutingSelection(tx, event, scope.reviewerId);
    if (filing?.disposition !== "request" || filing.selection.revision !== classificationRevision ||
        !same(filing.selection.subject, subject)) throw new BuildForbidden();
    const work = await projectRoutingWork(tx, event, filing.selection);
    const talk = work.status === "observed" && work.snapshot.conversations.find(c => c.talkId === talkId);
    if (!talk || talk.state === "error") throw new BuildForbidden();

    const record = await lockedInspection(tx, projectId, talkId, subject, talk.state, a);
    return { state: talk.state, versions: [...authority, notes[0].version, ...record.versions], work: talk.work };
  });
}

export async function lockedInspection(tx: Pick<import("@prisma/client").Prisma.TransactionClient, "$queryRaw">,
  projectId: string, talkId: string, subject: RoutingCandidate["subject"], state: string, a: TalkInspection) {
    // Compare the actual Talk with the private assignment. A reported thread
    // can veto this match even if it is absent from the open work window.
    const b = a.binding;
    const rows = await tx.$queryRaw<Control[]>`
      SELECT c.paused, c.profiles, ARRAY[t.xmin::text, c.xmin::text, r.xmin::text] AS versions,
        (SELECT jsonb_object_agg(key, value) FROM jsonb_each(c.worker)
          WHERE key IN ('catalog','quotaBuckets','usage')) AS worker
      FROM public."BuildTalk" t
      JOIN public."BuildControl" c ON c."projectId" = t."projectId" AND c.id = 'build'
      JOIN public."BuildRepository" r ON r."projectId" = t."projectId" AND r.id = ${b.repositoryId}
      WHERE t."projectId" = ${projectId} AND r.identity = ${b.repository}
        AND t.id = ${talkId} AND t."threadId" = ${a.threadId} AND t.state = ${state}
        AND t.plan->'subject' = ${JSON.stringify(subject)}::jsonb
        AND NOT t.plan ?| ARRAY['executionJobId','subjectReview','archived']
        AND t.base = ${a.base} AND t.profile = ${JSON.stringify(a.profile)}::jsonb
        AND c.revision = ${a.policyRevision} AND c.worker->'id' = to_jsonb(${b.workerId}::text)
        AND c.worker->>'head' = ${b.checkoutHead}
        -- A conflicting startup record can veto the independent inspection grant.
        AND (NOT c.worker ? 'workerAdmission' OR (
          c.worker #>> '{workerAdmission,state}' = 'admitted'
          AND c.worker #>> '{workerAdmission,projectId}' = t."projectId"
          AND c.worker #>> '{workerAdmission,workerId}' = ${b.workerId}
          AND c.worker #>> '{workerAdmission,revision}' = ${b.checkoutHead}
          AND c.worker #>> '{workerAdmission,receiptId}' = ${a.admissionId}
          AND (c.worker #>> '{workerAdmission,expiresAtMs}')::bigint >= ${a.expiresAtMs}::bigint))
        AND NOT EXISTS (
          SELECT FROM public."BuildJob" j WHERE j."projectId" = t."projectId"
            AND (j.id LIKE 'external-t3:%' OR j.key LIKE 'external-t3:%' OR j.state LIKE 'external-%'
              OR j.checkpoint ? 'external')
            AND (j.checkpoint #>> '{t3,threadId}' = t."threadId" OR j.checkpoint #>> '{external,threadId}' = t."threadId"
              OR split_part(j.id, ':', 2) = t."threadId" OR split_part(j.key, ':', 2) = t."threadId"))
      LIMIT 2 FOR SHARE OF t, c, r`;
    if (rows.length !== 1 || !catalogSpec.safeParse(rows[0].worker?.catalog).success ||
        !same(talkPolicy(rows[0]).pinned(a.profile), a.profile)) throw new BuildForbidden();
    return rows[0];
}

const results = {
  idle: { status: "idle", destination: "verified", reason: "The discussion is idle." },
  busy: { status: "busy", destination: "busy", reason: "The discussion is busy." },
  question: { status: "question", destination: "question", reason: "A question needs an answer." },
  unsupported: { status: "unsupported", destination: "unsupported", reason: "Metadata-only inspection is unavailable." },
  unavailable: { status: "unavailable", destination: "denied", reason: "The discussion could not be verified." },
} as const;

/** Private, single-candidate snapshot. Only destination feeds the matching
 * preview row. Never establishes work coverage, purpose, readiness or delivery. */
export async function inspectRoutingCandidate(entry: ReviewHistoryEntry, selected: RoutingCandidate,
  local: InspectionAuthority, probe?: InspectionProbe) {
  try {
    const input = candidate.parse(selected);
    const pinned = { ...entry };
    const status = await inspectTalkDestination(local, input.talkId, a => confirm(pinned, input, a), probe);
    return { ...results[status] };
  } catch {
    return { ...results.unavailable };
  }
}
