import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { guidanceAdmission } from "./review-guidance";

// Exactly one query target. A pool can sample before entry and after commit,
// but cannot substitute for the transaction that runs build_review_guidance.
export async function readGuidanceAdmission(source: { client: PrismaClient } | { tx: Prisma.TransactionClient }) {
  try {
    const connection = "tx" in source ? source.tx : source.client;
    if ("tx" in source && "$transaction" in connection) return null;
    const rows = await connection.$queryRaw<{ sample: unknown }[]>`
      SELECT review_admission.sample_guidance() AS sample
      WHERE current_user = session_user AND session_user = 'estio_guidance_review'`;
    return rows.length === 1 ? guidanceAdmission.parse(rows[0].sample) : null;
  } catch {
    return null;
  }
}
