import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { Permit } from "../routing-handoff";

// Only the test authority is simulated. The receiver uses its private schema.
export async function provisionDiscussion(db: PrismaClient, generation: string, p: Permit,
  expires: number, proof = randomUUID()) {
  await db.$executeRaw`INSERT INTO dearbuild_host.discussion
    (thread,generation,author,talk,latest,eligible,busy,assignment,admission,policy,purpose,
     purpose_revision,worker,environment,remote_project,profile)
    VALUES (${p.threadId},${generation}::uuid,${p.authorId},${p.talkId},${p.previousRun},true,false,
      ${p.assignmentId},${p.admission},${p.policyRevision},${p.purposeDigest},${p.purposeRevision},
      ${p.workerId},${p.environment},${p.remoteProject},${p.profile})`;
  await issueReferencePermission(db,generation,p,expires,proof);
}

export async function issueReferencePermission(db: PrismaClient, generation: string, p: Permit,
  expires: number, proof = randomUUID()) {
  const {routingPermitDigest} = await import("../routing-postgres");
  await db.$executeRaw`INSERT INTO dearbuild_host.permission
    (proof,sender,generation,thread,event,revision,recorded_at,scope,expires,allowed)
    VALUES (${proof}::uuid,session_user,${generation}::uuid,${p.threadId},${p.eventId}::uuid,
      ${p.classificationRevision},${p.recordedAt}::timestamptz,${routingPermitDigest(p)},${expires},true)`;
}
