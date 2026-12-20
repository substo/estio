import "server-only";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import db from "../db";
import { publication, type Publication } from "./release-publication";
import { samePublication } from "./review-document-evidence";

const admission = z.object({
  open: z.literal(true),
  generation: z.string().regex(/^[0-9a-f]{32}$/),
  serving: publication,
}).strict();

// Supply only a local, independent observation of the serving artifact.
// The caller compares this sample to the original opening on every recheck.
export async function readReviewPublication(readServing: () => Promise<Publication | null>, tx?: Prisma.TransactionClient) {
  try {
    if (tx !== undefined && (!tx || "$transaction" in tx)) return null;
    const rows = await (tx ?? db).$queryRaw<{ sample: unknown }[]>`
      SELECT review_admission.sample(${tx !== undefined}) AS sample`;
    if (rows.length !== 1) return null;
    const current = admission.parse(rows[0].sample);
    // Take this observation after any lock wait, on every call.
    if (!samePublication(current.serving, publication.parse(await readServing()))) return null;
    return current;
  } catch {
    return null;
  }
}
