import "server-only";
import { Prisma } from "@prisma/client";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import db from "../db";
import { projectAgentBriefing } from "./agent-briefing";
import { currentPlan, verifyPlanCards } from "./briefing-work";
import { id, profileSpec, selectProfile } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import type { DirectBriefing } from "./subject-briefing";
import { planningId } from "./subject-discussions-api";
import { talkPolicy } from "./talk-eligibility";
import { talkSubject } from "./talk-subject";

const projectId = "estio-pilot";
const phase = z.enum(["startup", "before-edit"]);
const revision = talkSubject.shape.revision;
const caller = z.object({
  harnessId: id, environmentId: id, harnessProjectId: id, threadId: id, runId: id,
  workerId: id, projectId: z.literal(projectId), repositoryId: z.literal(inventoryRepository.id),
  repository: z.literal(inventoryRepository.identity), base: z.string().regex(/^[a-f0-9]{40}$/), profile: profileSpec,
}).strict();
const assignment = z.object({
  caller, phase, jobId: id, revision, policyRevision: revision, talkId: planningId, planRunId: id,
  subject: talkSubject, leaseDigest: z.string().regex(/^[a-f0-9]{64}$/), expiresAtMs: z.number().int().positive().safe(),
}).strict();
type Assignment = z.infer<typeof assignment>;

// Private, content-free observations. The verifier must independently authenticate
// this run and resolve its current authorization. Neither is a request parameter.
export type BriefingVerifier = {
  caller(): unknown;
  assignment(operation: z.infer<typeof phase>): unknown;
};

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified briefing assignment");
}

function verify(source: BriefingVerifier, operation: z.infer<typeof phase>) {
  const rawCaller = source.caller();
  const observed = caller.parse(rawCaller);
  const rawProof = source.assignment(operation);
  const proof = assignment.parse(rawProof);
  check(same(rawCaller, observed) && same(rawProof, proof));
  check(proof.phase === operation && same(proof.caller, observed) && proof.expiresAtMs > Date.now());
  return proof;
}

type Row = {
  id: string; key: string; talkId: string; plan: unknown; leaseUntil: Date;
  profiles: unknown; worker: unknown;
};

// Compare the lease inside PostgreSQL. Do not fetch a bearer, transcript,
// checkpoint, browser identity or unrelated worker configuration. This pilot
// supports a first, owner-approved Talk attempt on its original pinned model.
async function assigned(tx: Prisma.TransactionClient, a: Assignment, lock: boolean) {
  const c = a.caller;
  const rows = await tx.$queryRaw<Row[]>`
    SELECT j.id, j.key, t.id AS "talkId", t.plan, j."leaseUntil", b.profiles,
      (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(b.worker)
        WHERE key IN ('catalog','quotaBuckets','usage')) AS worker
    FROM "BuildJob" j
    JOIN "BuildTalk" t ON t."projectId" = j."projectId" AND t.id = j.checkpoint->>'talkId'
    JOIN "BuildControl" b ON b."projectId" = j."projectId" AND b.id = 'build'
    JOIN "BuildRepository" r ON r."projectId" = j."projectId" AND r.id = ${c.repositoryId}
    JOIN "BuildEdition" e ON e."projectId" = j."projectId" AND e.key = ${a.subject.app}
    JOIN "User" u ON u.id = j.approval->>'actor' AND u."authRealm" = 'estio'
      AND u."platformRole" = 'PLATFORM_ADMIN' AND u."clerkId" IS NOT NULL
    WHERE j."projectId" = ${projectId} AND r.identity = ${c.repository}
      AND j.id = ${a.jobId} AND j.revision = ${a.revision} AND j.state = 'working'
      AND j."workerId" = ${c.workerId} AND j."leaseUntil" > (clock_timestamp() AT TIME ZONE 'UTC')
      AND j."leaseToken" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND encode(sha256(convert_to(j."leaseToken",'UTF8')), 'hex') = ${a.leaseDigest}
      AND NOT b.paused AND b.revision = ${a.policyRevision}
      AND t.id = ${a.talkId} AND t."threadId" = ${c.threadId} AND t.state = 'idle'
      AND t.base = ${c.base} AND j.spec->>'baseRevision' = t.base
      AND t.plan->>'runId' = ${a.planRunId} AND octet_length(t.plan::text) <= 524288
      AND NOT j.approval ?| ARRAY['standingGrantId','auto','redo']
      AND NOT j.checkpoint ? 'workflow' AND j.checkpoint->'stopped' IS DISTINCT FROM 'true'::jsonb
      AND j.approval->'actor' = to_jsonb(u.id) AND u.id <> 'policy' AND u.id NOT LIKE 't3:%'
      AND j.approval->'policyRevision' = to_jsonb(b.revision) AND j.attempt->'policyRevision' = to_jsonb(b.revision)
      AND j.attempt->'count' = '1'::jsonb AND NOT j.attempt ? 'nextProfileId'
      AND j.attempt->'exhaustedBuckets' = '[]'::jsonb AND j.attempt->'history' = '[]'::jsonb
      AND j.attempt->'profile' = t.profile AND j.approval->'profile' = t.profile
      AND t.profile = ${JSON.stringify(c.profile)}::jsonb
    LIMIT 2 ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  check(rows.length === 1 && rows[0].leaseUntil.getTime() > Date.now());
  const row = rows[0];
  const profile = talkPolicy(row).pinned(c.profile);
  check(profile && profile.account === "default");
  return row;
}

/** Called only with the private direct reader. Never use a question, search
 * fallback, workspace snapshot, operator session or worker mutation here. */
export async function pullFromSnapshot(operation: z.infer<typeof phase>, source: BriefingVerifier,
  direct: (tx: Prisma.TransactionClient, projectId: string, subject: z.infer<typeof talkSubject>) => ReturnType<DirectBriefing>) {
  try {
    if (typeof source?.caller !== "function" || typeof source.assignment !== "function")
      return { status: "unsupported" } as const;
    const a = verify(source, phase.parse(operation));
    const { profile } = a.caller;
    const recheck = () => check(same(verify(source, operation), a));
    const { result, deadline } = await db.$transaction(async tx => {
      const row = await assigned(tx, a, false);
      const plan = currentPlan(row, a.subject);
      check(plan && plan.plan.started.includes(row.key));
      const cards = await verifyPlanCards(tx, projectId, a.subject, new Map([[a.talkId, plan]]));
      check(!cards.failure && cards.verified.has(row.key) && cards.byKey.get(row.key)?.id === a.jobId);
      const spec = cards.specs.get(row.key);
      check(spec && spec.tools.includes("code-write") && profile.quality >= spec.quality && selectProfile([profile], spec));
      const nodes = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "BuildNode" WHERE "projectId" = ${projectId}
          AND id = ANY(${spec.nodeIds}::text[]) ORDER BY id FOR SHARE`;
      check(nodes.length === spec.nodeIds.length);
      recheck();
      check(row.leaseUntil.getTime() > Date.now());
      const memory = await direct(tx, projectId, a.subject);
      check("subject" in memory && memory.subject);
      const result = projectAgentBriefing({
        ...memory, openWork: { status: "unknown", items: [] }, release: { status: "unknown" },
      }, true);
      check("subject" in result);
      // Repeatable read rejects a changed authority row when we try to lock
      // its original version. Recheck the clock and private proof after waits.
      const current = await assigned(tx, a, true);
      recheck();
      return { result, deadline: current.leaseUntil.getTime() };
    }, { isolationLevel: "RepeatableRead" });
    recheck();
    check(deadline > Date.now());
    return result;
  } catch {
    return { status: "denied" } as const;
  }
}
