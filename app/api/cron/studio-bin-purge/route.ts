import prisma from "@/lib/db";
import { productionErasureJournal } from "@/lib/studio/knowledge-erasure-journal";
import { runStudioErasurePurge } from "@/lib/studio/knowledge-erasure-purge";
import { verifyCronAuthorization } from "@/lib/cron/auth";
import { hasStudioDatabaseConfig } from "@/lib/studio/config";
import { studioDb } from "@/lib/studio/studio-db";
import { createStudioR2Store, readStudioR2Config } from "@/lib/studio/media-r2";
import { runStudioBinPurge } from "@/lib/studio/bin-purge";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Nightly: prune unused Knowledge excerpts, then permanently remove Studio items that have been in the bin for 30 days (stored files first, then rows). */
export async function GET(request: Request) {
  const auth = verifyCronAuthorization(request);
  if (!auth.ok) return auth.response;
  if (!hasStudioDatabaseConfig()) return Response.json({ skipped: true, reason: "Studio is not configured." }, { headers: { "Cache-Control": "no-store" } });
  // Idempotent retention prune of unused Knowledge excerpts. A failure here must not block the bin purge.
  const excerpts = await studioDb.call<number>("studio_knowledge_prune_all_excerpts").catch(() => null);
  const config = readStudioR2Config();
  try {
    const store = config ? createStudioR2Store(config) : null;
    const result = await runStudioBinPurge({ db: studioDb, store, log: message => console.error(`[studio-bin] ${message}`) });
    const skipped = store ? {} : { mediaSkipped: true, reason: "Media storage is not configured." };
    const erasure = process.env.STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID
      ? store
        ? await runStudioErasurePurge(prisma, productionErasureJournal(), store)
        : { failed: 1 }
      : null;
    return Response.json({ ...result, ...skipped, erasure, excerptsPruned: excerpts }, {
      status: result.failed || erasure?.failed ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Studio bin purge could not run." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
