import "server-only";
import { Prisma } from "@prisma/client";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import db from "../db";
import { projectAgentBriefing } from "./agent-briefing";
import { briefingQuery } from "./briefing-query";
import type { BriefingSearchQuery, searchBriefing } from "./briefing-search";
import { id, profileSpec } from "./contract";
import { inventoryRepository } from "./inventory-evidence";
import { talkPolicy } from "./talk-eligibility";
import { talkSubject } from "./talk-subject";

const projectId = "estio-pilot";
const expiry = z.number().int().positive().safe();
const enrollment = z.object({
  enrollmentId: id, harnessId: id, environmentId: id, harnessProjectId: id, threadId: id, runId: id,
  projectId: z.literal(projectId), repositoryId: z.literal(inventoryRepository.id),
  repository: z.literal(inventoryRepository.identity), base: z.string().regex(/^[a-f0-9]{40}$/),
  profile: profileSpec, expiresAtMs: expiry,
}).strict();
const intent = z.object({
  questionId: id, internalUserId: id, clerkUserId: id, projectId: z.literal(projectId), query: briefingQuery,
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
  check(Math.min(proof.expiresAtMs, proof.enrollment.expiresAtMs) > Date.now());
  return proof;
}

// The pilot uses the real Estio administrator and registered edition even for
// Substo. Queue state is separate from permission to read. Never bootstrap it.
async function authorize(tx: Tx, proof: Authority, lock: boolean) {
  const { enrollment: run, intent: owner } = proof;
  const deadline = Math.min(proof.expiresAtMs, run.expiresAtMs);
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

async function project(tx: Tx, query: BriefingSearchQuery, search: Search) {
  const memory = await search(tx, projectId, query);
  if (memory.status === "denied") return memory;
  if (!("subject" in memory) || !memory.subject) return { status: memory.status, reason: memory.reason } as const;
  const result = projectAgentBriefing({
    ...memory, openWork: { status: "unknown", items: [] }, release: { status: "unknown" },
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
      const projected = await project(tx, proof.intent.query, search);
      // A concurrent authority change aborts the repeatable-read snapshot
      // when we lock its original rows. Do not retry with a different grant.
      await authorize(tx, proof, true);
      recheck();
      return projected;
    }, { isolationLevel: "RepeatableRead" });
    recheck();
    return result;
  } catch {
    return { status: "denied" } as const;
  }
}
