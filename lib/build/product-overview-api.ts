import { z } from "zod";
import { featureId, id, openWorkStages, processId, productName } from "./contract";
import { ownerMemoryProse } from "./product-memory-api";
import { talkSubject } from "./talk-subject";

const subjectId = z.union([featureId, processId]);
export const overviewTarget = talkSubject.extend({ id: subjectId });
export const ownerOverviewRequest = z.object({ action: z.literal("overview"), target: overviewTarget }).strict();
export type OwnerOverviewRequest = z.infer<typeof ownerOverviewRequest>;

const app = z.enum(["estio", "substo", "both"]);
const revision = talkSubject.shape.revision;
const citation = z.object({ subjectId, app, recordId: id, revision }).strict();
export type OverviewCitation = z.infer<typeof citation>;
const guidance = z.object({
  kind: z.enum(["goal", "decision"]), text: ownerMemoryProse, reason: ownerMemoryProse,
  citation, feedbackCitation: citation.extend({ revision: z.literal(1) }),
}).strict();
const scope = z.object({
  app, accepted: z.array(guidance).max(8), omitted: z.number().int().min(0).max(256),
}).strict();

const job = z.object({
  jobId: id, revision, title: z.string().min(1).max(320).refine(s => Array.from(s).length <= 160),
}).strict();
const proposal = job.extend({ state: z.literal("proposed"), stage: z.literal("proposal") });
const task = job.extend({
  state: z.enum(["approved", "working", "stopping", "waiting-for-capacity", "blocked-configuration",
    "blocked-stale-approval", "blocked-lease-expired", "failed", "review"]),
  stage: z.enum(["queued", "in-progress", "stopping", "blocked", "awaiting-review"]),
}).refine(item => openWorkStages[item.state] === item.stage);
const lists = z.object({ proposals: z.array(proposal).max(8), tasks: z.array(task).max(8) }).strict();
const openWork = z.discriminatedUnion("status", [
  lists.extend({ status: z.literal("unknown") }),
  lists.extend({ status: z.literal("verified") }),
  lists.extend({ status: z.literal("review"), reason: z.enum(["links", "limit"]) }),
]).refine(work => {
  const jobs = [...work.proposals, ...work.tasks];
  return jobs.length <= 8 && new Set(jobs.map(j => j.jobId)).size === jobs.length &&
    (work.status === "review" || (work.status === "verified") === (jobs.length > 0));
});

export const overviewContext = z.object({
  subject: overviewTarget.extend({ kind: z.enum(["feature", "process"]), name: productName, scope: app }),
  scopes: z.array(scope).min(1).max(2), openWork, release: z.object({ status: z.literal("unknown") }).strict(),
}).strict();

// The UI must also match subject.id, revision and app against its still-current selection.
const overview = z.discriminatedUnion("status", [
  overviewContext.extend({ status: z.literal("found") }),
  overviewContext.extend({ status: z.literal("unknown"), reason: z.literal("no-accepted-memory") }),
  overviewContext.extend({ status: z.literal("review"), reason: z.enum(["shared-overlap", "omissions"]) }),
]);
export type OwnerOverview = z.infer<typeof overview>;

export function validGuidance(result: Pick<OwnerOverview, "subject" | "scopes"> & {
  status: OwnerOverview["status"] | "advisory"; reason?: string | null;
}) {
  const { subject, scopes } = result;
  const active = scopes.filter(s => s.accepted.length || s.omitted);
  if (!active.length && result.status !== "unknown") return false;
  if (active.length > 1 && (result.status !== "review" || result.reason !== "shared-overlap")) return false;
  if (active.length === 1 && (active[0].omitted
    ? result.status !== "review" || result.reason !== "omissions"
    : result.status !== "found" && result.status !== "advisory")) return false;
  const apps = subject.scope === "both" ? [subject.app, "both"] : [subject.app];
  return (subject.scope === "both" || subject.scope === subject.app) &&
    (subject.kind === "process" ? processId : featureId).safeParse(subject.id).success &&
    scopes.length === apps.length && scopes.every((s, i) => s.app === apps[i] && s.accepted.every(unit =>
      [unit.citation, unit.feedbackCitation].every(c => c.subjectId === subject.id && c.app === s.app)));
}
export const ownerOverview = overview.refine(validGuidance);
