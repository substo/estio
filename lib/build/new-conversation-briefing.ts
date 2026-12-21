import "server-only";
import { Prisma } from "@prisma/client";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import db from "../db";
import { projectAgentBriefing } from "./agent-briefing";
import { briefingWorkItem } from "./briefing-preview-api";
import { openWork } from "./briefing-work";
import { briefingQuery } from "./briefing-query";
import type { BriefingSearchQuery, searchBriefing } from "./briefing-search";
import { id, profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import { checkedBriefing, currentLibraryCheck } from "./library-check";
import { differences } from "./library-check-api";
import { talkPolicy } from "./talk-eligibility";
import { talkSubject } from "./talk-subject";

const projectId = "estio-pilot";
const expiry = z.number().int().positive().safe();
const enrollment = z.object({
  enrollmentId: id, harnessId: id, environmentId: id, harnessProjectId: id, threadId: id, runId: id,
  projectId: z.literal(projectId), repositoryId: z.literal(inventoryRepository.id),
  repository: z.literal(inventoryRepository.identity), base: z.string().regex(/^[a-f0-9]{40}$/),
  profile: profileSpec, expiresAtMs: expiry,
  // Read-only previews can omit this. Disclosure to a child cannot.
  ledgerGeneration: z.string().uuid().optional(),
}).strict();
const ownerVersion = z.string().uuid();
const intent = z.object({
  questionId: id, internalUserId: id, clerkUserId: id, projectId: z.literal(projectId), query: briefingQuery,
  // Disclosure of a dated observation requires a separate, exact opt-in.
  // Never send the grant, membership version or bundle digest to the child.
  sample: z.object({ version: z.string().regex(/^[a-f0-9]{64}$/), ownerVersion }).strict().optional(),
  work: z.object({ items: z.array(briefingWorkItem).min(1).max(8), ownerVersion }).strict().optional(),
}).strict();
const authority = z.object({
  grantId: id, operation: z.enum(["review-selection", "read-guidance"]), enrollment, intent,
  policyRevision: talkSubject.shape.revision, expiresAtMs: expiry,
}).strict();
type Authority = z.infer<typeof authority>;
type Tx = Prisma.TransactionClient;

// Private server dependencies only. Observe the enrolled destination, original
// owner request and current grant independently. Never derive one from another.
export type NewConversationVerifier = {
  enrollment(): unknown;
  intent(): unknown;
  authority(): unknown;
};

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified first question");
}

// Server only. This validates private observations, not access to the database.
export function verifyQuestionProof(source: NewConversationVerifier) {
  const raw = source.authority();
  const proof = authority.parse(raw);
  check(same(raw, proof) && same(source.enrollment(), proof.enrollment) && same(source.intent(), proof.intent));
  const { app, selection } = proof.intent.query;
  check(selection ? proof.operation === "read-guidance" && selection.app === app : proof.operation === "review-selection");
  if ("sample" in proof.intent) check(proof.intent.sample && selection);
  if ("work" in proof.intent) check(proof.intent.work && selection);
  if (proof.intent.work && proof.intent.sample) check(proof.intent.sample.ownerVersion === proof.intent.work.ownerVersion);
  check(Math.min(proof.expiresAtMs, proof.enrollment.expiresAtMs) > Date.now());
  return proof;
}

