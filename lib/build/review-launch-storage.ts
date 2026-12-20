import "server-only";
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { BuildForbidden } from "./project-access";

type Tx = Prisma.TransactionClient;
type Key = { projectId: string; commitment: string; binding: string };

// One pilot. Serialize quota decisions and absent-row cancellation with Begin.
// ReadCommitted takes a new snapshot after the advisory lock wait. The primary
// key excludes reuse across authorities, publications and server restarts.
async function admissionLock(tx: Tx) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(1684170092, 1)::text`;
}

export async function reserveLaunch(tx: Tx, key: Key, cancel: boolean) {
  const { projectId, commitment, binding } = key;
  await admissionLock(tx);
  if (cancel) {
    const changed = await tx.$executeRaw`UPDATE public."BuildReviewLaunch" SET state = 'cancelled'
      WHERE "projectId" = ${projectId} AND commitment = ${commitment} AND binding = ${binding}
        AND state IN ('reserved', 'pending')`;
    if (changed === 1) return;
  }
  await tx.$executeRaw`DELETE FROM public."BuildReviewLaunch" WHERE "projectId" = ${projectId}
    AND commitment IN (SELECT commitment FROM public."BuildReviewLaunch" WHERE "projectId" = ${projectId}
      AND "createdAt" <= clock_timestamp() - interval '10 minutes'
      ORDER BY "createdAt" LIMIT 32 FOR UPDATE SKIP LOCKED)`;
  const rows = await tx.$queryRaw<{ createdAt: Date }[]>`
    INSERT INTO public."BuildReviewLaunch" ("projectId", commitment, binding, state, "createdAt")
    SELECT ${projectId}, ${commitment}, ${binding}, ${cancel ? "cancelled" : "reserved"}, date_trunc('milliseconds', clock_timestamp())
    WHERE (SELECT count(*) FROM public."BuildReviewLaunch" WHERE "projectId" = ${projectId}) < 128
    ON CONFLICT DO NOTHING RETURNING "createdAt"`;
  if (rows.length !== 1) throw new BuildForbidden();
  if (!cancel) return reservationWindow(rows[0].createdAt);
}

function reservationWindow(createdAt: Date) {
  const start = createdAt.getTime();
  return { start, end: start + 4000 };
}

export async function consumeLaunch(tx: Tx, { projectId, commitment, binding }: Key) {
  await admissionLock(tx);
  const renderId = randomBytes(16).toString("hex");
  const rows = await tx.$queryRaw<{ createdAt: Date }[]>`
    UPDATE public."BuildReviewLaunch" SET state = 'pending', "renderId" = ${renderId},
      "renderedAt" = date_trunc('milliseconds', clock_timestamp())
    WHERE "projectId" = ${projectId} AND commitment = ${commitment} AND binding = ${binding}
      AND state = 'reserved' AND "createdAt" <= clock_timestamp() AND clock_timestamp() < "createdAt" + interval '4 seconds'
      AND (SELECT count(*) FROM public."BuildReviewLaunch" WHERE "projectId" = ${projectId}
        AND state = 'pending' AND "renderedAt" > clock_timestamp() - interval '30 seconds') < 32
    RETURNING "createdAt"`;
  if (rows.length !== 1) throw new BuildForbidden();
  return { renderId, window: reservationWindow(rows[0].createdAt) };
}

// The exact row update serializes with Cancel and other collectors. The caller
// must also lock and verify the original document ticket in this transaction.
export async function collectLaunch(tx: Tx, { projectId, commitment, binding }: Key, renderId: string) {
  const rows = await tx.$queryRaw<{ renderedAt: Date }[]>`
    UPDATE public."BuildReviewLaunch" SET state = 'collected'
    WHERE "projectId" = ${projectId} AND commitment = ${commitment} AND binding = ${binding}
      AND state = 'pending' AND "renderId" = ${renderId} AND "renderedAt" <= clock_timestamp()
      AND clock_timestamp() < "renderedAt" + interval '30 seconds' RETURNING "renderedAt"`;
  if (rows.length !== 1) throw new BuildForbidden();
  const start = rows[0].renderedAt.getTime();
  return { start, end: start + 30_000 };
}
