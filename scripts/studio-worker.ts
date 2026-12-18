#!/usr/bin/env tsx
import { createKnowledgeSynthesisHandler } from "../lib/studio/worker/knowledge-synthesis";
import { createBrandProfileHandler } from "../lib/studio/worker/brand-profile";
import { createYoutubeDiscoveryHandler, productionYoutubeDiscoveryDeps } from "../lib/studio/worker/youtube-discovery";
import { holdClaims } from "./postgres/claim-hold";
import os from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { studioReadinessRequired, STUDIO_WORKER_HANDLERS } from "../lib/studio/readiness";
import { readStudioRelease, runtimeStudioReadiness } from "../lib/studio/readiness-runtime";
import { studioJobHandlers } from "../lib/studio/worker/handlers";
import { createGatewayClient, createPuppeteerEgressBrowser, createYoutubeEgressSearchHandler } from "../lib/studio/worker/youtube-egress-search";
import { createOnboardingHandlers } from "../lib/onboarding/research";
import { createStudioR2Store, readStudioR2Config } from "../lib/studio/media-r2";
import { createTranscribeUploadHandler, productionTranscribeDeps } from "../lib/studio/worker/transcribe-upload";
import { createDbStudioQueue } from "../lib/studio/worker/queue";
import { createIdeaReviewHandler, productionIdeaReviewDeps } from "../lib/studio/worker/idea-review";
import { createScriptBriefHandler, productionScriptBriefDeps } from "../lib/studio/worker/script-brief";
import { createKnowledgeExtractionHandler, productionKnowledgeExtractionDeps } from "../lib/studio/worker/knowledge-extract";
import { createKnowledgeWatchHandler } from "../lib/studio/knowledge-watches-collector";
import { createKnowledgeCuratorHandler } from "../lib/studio/worker/knowledge-curator";
import { createImportKnowledgeHandler } from "../lib/studio/worker/import-knowledge";
import { runStudioWorker } from "../lib/studio/worker/runner";
import { listenForHostedClaimWake } from "../lib/studio/worker/claim-wake";
import { createTrendsMonitorHandler, productionTrendsMonitorDeps, TRENDS_MONITOR_JOB_KIND } from "../lib/studio/trends/monitoring/worker";

// Hosted Studio worker: a pm2 process beside Next.js on Hetzner, so Studio jobs
// run whether or not anyone's Mac is on. Environment comes from the deploy's .env.
const PROVIDER_RETRY_MS = 10 * 60_000;
const log = (event: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), service: "studio-worker", ...event }));

async function main() {
  const controller = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { log({ event: "shutdown_requested", signal }); controller.abort(); });
  if (!studioReadinessRequired()) {
    // Stay up quietly so pm2 does not restart-loop before Studio is configured.
    log({ event: "studio_not_configured" });
    // A pending promise alone does not keep Node alive; the timer does.
    const keepAlive = setInterval(() => {}, 60_000);
    await new Promise<void>(resolve => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
    clearInterval(keepAlive);
    return;
  }
  const release = await readStudioRelease();
  let readiness = await runtimeStudioReadiness("dependencies");
  if (controller.signal.aborted) return;
  if (!readiness.ready || !release) {
    log({ event: "dependencies_not_ready", checks: readiness.checks, releaseAvailable: Boolean(release) });
    throw new Error("studio_dependencies_not_ready");
  }
  const instanceId = process.env.STUDIO_WORKER_INSTANCE?.trim() || randomUUID();
  const workerId = `${os.hostname().replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 60)}:${process.pid}:${randomBytes(3).toString("hex")}`;
  const { default: prisma } = await import("../lib/db");
  const { createStudioDb } = await import("../lib/studio/db");
  const db = createStudioDb(prisma);
  const queue = holdClaims(createDbStudioQueue(db), prisma);
  const handlers = { ...studioJobHandlers };
  handlers["studio.brand_profile"] = createBrandProfileHandler(db);
  handlers["studio.idea_review"] = createIdeaReviewHandler(productionIdeaReviewDeps(db));
  handlers["studio.script_brief"] = createScriptBriefHandler(productionScriptBriefDeps(db));
  handlers["studio.knowledge_synthesize"] = createKnowledgeSynthesisHandler(db);
  handlers["studio.knowledge_watch"] = createKnowledgeWatchHandler(db);
  handlers["studio.knowledge_curate"] = createKnowledgeCuratorHandler(db);
  handlers["studio.import_knowledge"] = createImportKnowledgeHandler(db);
  handlers["studio.knowledge_extract"] = createKnowledgeExtractionHandler(productionKnowledgeExtractionDeps(db));
  handlers["studio.youtube_discovery"] = createYoutubeDiscoveryHandler(productionYoutubeDiscoveryDeps(db));
  // Studio Trends monitoring: one bounded page per job, authorized and committed in SQL. Reads no provider unless a capability is verified.
  handlers[TRENDS_MONITOR_JOB_KIND] = createTrendsMonitorHandler(productionTrendsMonitorDeps(db, prisma));
  // Related-video search through the Location's connected device network (read-only; the Mac route is preferred and handled on the Mac).
  handlers["studio.youtube_search_egress"] = createYoutubeEgressSearchHandler({ gateway: createGatewayClient(), browser: createPuppeteerEgressBrowser() });
  // Business onboarding research (both apps) runs on the same durable queue.
  Object.assign(handlers, createOnboardingHandlers(db));
  const r2 = readStudioR2Config();
  // Startup preflight has already required the dedicated R2/media dependencies.
  if (r2) {
    const store = createStudioR2Store(r2);
    handlers["studio.transcribe_upload"] = createTranscribeUploadHandler(productionTranscribeDeps({
      db,
      presignWorkerRead: key => store.presignWorkerRead(key) }));
  }
  if (STUDIO_WORKER_HANDLERS.some(kind => !handlers[kind])) throw new Error("missing_worker_handler");
  log({ event: "worker_started", workerId, handlers: Object.keys(handlers) });
  const claimWake = listenForHostedClaimWake();
  try {
    await runStudioWorker({ queue, handlers, workerId, release, report: { instanceId, handlers: Object.keys(handlers) },
      concurrency: Number(process.env.STUDIO_WORKER_CONCURRENCY) || 2, signal: controller.signal, claimWakeSignal: claimWake.signal, log });
  } finally { claimWake.close(); }
  log({ event: "worker_stopped", workerId });
}

main().catch(error => { log({ event: "worker_crashed", error: error instanceof Error ? error.name : "unknown" }); process.exitCode = 1; });
