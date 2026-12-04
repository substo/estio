import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { verifyCronAuthorization } from "@/lib/cron/auth";
import { hasStudioDatabaseConfig } from "@/lib/studio/config";
import { studioDb } from "@/lib/studio/studio-db";
import { dispatchDueStudioSchedules } from "@/lib/studio/schedule-dispatcher";
import { dispatchReadingLevels } from "@/lib/studio/knowledge-reading-levels";
import { dispatchKnowledgeSynthesis } from "@/lib/studio/knowledge-synthesis";
import { dispatchKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { dispatchKnowledgeTriage } from "@/lib/studio/knowledge-triage";
import { dispatchLearnProjects } from "@/lib/studio/knowledge-learn-project";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request: Request) {
  const auth = verifyCronAuthorization(request);
  if (!auth.ok) return auth.response;
  if (!hasStudioDatabaseConfig()) return Response.json({ skipped: true, reason: "Studio is not configured." }, { headers: { "Cache-Control": "no-store" } });
  try {
    await studioDb.call("studio_prune_youtube_schedule_authorizations");
    const result = await dispatchDueStudioSchedules({ db: studioDb, dispatchKnowledge: async () => {
      const reading = await dispatchReadingLevels(studioDb);
      const synthesis = await dispatchKnowledgeSynthesis(studioDb);
      return { queued: reading.queued + synthesis.queued, unconfirmed: reading.unconfirmed + synthesis.unconfirmed };
    } });
    const manifest = await readFile(join(homedir(), ".deploy-state", "current-release.json"), "utf8")
      .then(body => JSON.parse(body) as { revision?: unknown }).catch(() => null);
    if (typeof manifest?.revision === "string") {
      await studioDb.call("studio_wake_conversation_learning", { p_revision: manifest.revision });
    }
    await studioDb.call("studio_claim_due_knowledge_watches", { p_limit: 25 });
    const discovery = await dispatchKnowledgeDiscovery(studioDb);
    // Triage is recommendation-only housekeeping. A failure there must not mark the whole sweep unconfirmed.
    const triage = await dispatchKnowledgeTriage(studioDb).catch(() => ({ sorted: 0, queued: 0, unconfirmed: 1 }));
    const learning = await dispatchLearnProjects(studioDb).catch(() => ({ advanced: 0, unconfirmed: 1 }));
    return Response.json({ ...result, discovery, triage, learning }, { status: result.outcomes.unconfirmed || discovery.unconfirmed ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Studio schedule dispatch could not be confirmed." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
