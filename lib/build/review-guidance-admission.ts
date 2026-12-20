import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { publication } from "./release-publication";

export const guidanceAdmission = z.object({
  open: z.literal(true), generation: z.string().regex(/^[a-f0-9]{32}$/), serving: publication,
}).strict();

// Exactly one query target. A pool can sample before entry and after commit,
// but cannot substitute for the transaction that runs build_review_guidance.
export async function readGuidanceAdmission(source: { client: PrismaClient } | { tx: Prisma.TransactionClient },
  operation: "review" | "share" = "review") {
  try {
    const connection = "tx" in source ? source.tx : source.client;
    if ("tx" in source && "$transaction" in connection) return null;
    const rows = operation === "share" ? await connection.$queryRaw<{ sample: unknown }[]>`
      SELECT guidance_evidence.sample_share() AS sample
      WHERE current_user = session_user AND session_user = 'estio_guidance_share'` : await connection.$queryRaw<{ sample: unknown }[]>`
      SELECT review_admission.sample_guidance() AS sample
      WHERE current_user = session_user AND session_user = 'estio_guidance_review'`;
    return rows.length === 1 ? guidanceAdmission.parse(rows[0].sample) : null;
  } catch {
    return null;
  }
}
