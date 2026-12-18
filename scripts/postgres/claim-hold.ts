import { statSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../lib/studio/db";
import { createDbStudioQueue, type StudioQueue } from "../../lib/studio/worker/queue";

// During the database handover prove the actual claim works, but never commit
// a lease or dispatch a job until the guarded release publishes its manifest.
export function holdClaims(queue: StudioQueue, prisma: Pick<PrismaClient, "$transaction">,
  held = () => !!statSync("/home/martin/.deploy-state/postgres-claims-held", {throwIfNoEntry:false})): StudioQueue {
  return {...queue, async claim(...args) {
    if (!held()) return queue.claim(...args);
    const rollback = new Error("handover claim probe");
    try {
      await prisma.$transaction(async tx => {
        await createDbStudioQueue(createStudioDb(tx)).claim(...args);
        throw rollback;
      });
      throw new Error("Claim probe did not roll back");
    } catch (error) {
      if (error !== rollback) throw error;
      return [];
    }
  }};
}
