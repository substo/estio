import "server-only";
import type { BuildTalk, Prisma } from "@prisma/client";
import { verifyPlanCards } from "./briefing-work";
import { threadIdPattern } from "./conversations";
import { validateScopeEntry } from "./delivery";
import type { BuildAdmin } from "./project-access";
import { withConfirmedSelection } from "./subject-briefing";
import { discussionLimit, planningId, type OwnerDiscussions, type OwnerDiscussionsRequest } from "./subject-discussions-api";
import { checkedTalks, type TalkPlan } from "./talk";
import { planKey } from "./talk-policy";
import { savedPlan } from "./talk-subject";

const candidateLimit = 32;
const maxPlanBytes = 512 * 1024;
type Candidate = Pick<BuildTalk, "id" | "plan" | "threadId" | "updatedAt"> & {
  state: "queued" | "thinking" | "idle" | "waiting" | "error";
  ambiguous: boolean;
  rowVersion: string;
};

// Internal only. The owner list applies its display limit after this window.
// Routing needs every verified card, including those outside the display list.
export async function discussionWindow(tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  projectId: string, target: OwnerDiscussionsRequest["target"], firstRevision: number) {
  // Limit after exact selection. Check collisions outside the window too,
  // including archived or differently scoped bindings. Never call talks():
  // workspace housekeeping can archive otherwise open discussions.
  const rows = await tx.$queryRaw<Candidate[]>`
    WITH candidates AS MATERIALIZED (
      SELECT id, state, "threadId", "updatedAt", xmin::text AS "rowVersion",
        CASE WHEN octet_length(plan::text) <= ${maxPlanBytes} THEN plan END AS plan
      FROM "BuildTalk"
      WHERE "projectId" = ${projectId} AND state IN ('queued','thinking','idle','waiting','error')
        AND plan #>> '{subject,id}' = ${target.id} AND plan #>> '{subject,app}' = ${target.app}
        AND NOT plan ? 'archived' AND NOT plan ? 'executionJobId'
      ORDER BY "updatedAt" DESC, id COLLATE "C" LIMIT ${candidateLimit + 1}
    )
    SELECT c.*,
      (EXISTS (SELECT 1 FROM "BuildTalk" t WHERE t."projectId" = ${projectId} AND t.id = c.id OFFSET 1)
        OR EXISTS (SELECT 1 FROM "BuildTalk" t WHERE t."projectId" = ${projectId}
          AND (t."threadId" = c.id OR (t."threadId" = c."threadId" AND t.state <> 'execution' AND t.id <> c.id)))
      ) AS ambiguous
    FROM candidates c ORDER BY c."updatedAt" DESC, c.id COLLATE "C"`;

  const candidates = rows.slice(0, candidateLimit);
  const plans = new Map<string, { talkId: string; plan: TalkPlan; keys: string[]; subjectRevision: number }>();
  for (const row of candidates) {
    if (row.ambiguous || !planningId.safeParse(row.id).success ||
        (row.threadId !== null && !threadIdPattern.test(row.threadId))) continue;
    const parsed = savedPlan.safeParse(row.plan);
    if (!parsed.success || !parsed.data?.subject) continue;
    const plan = parsed.data, subject = parsed.data.subject;
    if (subject.id !== target.id || subject.app !== target.app ||
        subject.revision < firstRevision || subject.revision > target.revision ||
        (plan.items.length ? !row.threadId || !plan.runId.trim() : plan.runId !== "")) continue;
    try { for (const item of plan.items) item.scope.forEach(validateScopeEntry); }
    catch { continue; }
    const keys = plan.items.map((_, i) => planKey(row.id, plan.runId, i));
    if (new Set(plan.started).size !== plan.started.length || plan.started.some(key => !keys.includes(key))) continue;
    plans.set(row.id, { talkId: row.id, plan, keys, subjectRevision: subject.revision });
  }

  // Talk permits a draft before any proposals exist. Check raw keys first:
  // a missing checkpoint must never make a broken job look like no job.
  const keys = [...plans.values()].flatMap(p => p.keys);
  const found = keys.length ? await tx.$queryRaw<{ key: string; ambiguous: boolean }[]>`
    SELECT j.key, count(*) <> 1 OR bool_or(EXISTS (
      SELECT 1 FROM "BuildJob" other WHERE other."projectId" = j."projectId" AND other.id = j.id OFFSET 1
    )) AS ambiguous
    FROM "BuildJob" j WHERE j."projectId" = ${projectId} AND j.key = ANY(${keys}::text[])
    GROUP BY j.key` : [];
  const jobs = new Map(found.map(row => [row.key, row]));
  const linked = new Map([...plans].filter(([, p]) => p.keys.some(key => jobs.has(key))));
  const cards = await verifyPlanCards(tx, projectId, target, linked);
  const eligible = candidates.filter(row => {
    const binding = plans.get(row.id);
    if (!binding) return false;
    if (!linked.has(row.id)) return !binding.plan.started.length;
    return binding.keys.every(key => !jobs.get(key)?.ambiguous && cards.verified?.has(key));
  });
  const truncated = rows.length > candidateLimit || candidates.some(row => row.plan === null) || cards.failure === "limit";
  return { eligible, plans, cards, truncated, count: candidates.length };
}

export function readSubjectDiscussions(target: OwnerDiscussionsRequest["target"], issued: BuildAdmin) {
  return withConfirmedSelection(issued, target, async (tx, projectId, firstRevision) => {
    const window = await discussionWindow(tx, projectId, target, firstRevision);
    const { eligible, plans } = window;
    const checked = await checkedTalks(tx, issued.project, eligible);
    const items = checked.slice(0, discussionLimit).map(({ talk }) => {
      const { plan, subjectRevision } = plans.get(talk.id)!;
      return { talkId: talk.id, updatedAt: talk.updatedAt.toISOString(), subjectRevision,
        review: !!plan.subjectReview || subjectRevision !== target.revision };
    });
    const truncated = window.truncated || checked.length > discussionLimit;
    const review = truncated || checked.length !== window.count || items.some(i => i.review);
    return { target, status: review ? "review" : items.length ? "verified" : "unknown", truncated, items } satisfies OwnerDiscussions;
  });
}
