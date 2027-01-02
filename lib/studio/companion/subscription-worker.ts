import { computerRelay } from "./sto-computer";
import { createMacReplyHandler } from "./mac-reply";
import { createReplySetupHandler } from "./reply-setup";
import { randomUUID } from "node:crypto";
import { DEVICE_BLOCK_REASONS } from "../devices-policy";
import { nativeSubscriptionBlocked, nativeSubscriptionReady } from "../subscription-readiness";
import type { StudioJobHandler } from "../worker/handlers";
import { companionLeaseSeconds, runStudioWorker } from "../worker/runner";
import { companionResourceVersion, createCapacityTracker, createCompanionResourceAdmission } from "./capacity";
import type { CompanionConfig, DeviceCredentials } from "./config";
import { createCompanionDiagnostic } from "./diagnostic";
import { discoverPowerAndDisk } from "./discovery";
import { createDeviceStudioQueue, postCommandStatus, type HeartbeatState } from "./http-queue";
import { createLibrarySummaryHandler } from "./library-summary";
import { readCompanionResources } from "./metrics";
import { readNativeUsage } from "./native-usage";
import { createLocalTextAdapter, type LocalProvider } from "./providers";
import { TEXT_ROUTE_VERSION } from "./route";
import { DeviceSettings, localGate } from "./settings";
import { createSubscriptionTextRunHandler } from "./text-run";

// One state machine per paired device. No provider commands, local installs,
// repository access, media or browser automation on additional connections.
export function subscriptionQueue(credentials: DeviceCredentials, hardware: () => Awaited<ReturnType<typeof discoverPowerAndDisk>>,
  report: () => Record<string, unknown>, workerId: string, fetcher?: typeof fetch, updateSto?: ReturnType<typeof computerRelay>) {
  const settings = new DeviceSettings();
  let valid = false;
  const gate = () => localGate({ ...hardware(), state: settings.state, config: settings.config });
  const enabled = () => valid && settings.config.features.text && gate().processing;
  const queue = createDeviceStudioQueue(credentials, {
    replyDraftVersion: 1, replySetupVersion: 1,
    fetcher, textReady: enabled, summaryReady: enabled,
    automationReady: () => ({ sourceCommentsReady: false, sourceMetadataReady: false, backgroundAutomationReady: false, videoMediaReady: false }),
    capabilities: () => ({ ...report(), ...(updateSto && { stoRelay: 1 }), subscriptionProfile: true, replyDraftVersion: 1, replySetupVersion: 1, textRouteVersion: TEXT_ROUTE_VERSION,
      deviceAiRouteVersion: 1, nativeSubscriptionVersion: 1, knowledgeResourceVersion: companionResourceVersion,
      processingBlocked: gate().reasons.filter(reason => reason in DEVICE_BLOCK_REASONS) }),
    configAck: () => settings.pendingAck,
    onHeartbeat(state: HeartbeatState | null, ack) {
      updateSto?.(state && !state.paused ? state.sto : undefined);
      for (const command of state?.commands ?? []) {
        void postCommandStatus(credentials, workerId, { commandId: command.id, status: "failed",
          error: "Manage provider sign-ins on the primary Mac connection." }, { fetcher }).catch(() => {});
      }
      const changed = settings.update(state, ack);
      if (!state || !state.config.version) valid = false;
      else if (changed) valid = settings.pendingAck?.status === "applied";
    },
  });
  const heartbeat = queue.heartbeat;
  queue.heartbeat = async (...args) => {
    try { await heartbeat(...args); }
    catch (error) { updateSto?.(); throw error; }
  };
  return { queue, settings, enabled };
}

export async function runSubscriptionWorker({ config, credentials }: { config: CompanionConfig; credentials: DeviceCredentials },
  signal: AbortSignal, once: boolean, version: string) {
  const instanceId = randomUUID();
  const workerId = `mac:${config.deviceId}:${process.pid}`;
  const resources = createCompanionResourceAdmission(readCompanionResources);
  const adapters = { codex: createLocalTextAdapter("codex"), claude: createLocalTextAdapter("claude") };
  const readiness = async () => ({
    codex: await adapters.codex.readiness(signal, { listModels: true }),
    claude: await adapters.claude.readiness(signal, { listModels: true }),
  });
  const tracker = createCapacityTracker(() => readNativeUsage(undefined, signal));
  let [hardware, providers] = await Promise.all([discoverPowerAndDisk(), readiness(), resources.refresh(), tracker.refresh()]);
  const { queue, settings, enabled } = subscriptionQueue(credentials, () => hardware, () => {
    const nativeRetryAt = { codex: adapters.codex.quotaRetryAt?.(), claude: adapters.claude.quotaRetryAt?.() };
    const ready = (p: LocalProvider) => nativeSubscriptionReady(p, providers[p]) &&
      !nativeSubscriptionBlocked(tracker.snapshot(), p, nativeRetryAt[p]);
    return { instanceId, version, ...providers, knowledgeBackgroundWait: resources.waitReason(), nativeRetryAt, capacity: { codex: ready("codex"), claude: ready("claude") } };
  }, workerId, undefined, !once && process.platform === "darwin" ? computerRelay(signal) : undefined);
  const log = (event: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...event }));
  const common = { adapter: (p: LocalProvider) => adapters[p], usage: tracker.usage, enabled,
    deviceId: config.deviceId, config: () => settings.config };
  const shutdown = (handler: StudioJobHandler): StudioJobHandler => (job, context) =>
    handler(job, { ...context, signal: AbortSignal.any([signal, context.signal]) });
  const handlers = {
    "studio.diagnostic": shutdown(createCompanionDiagnostic(common.adapter)),
    "studio.library_summary": shutdown(createLibrarySummaryHandler(common)),
    "studio.reply_draft": shutdown(createMacReplyHandler({ ...common, queue, configVersion: () => settings.appliedVersion })),
    "studio.reply_setup": shutdown(createReplySetupHandler({ ...common, queue, configVersion: () => settings.appliedVersion })),
    "studio.text_run": shutdown(createSubscriptionTextRunHandler({ ...common, log, configVersion: () => settings.appliedVersion })),
  };
  let refreshAt = Date.now() + 60_000;
  // Refresh power and disk even when the queue never becomes idle.
  const power = setInterval(() => {
    void discoverPowerAndDisk().then(value => { hardware = value; }).catch(() => {
      hardware = { freeDiskGb: 0, totalDiskGb: 0, power: { source: "unknown" } };
    });
  }, 60_000);
  const sample = setInterval(() => { void resources.refresh(); }, 5000);
  try {
    await runStudioWorker({ queue, handlers, workerId, release: version, report: { instanceId, handlers: Object.keys(handlers) },
      concurrency: 1, once, leaseSecondsFor: companionLeaseSeconds, heartbeatMs: 30_000, pollMs: 2000, idlePollMaxMs: 3000,
      signal, log, resourceAdmission: { acquire: resources.acquire, preferMaintenance: () => Date.now() >= refreshAt,
        onIdle: () => {
          if (Date.now() < refreshAt) return;
          refreshAt = Date.now() + 60_000;
          resources.startBackground(async () => {
            [providers] = await Promise.all([readiness(), tracker.usage()]);
          }, () => log({ event: "subscription_refresh_failed" }));
        } },
    });
  } finally { clearInterval(power); clearInterval(sample); await resources.drain(); }
}
