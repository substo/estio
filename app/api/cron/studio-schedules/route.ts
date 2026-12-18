import { dispatchKnowledgeMaintenance } from "@/lib/studio/knowledge-maintenance";
import { deliverKnowledgeChangeNotifications } from "@/lib/studio/knowledge-change-notifications";
import { deliverKnowledgeCliNotifications } from "@/lib/studio/knowledge-cli-notifications";
import { deliverImportNotifications } from "@/lib/studio/import-notifications";
import { getRuntimeBuildId } from "@/lib/runtime/build-id";
import { readServingRelease } from "@/lib/runtime/serving-release";
import { verifyCronAuthorization } from "@/lib/cron/auth";
import { hasStudioDatabaseConfig } from "@/lib/studio/config";
import { studioDb } from "@/lib/studio/studio-db";
import { dispatchDueStudioSchedules } from "@/lib/studio/schedule-dispatcher";
import { dispatchReadingLevels } from "@/lib/studio/knowledge-reading-levels";
import { dispatchKnowledgeSynthesis } from "@/lib/studio/knowledge-synthesis";
import { dispatchKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { dispatchKnowledgeTriage } from "@/lib/studio/knowledge-triage";
import { defaultTrendsAuthority } from "@/lib/studio/trends/authority";
import { dispatchTrendsMonitors } from "@/lib/studio/trends/monitoring/dispatch";
import { createDeviceStore } from "@/lib/studio/trends/devices/store";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request: Request) {
  const auth = verifyCronAuthorization(request);
  if (!auth.ok) return auth.response;
  if (!hasStudioDatabaseConfig()) return Response.json({ skipped: true, reason: "Studio is not configured." }, { headers: { "Cache-Control": "no-store" } });
  // Retention must run even when an existing schedule or maintenance call fails.
  const trendsSweep = dispatchTrendsMonitors(studioDb, { authority: defaultTrendsAuthority() }).catch(() => ({ unconfirmed: 1 }));
  const deviceSweep = createDeviceStore({ db: studioDb }).sweepExpiredLeases()
    .then(result => result.ok ? { ...result.data, unconfirmed: false } : { unconfirmed: true })
    .catch(() => ({ unconfirmed: true }));
  try {
    const imports = await studioDb.call<number>("studio_import_knowledge_nudge")
      .then(async advanced => { await deliverImportNotifications(); return { advanced, unconfirmed: false }; })
      .catch(() => ({ advanced: 0, unconfirmed: true }));
    await deliverKnowledgeChangeNotifications().catch(() => console.warn("Knowledge change notification delivery failed."));
    await deliverKnowledgeCliNotifications().catch(() => console.warn("Knowledge CLI notification delivery failed."));
    await studioDb.call("studio_prune_youtube_schedule_authorizations");
    const maintenance = await dispatchKnowledgeMaintenance(studioDb).catch(() => ({ queued: 0, checks: 0, summaries: 0, unconfirmed: 1 }));
    const result = await dispatchDueStudioSchedules({ db: studioDb, dispatchKnowledge: async () => {
      const reading = await dispatchReadingLevels(studioDb);
      const synthesis = await dispatchKnowledgeSynthesis(studioDb);
      return { queued: reading.queued + synthesis.queued, unconfirmed: reading.unconfirmed + synthesis.unconfirmed };
    } });
    const revision = await readServingRelease(await getRuntimeBuildId());
    const woken = revision ? await studioDb.call<number>("studio_wake_conversation_learning", { p_revision: revision }) : null;
    await studioDb.call("studio_claim_due_knowledge_watches", { p_limit: 25 });
    const discovery = await dispatchKnowledgeDiscovery(studioDb);
    // Triage is recommendation-only housekeeping. A failure there must not mark the whole sweep unconfirmed.
    const triage = await dispatchKnowledgeTriage(studioDb).catch(() => ({ sorted: 0, queued: 0, unconfirmed: 1 }));
    const [trends, trendsDevices] = await Promise.all([trendsSweep, deviceSweep]);
    return Response.json({ ...result, imports, discovery, triage, maintenance, trends, trendsDevices, conversationWake: { serving: Boolean(revision), woken } }, { status: result.outcomes.unconfirmed || discovery.unconfirmed || imports.unconfirmed || maintenance.unconfirmed || trendsDevices.unconfirmed ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    await Promise.all([trendsSweep, deviceSweep]);
    return Response.json({ error: "Studio schedule dispatch could not be confirmed." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