// The pilot uses the real Estio administrator and registered edition even for
// Substo. Queue state is separate from permission to read. Never bootstrap it.
async function authorize(tx: Tx, proof: Authority, lock: boolean) {
  const { enrollment: run, intent: owner } = proof;
  const deadline = Math.min(proof.expiresAtMs, run.expiresAtMs);
  const membership = owner.sample ?? owner.work;
  if (membership) {
    const member = await tx.$queryRaw<{allowed: number}[]>`
      SELECT 1 AS allowed FROM "BuildProjectMember"
      WHERE "projectId" = ${projectId} AND "userId" = ${owner.internalUserId}
        AND role = 'OWNER' AND "revokedAt" IS NULL AND "reviewVersion"::text = ${membership.ownerVersion}
      ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
    check(member.length === 1);
  }
  const rows = await tx.$queryRaw<{ profiles: unknown; worker: unknown }[]>`
    SELECT b.profiles,
      (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(b.worker)
        WHERE key IN ('catalog','quotaBuckets','usage')) AS worker
    FROM "BuildControl" b
    JOIN "BuildRepository" r ON r."projectId" = b."projectId" AND r.id = ${run.repositoryId}
    JOIN "BuildEdition" e ON e."projectId" = b."projectId" AND e.key = ${owner.query.app}
    JOIN "User" u ON u.id = ${owner.internalUserId} AND u."clerkId" = ${owner.clerkUserId}
      AND u."authRealm" = 'estio' AND u."platformRole" = 'PLATFORM_ADMIN'
    WHERE b."projectId" = ${projectId} AND b.id = 'build' AND b.revision = ${proof.policyRevision}
      AND r.identity = ${run.repository} AND extract(epoch FROM clock_timestamp()) * 1000 < ${deadline}
    LIMIT 2 ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
  check(rows.length === 1 && talkPolicy(rows[0]).pinned(run.profile)?.account === "default");
}

type Search = (tx: Tx, projectId: string, query: BriefingSearchQuery) => ReturnType<typeof searchBriefing>;

async function project(tx: Tx, query: BriefingSearchQuery, search: Search, work: Authority['intent']['work']) {
  const memory = await search(tx, projectId, query);
  if (memory.status === "denied") return memory;
  if (!("subject" in memory) || !memory.subject) return { status: memory.status, reason: memory.reason } as const;
  const result = projectAgentBriefing({
    ...memory, release: { status: "unknown" },
    openWork: work ? await openWork(tx, projectId, memory.subject) : { status: "unknown", items: [] },
  }, !!query.selection);
  if (!("subject" in result)) return { status: "review", reason: "identity" } as const;
  const { id, revision, app } = result.subject;
  if (query.selection) {
    check(result.match === "explicit" && same(query.selection, { id, revision, app }));
    return result;
  }
  // Even a single strong match is only a pointer for private owner review.
  // Never return the block, a label, or evidence about its journal here.
  check(result.match === "advisory" && app === query.app);
  return { status: "review", reason: "confirm-selection", selection: { id, revision, app } } as const;
}

/** Internal composition with the existing search and locked subject reader. */
export async function readVerifiedQuestion(source: NewConversationVerifier, search: Search) {
  try {
    if (typeof source?.enrollment !== "function" || typeof source.intent !== "function" ||
        typeof source.authority !== "function") return { status: "unsupported" } as const;
    const proof = verifyQuestionProof(source);
    const recheck = () => check(same(verifyQuestionProof(source), proof));
    const result = await db.$transaction(async tx => {
      await authorize(tx, proof, false);
      recheck();
      const projected = await project(tx, proof.intent.query, search, proof.intent.work);
      if (proof.intent.work) {
        check("subject" in projected && projected.status === "found" && projected.match === "explicit");
        check(projected.openWork.status === "verified" && same(proof.intent.work.items, projected.openWork.items));
      }
      // Check the observation before locking the original membership again.
      // An async filesystem read must not extend a revoked permission.
      const sample = proof.intent.sample
        ? await currentLibraryCheck(proof.intent.query.app, proof.intent.query.selection!.id)
        : undefined;
      // A concurrent authority change aborts the repeatable-read snapshot
      // when we lock its original rows. Do not retry with a different grant.
      await authorize(tx, proof, true);
      recheck();
      if (proof.intent.sample) {
        check("subject" in projected && projected.match === "explicit" && projected.status === "found");
        check(sample && sample.version === proof.intent.sample.version);
        const paired = checkedBriefing(projected, sample);
        check(paired && !paired.oversize);
        return { ...projected, release: sample.result, differences: differences(sample.result), promptBlock: paired.evidence };
      }
      return projected;
    }, { isolationLevel: "RepeatableRead" });
    recheck();
    return result;
  } catch {
    return { status: "denied" } as const;
  }
}
