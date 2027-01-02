#!/usr/bin/env tsx
import { computerRelay } from "../lib/studio/companion/sto-computer";
import { automationProtocol, recommendedAutomationPacing, youtubePacingPolicy } from "../lib/studio/automation-policy";
import { createAutomationGuard, fileAutomationStore } from "../lib/studio/companion/automation-guard";
import { createConversationRecovery } from "../lib/studio/companion/knowledge-conversation-recovery";
import { knowledgeMaintenanceVersion } from "../lib/studio/knowledge-maintenance-policy";
import { KnowledgeOllama } from "../lib/studio/companion/knowledge-ollama";
import { knowledgeAgentAnswerVersion } from "../lib/studio/knowledge-agent/answer";
import { knowledgeEmbedding } from "../lib/ai/knowledge-embedding";
import { LocalKnowledgeEncoder, runKnowledgeEmbeddingBatch } from "../lib/studio/companion/knowledge-embedding";
import { knowledgeLibrarySectionsVersion, knowledgeAgentBudgetVersion, knowledgeAgentPasteVersion, knowledgeAgentSetupOutlineVersion, knowledgeProjectAccessVersion, knowledgeProjectOverviewVersion, knowledgeProjectTopicVersion, knowledgeProjectContinuationVersion, knowledgeProjectOllamaVersion } from "../lib/studio/knowledge-agent/tools";
import { loadKnowledgeCliAdmission } from "../lib/studio/companion/knowledge-cli-admission";
import { createKnowledgeAgentHandler } from "../lib/studio/companion/knowledge-agent";
import { discoverProjectCandidates, type ProjectCandidate } from "../lib/studio/companion/project-discovery";
import { allowedRepositories, projectRootInventory } from "../lib/studio/companion/knowledge-read-code";
import { writeKnowledgeRepositories } from "../lib/studio/companion/repositories-file";
import { createKnowledgeCodeHandler } from "../lib/studio/companion/knowledge-code";
import { createKnowledgeConversationsHandler, knowledgeT3ConversationCapability } from "../lib/studio/companion/knowledge-conversations";
import { researchKnowledgeOnMac } from "../lib/studio/companion/knowledge-web-research";
import { createCodexFrameDrawer } from "../lib/studio/companion/codex-image";
import { createCharacterSheetHandler, storyboardProgressWriter } from "../lib/studio/companion/character-sheet";
import { createLocalSoundMaker } from "../lib/studio/companion/local-sound";
import { catalogModel } from "../lib/studio/local-models";
import { createSubscriptionTextRunHandler } from "../lib/studio/companion/text-run";
import { randomUUID } from "node:crypto";
import { configuredKnowledgeRepositories, createKnowledgeRepositoryHandler } from "../lib/studio/knowledge-watches-repository";
import os from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createKnowledgeErasureCache } from "../lib/studio/companion/knowledge-erasure-cache";
import { appOrigin, defaultConfigDir, loadConfig } from "../lib/studio/companion/config";
import { createDeviceStudioQueue, deviceFailureDetails, postCommandStatus, type ProviderCommand } from "../lib/studio/companion/http-queue";
import { createCompanionDiagnostic } from "../lib/studio/companion/diagnostic";
import { createLocalTextAdapter, type LocalProvider } from "../lib/studio/companion/providers";
import { TEXT_ROUTE_VERSION, type ReportLocalRoute } from "../lib/studio/companion/route";
import { discover, discoverPowerAndDisk, type Discovery } from "../lib/studio/companion/discovery";
import { loadCredentials } from "../lib/studio/companion/keychain";
import { loadSubscriptionProfile } from "../lib/studio/companion/profiles";
import { runSubscriptionWorker } from "../lib/studio/companion/subscription-worker";
import { pairDevice, type PairingDeps } from "../lib/studio/companion/pairing";
import { DeviceSettings, localGate } from "../lib/studio/companion/settings";
import { recordingCapabilities } from "../lib/studio/companion/recorded-voice";
import { executeProviderCommand } from "../lib/studio/companion/commands";
import { companionLeaseSeconds, runStudioWorker } from "../lib/studio/worker/runner";
import type { StudioQueue } from "../lib/studio/worker/queue";
import { createMacReplyHandler } from "../lib/studio/companion/mac-reply";
import { createReplySetupHandler } from "../lib/studio/companion/reply-setup";
import type { StudioJobHandler } from "../lib/studio/worker/handlers";

import { companionResourceVersion, createCapacityTracker, createCompanionResourceAdmission } from "../lib/studio/companion/capacity";
import { readNativeUsage } from "../lib/studio/companion/native-usage";
import { readClaudeAllowance } from "../lib/studio/companion/claude-allowance";
import { nativeSubscriptionBlocked, nativeSubscriptionReady, nativeSubscriptionSignedIn } from "../lib/studio/subscription-readiness";
import { createLibrarySummaryHandler } from "../lib/studio/companion/library-summary";
import { createKnowledgeDiscoveryHandler } from "../lib/studio/companion/knowledge-discovery";
import { createKnowledgeTriageHandler } from "../lib/studio/companion/knowledge-triage";
import { createOnboardingResearchHandler } from "../lib/studio/companion/onboarding-research";
import { DEVICE_BLOCK_REASONS } from "../lib/studio/devices-policy";
import { runNativeProcess } from "../lib/studio/companion/process";
import { discoverVideoTools, videoProcessEnvironment, type VideoTools } from "../lib/studio/companion/video-tools";
import { createFootageTranscriber } from "../lib/studio/companion/footage-transcript";
import { createSourceDetailsHandler, sourceDetailsWriter } from "../lib/studio/companion/source-details";
import { createVideoTranscribeHandler } from "../lib/studio/companion/video-transcribe";
import { createVideoDeviceApi } from "../lib/studio/companion/video-api";
import { fileURLToPath } from "node:url";
import { createExportApi, createVideoAssembleHandler } from "../lib/studio/companion/video-assemble";
import { createOpenEditorHandler, createVideoEditHandler } from "../lib/studio/companion/video-loop";
import { createProjectStore, projectsRoot } from "../lib/studio/companion/video-projects";
import { discoverAssemblyTools, type AssemblyTools } from "../lib/studio/companion/video-assemble-tools";
import { assembleVideo } from "../lib/studio/video-assembly/assemble";
import { localCloneReady, localTtsReady, synthesizeLocal, synthesizeLocalClone } from "../lib/studio/video-assembly/tts";
import { ensureVoiceReference } from "../lib/studio/companion/voice-profiles";
import { createVoicePreviewHandler } from "../lib/studio/companion/voice-preview";
import { detectModel, hubDirectory, ModelManager, modelVenv } from "../lib/studio/companion/model-manager";
import { createPlaywrightYoutubeBrowser, createYoutubeSearchHandler, findChrome, openYoutubeLogin, youtubeBrowserProfile } from "../lib/studio/companion/youtube-search";
import { CompanionMetrics, featureForStudioJob, readCompanionResources } from "../lib/studio/companion/metrics";
import { trendsBrowserCapability } from "../lib/studio/trends/devices/companion";
import { readProfileIdentitySync, trendsBrowserProfile } from "../lib/studio/companion/trends-browser-profile";
import { runTrendsBrowser, runTrendsSend } from "../lib/studio/companion/trends-browser-command";
import { createTrendsDeviceApi } from "../lib/studio/companion/trends-browser-api";
import { runTrendsRelay } from "../lib/studio/companion/trends-relay-command";
import { TRENDS_RELAY_PROTOCOL_VERSION } from "../lib/studio/trends/devices/relay-policy";

const version = "studio-companion-122";
const rediscoverMs = 10 * 60_000;
const usage = "Usage: npm run start:studio-companion -- pair --origin <https origin> [--name 'My Mac'] [--additional | --replace] | start [--once] [--profile <device-id>] | readiness | youtube-login | youtube-resume --verified | trends-browser | trends-send [--url <https link>] | trends-relay --lease <lease id>\nRun in the background: bash scripts/studio-companion-launchagent.sh install";
const messages: Record<string, string> = {
  youtube_browser_missing: "Google Chrome was not found on this Mac. Install it, then run youtube-login again.",
  trends_browser_missing: "Google Chrome was not found on this Mac. Install it, then run trends-browser again.",
  unsafe_trends_profile: "The Trends browser profile folder is not safe to use. Remove STUDIO_TRENDS_PROFILE or fix the folder permissions.",
  setup_replaced: "`setup` with a pasted device token was replaced by browser pairing. Run: npm run start:studio-companion -- pair --origin <https origin> --name 'My Mac'",
  automation_busy: "YouTube work is still finishing on this Mac. Try the resume command again in a few seconds.",
  automation_storage: "The Companion could not read or save its automation history. Check the Mac’s Companion logs.",
  invalid_arguments: usage, invalid_app_origin: "Use the app's https origin, for example --origin https://substo.com",
  pairing_denied: "Pairing was denied in the browser.", pairing_expired: "The pairing code expired. Run pair again.",
  pairing_consumed: "This pairing was already used. Run pair again.", invalid_pairing_url: "The app returned an unexpected approval link. Pairing stopped.",
  device_pair_start_failed: "Could not start pairing. Check the origin and your connection.",
  keychain_write_failed: "Could not save the device key to macOS Keychain.",
  already_paired: "This Mac already has a primary pairing. Use --additional for another Location or --replace to replace the primary pairing.",
  not_paired: "This Mac is not paired yet. Run: npm run start:studio-companion -- pair --origin <https origin> --name 'My Mac'",
};

function parseArgs(args: string[]) {
  const flags = new Map<string, string>(); let once = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--once" && !once) { once = true; continue; }
    if (["--additional", "--replace"].includes(args[i]) && !flags.has(args[i])) { flags.set(args[i], "yes"); continue; }
    if (!["--origin", "--name", "--profile"].includes(args[i]) || flags.has(args[i]) || !args[i + 1] || args[i + 1].startsWith("--")) throw new Error("invalid_arguments");
    flags.set(args[i], args[++i]);
  }
  return { flags, once };
}
export async function main(argv = process.argv.slice(2), deps: { pairing?: PairingDeps } = {}) {
  const [command, ...rest] = argv;
  if (command === "setup") throw new Error("setup_replaced");
  if (command === "trends-relay") {
    // Lets Studio's Trends listener use this Mac's network for ONE active relay lease of this Mac. Stops when the lease ends. See trends-relay-command.ts.
    if (rest.length !== 2 || rest[0] !== "--lease" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(rest[1])) throw new Error("invalid_arguments");
    const { credentials } = await loadCredentials().catch(error => {
      throw error instanceof Error && error.message === "keychain_write_failed" ? error : new Error("not_paired");
    });
    const stop = new AbortController();
    const onSignal = () => stop.abort();
    process.on("SIGINT", onSignal); process.on("SIGTERM", onSignal);
    try {
      const result = await runTrendsRelay({ api: createTrendsDeviceApi(credentials), appOrigin: credentials.origin, leaseId: rest[1].toLowerCase(), signal: stop.signal });
      if (!result.ok && result.reason !== "cancelled") process.exitCode = 1;
    } finally { process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal); }
    return;
  }
  if (command === "trends-browser" || command === "trends-send") {
    // A separate Chrome profile for Trends, signed in by hand. Send to Trends sends one chosen URL and nothing else.
    const url = rest[0] === "--url" && rest.length === 2 ? rest[1] : undefined;
    if (command === "trends-browser" ? rest.length > 0 : rest.length > 0 && url === undefined) throw new Error("invalid_arguments");
    const { credentials } = await loadCredentials().catch(error => {
      throw error instanceof Error && error.message === "keychain_write_failed" ? error : new Error("not_paired");
    });
    const api = createTrendsDeviceApi(credentials);
    if (command === "trends-send") { const result = await runTrendsSend({ api, url }); if (!result.ok) process.exitCode = 1; return; }
    const stop = new AbortController();
    const onSignal = () => stop.abort();
    process.on("SIGINT", onSignal); process.on("SIGTERM", onSignal);
    try { await runTrendsBrowser({ api, signal: stop.signal }); }
    finally { process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal); }
    return;
  }
  if (command === "youtube-resume") {
    if (rest.length !== 1 || rest[0] !== "--verified") throw new Error("invalid_arguments");
    const guard = createAutomationGuard({ platform: "YouTube", policy: () => recommendedAutomationPacing,
      deviceId: (await loadConfig().catch(() => null))?.deviceId,
      store: fileAutomationStore(defaultConfigDir(), "youtube") });
    const resumed = await guard.resumeVerification().catch(error => {
      throw new Error(error.code ?? "automation_storage");
    });
    console.log(resumed ? "YouTube verification hold cleared. Current rate limits and pacing still apply." : "There is no YouTube verification hold on this Mac.");
    return;
  }
  const { flags, once } = parseArgs(rest);
  if (command === "youtube-login") { if (flags.size || once) throw Error("invalid_arguments"); await openYoutubeLogin(); return; }
  if (command === "pair") {
    if (once || !flags.has("--origin") || flags.has("--profile")) throw new Error("invalid_arguments");
    await pairDevice({ replace: flags.has("--replace"), additional: flags.has("--additional"), origin: appOrigin(flags.get("--origin")!), name: flags.get("--name") ?? os.hostname().replace(/\.local$/, ""), platform: os.platform() }, deps.pairing);
    return;
  }
  const profile = flags.get("--profile");
  if (command === "start") flags.delete("--profile");
  if (flags.size || !["start", "readiness"].includes(command) || command === "readiness" && once) throw new Error("invalid_arguments");
  const controller = new AbortController();
  const shutdown = () => controller.abort();
  process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
  try {
    if (profile) {
      const connection = await loadSubscriptionProfile(profile).catch(() => { throw Error("not_paired"); });
      return await runSubscriptionWorker(connection, controller.signal, once, version);
    }
    const pairing = command === "start" ? await loadCredentials().catch(error => {
      throw error instanceof Error && error.message === "keychain_write_failed" ? error : new Error("not_paired");
    }) : undefined;
    let pulse: () => void = () => {};
    const admission = await loadKnowledgeCliAdmission({ deviceId: pairing?.config.deviceId, onModelResult: () => pulse() });
    const adapters = { codex: createLocalTextAdapter("codex", undefined, (v, m, signal) => admission.admitModel("codex", v, m, signal)),
      claude: createLocalTextAdapter("claude", undefined, (v, m, signal) => admission.admitModel("claude", v, m, signal)) };
    // Capability reports carry the advisory model lists (Codex app-server `model/list`, Claude SDK initialization); job checks skip them.
    const readiness = async () => ({ codex: await adapters.codex.readiness(controller.signal, { listModels: true }), claude: await adapters.claude.readiness(controller.signal, { listModels: true }) });
    let [discovery, videoTools]: [Discovery, VideoTools] = await Promise.all([discover(), discoverVideoTools()]);
    if (!pairing) { console.log(JSON.stringify({ ...await readiness(), ...discovery, video: videoTools.report })); return; }
    const { config, credentials, migrated } = pairing;
    const log = (event: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...event }));
    const metrics = new CompanionMetrics({ file: join(os.homedir(), "Library", "Logs", "Estio", "studio-metrics.jsonl"), onChange: () => pulse() });
    await metrics.load();
    const resources = createCompanionResourceAdmission(readCompanionResources, { onChange: reason => {
      log({ event: "local_resource_wait", reason: reason ?? "ready" });
      pulse();
    } });
    await resources.refresh();
    const unready = { installed: false, ready: false, authenticated: false, models: [] };
    let providers: Awaited<ReturnType<typeof readiness>> = { codex: unready, claude: unready };
    // Startup discovery has no concurrent job. Skip the native model-list probe during pressure.
    const startup = resources.acquire();
    try { if (startup.mode === "normal") providers = await readiness(); }
    finally { startup.release(); }
    const reportRoute: ReportLocalRoute = (jobId, { provider, model, firstLocalStep, switchReason }) => log({
      event: "local_text_route", jobId, provider, model: model ?? "native-default", firstLocalStep, switchReason,
    });
    if (migrated) log({ event: "device_token_moved_to_keychain" });
    const instanceId = randomUUID();
    const workerId = `mac:${config.deviceId}:${process.pid}`;
    const settings = new DeviceSettings();
    const youtubePacing = createAutomationGuard({ platform: "YouTube",
      policy: () => youtubePacingPolicy(settings.automation.value),
      deviceId: config.deviceId, configVersion: () => settings.automation.version,
      store: fileAutomationStore(defaultConfigDir(), "youtube"), onChange: () => pulse() });
    await youtubePacing.refresh();
    const ollama = new KnowledgeOllama(undefined, resources.current);
    let knowledgeOllamaModels = await ollama.discover(controller.signal);
    const localKnowledgeReady = () => knowledgeOllamaModels.length > 0;

    const tracker = createCapacityTracker(() => readNativeUsage(undefined, controller.signal));
    let claudeUsage: Awaited<ReturnType<typeof readClaudeAllowance>>;
    let nextClaudeUsage = 0;
    const usageNow = async () => tracker.snapshot();
    let chromePath: string | null = await findChrome();
    let youtubeSignedIn: boolean | undefined;
    const gate = () => localGate({ state: settings.state, config: settings.config, power: discovery.hardware.power, freeDiskGb: discovery.hardware.freeDiskGb });
    const nativeRetryAt = () => ({ codex: adapters.codex.quotaRetryAt?.(), claude: adapters.claude.quotaRetryAt?.() });
    // The existing SQL flag means this CLI is eligible to attempt work. A percentage remains optional telemetry.
    const capacity = () => {
      const retry = nativeRetryAt();
      return {
        codex: nativeSubscriptionReady("codex", providers.codex) && !nativeSubscriptionBlocked(tracker.snapshot(), "codex", retry.codex),
        claude: nativeSubscriptionReady("claude", providers.claude) && !nativeSubscriptionBlocked(tracker.snapshot(), "claude", retry.claude),
      };
    };
    // On-device models the owner chose in Settings -> Local models: detect, install, remove, report. One download at a time.
    const models = new ModelManager({ onChange: () => pulse() });
    const encoder = new LocalKnowledgeEncoder(undefined, undefined, undefined, os.totalmem() <= 8 * 1024 ** 3 ? 2 : 8);
    let encoderReady = false;
    const embeddingEnabled = () => gate().processing && encoderReady && (settings.config.models ?? []).includes(knowledgeEmbedding.id);
    const reconcileModels = async () => {
      if (controller.signal.aborted || settings.appliedVersion === 0) return;
      const hw = discovery.hardware;
      await models.reconcile(settings.config.models ?? [], { memoryGb: hw.memoryGb, freeDiskGb: hw.freeDiskGb }, settings.config.resources.allowOnBattery || hw.power.source === "ac")
        .catch(() => log({ event: "model_reconcile_failed" }));
      const ready = models.isInstalled(knowledgeEmbedding.id) && await encoder.ready();
      if (encoderReady !== ready) { encoderReady = ready; pulse(); }
    };
    await models.refresh().catch(() => {});
    const knowledgeRepositoryReady = () => gate().processing && configuredKnowledgeRepositories().length > 0;
    // T3 Code can be installed or updated while the companion runs, so the schema probe is repeated rather than fixed at startup.
    let knowledgeT3Conversations: Awaited<ReturnType<typeof knowledgeT3ConversationCapability>> = "unavailable";
    let projectCandidates: ProjectCandidate[] = await discoverProjectCandidates({ allowedCheckouts: configuredKnowledgeRepositories() }).catch(() => []);
    let knowledgeProjectRoots = await projectRootInventory(await allowedRepositories());
    const updateSto = computerRelay(controller.signal);
    const capabilities = () => ({ ...(process.platform === "darwin" && !once ? { stoRelay: 1 } : {}), automation: { protocol: automationProtocol,
      configVersion: settings.automationConfirmed ? settings.automation.version : null,
      youtube: { comments: youtubePacing.hold("comments"), background: youtubePacing.hold("background"), media: youtubePacing.hold("media"),
        running: youtubePacing.running(), recent: youtubePacing.recent(), completion: youtubePacing.completion() } }, trendsBrowser: trendsBrowserCapability(readProfileIdentitySync(trendsBrowserProfile())), trendsRelay: { protocolVersion: TRENDS_RELAY_PROTOCOL_VERSION }, ...(embeddingEnabled() ? { knowledgeEmbeddingProfile: knowledgeEmbedding.adapter } : {}), instanceId, modelStates: models.states(), platform: os.platform(), arch: os.arch(), version, metrics: metrics.summary(), knowledgeAgentVersion: 1, knowledgeProjectAccessVersion, knowledgeProjectOverviewVersion, knowledgeProjectTopicVersion, knowledgeProjectContinuationVersion, knowledgeProjectOllamaVersion, knowledgeMaintenanceVersion, knowledgeProjectRoots, knowledgeAgentBudgetVersion, knowledgeAgentConversationVersion: 1, knowledgeLibrarySectionsVersion, knowledgeAgentAnswerVersion, knowledgeAgentPasteVersion, knowledgeAgentSetupOutlineVersion,
      knowledgeAgentProviders: (["codex", "claude"] as const).filter(p => providers[p].ready && admission.admitted(p, providers[p].version)),
      knowledgeCliChecks: admission.report(providers), knowledgeOllamaModels, knowledgeResourceVersion: companionResourceVersion, knowledgeBackgroundWait: resources.waitReason(),
      replyDraftVersion: 1, replySetupVersion: 1, videoSynthesisVersion: 1, knowledgeOutlineVersion: 2, knowledgeEvidenceVersion: 2, knowledgeRepositoryVersion: 1, knowledgeCodeVersion: 1, knowledgeOwnerVersion: 1, knowledgeConversationLearningVersion: 1, knowledgeConversationsVersion: 1, knowledgeConversationBackfillVersion: 1, knowledgeT3Version: 1, knowledgeRepositoryManageVersion: 1, knowledgeProjectCandidates: projectCandidates, knowledgeT3Conversations, knowledgeConversationCheckouts: configuredKnowledgeRepositories().map(path => path.replace(/\/+$/, "") || "/"), knowledgeRepositoryReady: knowledgeRepositoryReady(), knowledgeCurationVersion: 1, knowledgeCuratorVersion: 1, knowledgeReadingLevelsVersion: 3, knowledgeSynthesisVersion: 2, knowledgeWebResearchVersion: 1, subjectCreationVersion: 1, knowledgeDiscoveryVersion: 1, knowledgeTriageVersion: 1, stagedCreationVersion: 1, studioAgentVersion: 4, videoTemplateVersion: 1, sourceAssistVersion: 1, slidesVersion: 1, textRouteVersion: TEXT_ROUTE_VERSION, deviceAiRouteVersion: 1, handlers: ["studio.diagnostic", "studio.library_summary", "studio.onboarding_research", "studio.text_run", "studio.video_transcribe", "studio.youtube_search", "studio.video_assemble", "studio.character_sheet", "studio.source_details", "studio.knowledge_repository", "studio.knowledge_discover", "studio.knowledge_agent"], sourceDetailsReady: sourceDetailsTools(), sourceCommentsVersion: 1, videoAssembly: { ready: assemblyReady(), editorReady: editorReady(), missing: assembly.missing, sourceClips: 1, ...recordingCapabilities() }, voicePreview: { ready: previewReady() }, characterSheet: { ready: sheetReady() }, transcribeUpload: { ready: Boolean(videoTools.paths.python && videoTools.paths.ffmpeg && videoTools.report.tools.model === "downloaded") }, youtubeSearch: { ready: youtubeReady(), signedIn: youtubeSignedIn, rank: researchReady() }, ...providers, ...discovery, video: videoTools.report,
      nativeSubscriptionVersion: 1, nativeRetryAt: nativeRetryAt(), capacity: capacity(), usage: tracker.snapshot(), claudeUsage, processingBlocked: gate().reasons.filter(reason => reason in DEVICE_BLOCK_REASONS) });
    const checkKnowledgeClis = async () => {
      if (once || !settings.config.features.text || !gate().processing) return;
      await admission.check(providers, provider => !resources.waitReason() && capacity()[provider], controller.signal, (provider, cliVersion, result) => {
        log({ event: "knowledge_cli_check", provider, version: cliVersion, result });
        pulse();
      });
    };
    const researchReady = () => gate().processing && Object.values(capacity()).some(Boolean);
    /** Character sheets are drawn with the Codex CLI on this Mac's ChatGPT login: installed, signed in, and the gate allows processing. */
    const sheetReady = () => gate().processing && providers.codex.ready && providers.codex.authenticated;

    const sourceDetailsTools = () => Boolean(chromePath && videoTools.paths.ytDlp);
    const youtubeReady = () => (chromePath !== null || researchReady()) && gate().processing;
    let assembly: AssemblyTools = { ready: false, missing: ["substo", "ffprobe", "Claude sign-in"] };
    const refreshAssembly = async () => { assembly = await discoverAssemblyTools(providers.claude.ready && providers.claude.authenticated, undefined, controller.signal); };
    await refreshAssembly();
    let localVoiceInstalled = false;
    const refreshLocalVoice = async () => { localVoiceInstalled = (await localTtsReady().catch(() => false)) || (await localCloneReady().catch(() => false)); };
    await refreshLocalVoice();
    const previewReady = () => localVoiceInstalled && gate().processing;
    const assemblyReady = () => assembly.ready && gate().processing;
    const editorReady = () => !assembly.missing.includes("substo") && gate().processing;
    const videoReady = () => settings.config.features.transcription && gate().processing && videoTools.report.ready;

    // Provider login/logout commands arrive with heartbeats; one at a time per provider.
    const handled = new Set<string>(); const active = new Map<LocalProvider, Promise<void>>();
    const runCommand = (cmd: ProviderCommand) => {
      if (handled.has(cmd.id) || active.has(cmd.provider) || controller.signal.aborted) return;
      handled.add(cmd.id);
      if (cmd.provider === "claude") {
        claudeUsage = undefined;
        nextClaudeUsage = 0;
      }
      log({ event: "provider_command_started", kind: cmd.kind, provider: cmd.provider });
      const task = executeProviderCommand(cmd, { signal: controller.signal, readiness: provider => adapters[provider].readiness(),
        post: status => postCommandStatus(credentials, workerId, status) })
        .then(async status => { log({ event: "provider_command_finished", kind: cmd.kind, provider: cmd.provider, status });
          providers = { ...providers, [cmd.provider]: await adapters[cmd.provider].readiness(controller.signal, { listModels: true }) };
          nextDiscovery = 0;
          pulse(); })
        .catch(() => log({ event: "provider_command_failed", provider: cmd.provider }))
        .finally(() => active.delete(cmd.provider));
      active.set(cmd.provider, task);
    };
    let visionPreparing = false;
    const prepareVision = async () => {
      if (visionPreparing || once || process.platform !== "darwin" || !videoTools.paths.python || !videoReady()) return;
      visionPreparing = true;
      // Device settings arrive in the first heartbeat. Prepare only while local processing is allowed.
      await runNativeProcess({ command: videoTools.paths.python,
        args: ["-I", fileURLToPath(new URL("./studio-video/extract-frames.py", import.meta.url)), "--prepare-vision"],
        cwd: os.tmpdir(), env: { ...process.env, ...videoProcessEnvironment(videoTools) },
        signal: controller.signal, timeoutMs: 55_000 }).then(() => log({ event: "video_vision_ready" }), () => undefined);
    };
    const erasureCache = createKnowledgeErasureCache(defaultConfigDir(), config.origin, config.deviceId);
    const inner = createDeviceStudioQueue(credentials, {
      replyDraftVersion: 1, replySetupVersion: 1,
      knowledgeCompletionDirectory: join(defaultConfigDir(), `knowledge-completions-${config.deviceId}`),
      capabilities, textReady: () => settings.config.features.text && gate().processing, summaryReady: () => settings.config.features.text && gate().processing, researchReady: () => gate().processing, videoReady: () => settings.automationConfirmed && videoReady(), youtubeReady, assembleReady: assemblyReady, editorReady, enhanceReady: () => gate().processing && recordingCapabilities().enhance === 1, previewReady, sheetReady, knowledgeRepositoryReady, knowledgeAgentReady: () => settings.config.features.text && gate().processing &&
      (localKnowledgeReady() || (["codex", "claude"] as const).some(p => capacity()[p] && admission.admitted(p, providers[p].version))), knowledgeDiscoveryReady: researchReady, knowledgeTriageReady: researchReady, sourceDetailsReady: () => sourceDetailsTools() && gate().processing && settings.automationConfirmed,
      automationReady: () => ({
        sourceCommentsReady: settings.automationConfirmed && !youtubePacing.hold("comments"),
        sourceMetadataReady: settings.automationConfirmed && !youtubePacing.hold("media"),
        backgroundAutomationReady: settings.automationConfirmed && !youtubePacing.hold("background"),
        videoMediaReady: settings.automationConfirmed && !youtubePacing.hold("media"),
      }),
      configAck: () => settings.pendingAck,
      erasureCacheAck: erasureCache.acknowledgements,
      onHeartbeat: (state, sentAck, sentErasure) => {
        updateSto(!once && !state?.paused ? state?.sto : undefined);
        if (state?.erasureCache) void erasureCache.reconcile(state.erasureCache, sentErasure).catch(() => {
          log({ event: "knowledge_erasure_cache_check_failed" });
        });
        const previousAutomation = settings.automation;
        if (settings.update(state ? { ...state, sto: undefined } : null, sentAck)) {
          log({ event: "config_applied", version: settings.appliedVersion, status: settings.pendingAck?.status });
          // The owner's allowlist choices arrive in the saved setup. The Mac owns the file and writes it atomically with mode 600.
          const allowed = settings.config.knowledgeRepositories;
          if (allowed) void writeKnowledgeRepositories(allowed).then(async roots => { knowledgeProjectRoots = await projectRootInventory(roots); log({ event: "knowledge_repositories_written", count: roots.length }); pulse(); }).catch(() => log({ event: "knowledge_repositories_failed" }));
          nextModelRefresh = 0; pulse();
        }
        if (settings.automation !== previousAutomation) pulse();
        if (state && !once) for (const cmd of state.commands) runCommand(cmd);
      } });
    const sendHeartbeat: StudioQueue["heartbeat"] = async (...args) => {
      knowledgeProjectRoots = await projectRootInventory(await allowedRepositories());
      await youtubePacing.refresh();
      try { await inner.heartbeat(...args); }
      catch (error) {
        updateSto();
        log({ event: "device_heartbeat_failure", ...deviceFailureDetails(error) });
        throw error;
      }
    };
    let last: Parameters<StudioQueue["heartbeat"]> | undefined; let pulsing = false;
    pulse = () => { if (!last || pulsing) return; pulsing = true; void sendHeartbeat(...last).catch(() => {}).finally(() => { pulsing = false; }); };
    const queue: StudioQueue = { ...inner, heartbeat: (...args) => { last = args; return sendHeartbeat(...args); },
      claim: async (...args) => {
        await youtubePacing.refresh();
        return inner.claim(...args);
      },
    };
    let nextDiscovery = providers.codex === unready ? 0 : Date.now() + rediscoverMs;
    let nextModelRefresh = 0;
    let nextCliCheck = 0;
    let nextEmbeddingPoll = 0;
    const readinessDue = () => !once && (Date.now() >= nextDiscovery || gate().processing && Date.now() >= nextCliCheck);
    const runMaintenance = () => {
      const now = Date.now();
      if (now >= nextDiscovery) {
        nextDiscovery = now + rediscoverMs;
        return async () => {
          providers = await readiness();
          discovery = await discover();
          videoTools = await discoverVideoTools();
          chromePath = await findChrome();
          projectCandidates = await discoverProjectCandidates({ allowedCheckouts: configuredKnowledgeRepositories() }).catch(() => projectCandidates);
          pulse();
        };
      }
      if (gate().processing && now >= nextCliCheck) {
        nextCliCheck = now + 60_000;
        return async () => {
          await tracker.usage();
          if (Date.now() >= nextClaudeUsage && !active.has("claude") && nativeSubscriptionSignedIn("claude", providers.claude)) {
            const provider = providers.claude;
            nextClaudeUsage = Date.now() + 5 * 60_000;
            const reading = await readClaudeAllowance(undefined, controller.signal).catch(() => undefined);
            if (provider === providers.claude && !active.has("claude")) claudeUsage = reading;
          }
          knowledgeT3Conversations = await knowledgeT3ConversationCapability();
          await checkKnowledgeClis();
          pulse();
        };
      }
      if (now >= nextModelRefresh) {
        nextModelRefresh = now + 60_000;
        return async () => {
          await refreshAssembly();
          await refreshLocalVoice();
          await reconcileModels();
          await models.idle();
          knowledgeOllamaModels = await ollama.discover(controller.signal);
          pulse();
        };
      }
      if (!visionPreparing && process.platform === "darwin" && videoTools.paths.python && videoReady()) return prepareVision;
      if (embeddingEnabled() && now >= nextEmbeddingPoll) {
        nextEmbeddingPoll = now + 10_000;
        return () => runKnowledgeEmbeddingBatch(credentials, encoder, embeddingEnabled, controller.signal);
      }
    };
    const diagnostic = createCompanionDiagnostic(provider => adapters[provider]);
    const summary = createLibrarySummaryHandler({ adapter: p => adapters[p], enabled: () => settings.config.features.text && gate().processing, usage: usageNow, config: () => settings.config, deviceId: config.deviceId, reportRoute });
    // Research needs processing On (its grant), not the text-feature setup; web search is enabled only inside this handler.
    const research = createOnboardingResearchHandler({ adapter: p => adapters[p], enabled: () => gate().processing, usage: usageNow, deviceId: config.deviceId, reportRoute });
    const withShutdown = (handler: StudioJobHandler): StudioJobHandler => (job, context) => handler(job, { ...context, signal: AbortSignal.any([context.signal, controller.signal]) });
    const macReply = createMacReplyHandler({ queue, deviceId: config.deviceId, adapter: p => adapters[p], usage: usageNow,
      enabled: () => settings.config.features.text && gate().processing, configVersion: () => settings.appliedVersion });
    const replySetup = createReplySetupHandler({ queue, deviceId: config.deviceId, adapter: p => adapters[p], usage: usageNow,
      enabled: () => settings.config.features.text && gate().processing, configVersion: () => settings.appliedVersion });
    const textRun = createSubscriptionTextRunHandler({ log, adapter: p => adapters[p], usage: usageNow, enabled: () => gate().processing, config: () => settings.config, configVersion: () => settings.appliedVersion });
    const sourceDetails = createSourceDetailsHandler({ pacing: youtubePacing, enabled: () => settings.automationConfirmed && gate().processing,
      tools: discoverVideoTools, chrome: findChrome, save: sourceDetailsWriter(credentials), log });
    /** The tools were discovered when the Mac last refreshed (and a job is only claimed when they are ready), so a job starts at once; only a missing tool is looked for again. */
    const freshVideoTools = async () => {
      const known = videoTools;
      if (known.report.ready && known.paths.ytDlp && known.paths.python && known.paths.ffmpeg) return known;
      videoTools = await discoverVideoTools(); return videoTools;
    };
    const video = createVideoTranscribeHandler({ youtubePacing, ownedCacheDirectory: erasureCache.directory, log, tools: freshVideoTools, api: createVideoDeviceApi(credentials), enabled: () => settings.automationConfirmed && gate().processing, config: () => settings.config,
      adapter: p => adapters[p], usage: usageNow, deviceId: config.deviceId, reportRoute, chip: () => discovery.hardware.chip, scriptsDir: fileURLToPath(new URL("./studio-video", import.meta.url)) });
    const youtubeSearchInner = createYoutubeSearchHandler({ deviceId: config.deviceId, enabled: () => gate().processing, models: { adapter: p => adapters[p], usage: usageNow, config: () => settings.config }, browser: async () => {
      chromePath = await findChrome();
      return chromePath ? createPlaywrightYoutubeBrowser({ executablePath: chromePath, profileDir: youtubeBrowserProfile() }) : null;
    } });
    const youtubeSearch: StudioJobHandler = async (job, context) => {
      const result = await youtubeSearchInner(job, context) as { signedIn?: boolean };
      youtubeSignedIn = result.signedIn; return result;
    };
    const projects = createProjectStore();
    const referenceTranscriber = createFootageTranscriber({ tools: async () => { videoTools = await discoverVideoTools(); return videoTools; }, scriptsDir: fileURLToPath(new URL("./studio-video", import.meta.url)) });
    const transcribeReference = async (wavPath: string, signal?: AbortSignal) => { const lines = await referenceTranscriber(wavPath, signal); return lines && lines.length ? lines.map(l => l.text).join(" ") : null; };
    const videoAssemble = createVideoAssembleHandler({ research: (input, signal) => researchKnowledgeOnMac(adapters.claude, input, signal), drawFrame: createCodexFrameDrawer(), makeSound: createLocalSoundMaker({ modelPython: join(modelVenv(), "bin", "python"), model: async role => { const m = catalogModel(role === "music" ? "stable-audio-3-small-music" : "stable-audio-3-small-sfx"); return m && await detectModel(m, hubDirectory()) ? m.repo : null; }, tools: async () => { videoTools = await discoverVideoTools(); return videoTools; }, scriptsDir: fileURLToPath(new URL("./studio-video", import.meta.url)) }), transcribeFootage: createFootageTranscriber({ tools: async () => { videoTools = await discoverVideoTools(); return videoTools; }, scriptsDir: fileURLToPath(new URL("./studio-video", import.meta.url)) }), enabled: () => gate().processing, tools: async signal => { await refreshAssembly(); return assembly; }, localSpeechReady: () => localTtsReady(), localCloneReady: () => localCloneReady(), reference: (ref, signal) => ensureVoiceReference(ref, { signal, transcribe: transcribeReference }), api: createExportApi(credentials),
      workRoot: join(os.homedir(), "Library", "Application Support", "Estio", "StudioCompanion", "video-assembly"), projectsRoot: projectsRoot(), projects, editorDocs: fileURLToPath(new URL("../video-editor/docs", import.meta.url)), assemble: assembleVideo });
    const loopDeps = { enabled: () => gate().processing, tools: async () => { await refreshAssembly(); return assembly; }, projects, editorDocs: fileURLToPath(new URL("../video-editor/docs", import.meta.url)) };
    const videoEdit = createVideoEditHandler({ ...loopDeps, api: createExportApi(credentials) });
    const openEditor = createOpenEditorHandler(loopDeps);
    const voicePreview = createVoicePreviewHandler({ enabled: () => gate().processing, ready: async speaker => speaker.startsWith("clone-") ? localCloneReady() : localTtsReady(), reference: (ref, signal) => ensureVoiceReference(ref, { signal, transcribe: transcribeReference }),
      synth: (speaker, text, signal, reference) => reference ? synthesizeLocalClone({ text, refAudio: reference.audio, refText: reference.text, signal }) : synthesizeLocal({ text, voice: speaker, signal }) });
    const characterSheet = createCharacterSheetHandler({ progress: storyboardProgressWriter(credentials), enabled: () => gate().processing, ready: sheetReady, draw: createCodexFrameDrawer(), transcribe: createFootageTranscriber({ tools: async () => { videoTools = await discoverVideoTools(); return videoTools; }, scriptsDir: fileURLToPath(new URL("./studio-video", import.meta.url)) }) });
    const livingCode = createKnowledgeCodeHandler({ enabled: knowledgeRepositoryReady });
    const repositoryDocs = createKnowledgeRepositoryHandler({ enabled: knowledgeRepositoryReady });
    const conversationRecovery = createConversationRecovery(join(defaultConfigDir(), "conversation-comparisons"), config.deviceId);
    const codingConversations = createKnowledgeConversationsHandler({ enabled: knowledgeRepositoryReady, recovery: conversationRecovery });
    const knowledgeRepository: StudioJobHandler = (job, context) =>
      (job.payload.sourceType === "code_changes" ? livingCode : job.payload.sourceType === "agent_conversations" ? codingConversations : repositoryDocs)(job, context);
    const knowledgeTriage = createKnowledgeTriageHandler({ adapter: p => adapters[p], usage: usageNow, deviceId: config.deviceId, enabled: () => gate().processing });
    const knowledgeDiscovery = createKnowledgeDiscoveryHandler({ adapter: p => adapters[p], usage: usageNow, deviceId: config.deviceId, enabled: () => gate().processing });
    const rawHandlers: Record<string, StudioJobHandler> = { "studio.knowledge_discover": withShutdown(knowledgeDiscovery), "studio.knowledge_triage": withShutdown(knowledgeTriage), "studio.knowledge_repository": withShutdown(knowledgeRepository), "studio.source_details": withShutdown(sourceDetails), "studio.character_sheet": withShutdown(characterSheet), "studio.voice_preview": withShutdown(voicePreview), "studio.video_assemble": withShutdown(videoAssemble), "studio.video_edit": withShutdown(videoEdit), "studio.open_editor": withShutdown(openEditor), "studio.video_transcribe": erasureCache.wrap(withShutdown(video)), "studio.youtube_search": withShutdown(youtubeSearch), "studio.reply_draft": withShutdown(macReply), "studio.reply_setup": withShutdown(replySetup), "studio.text_run": withShutdown(textRun), "studio.library_summary": summary, "studio.onboarding_research": withShutdown(research), "studio.diagnostic": withShutdown(diagnostic) };
    rawHandlers["studio.knowledge_agent"] = withShutdown(createKnowledgeAgentHandler({
      ollama, conversationRecovery,
      encodeQuery: async (query, signal) => {
        if (!embeddingEnabled() || resources.waitReason()) throw new Error("knowledge_encoder_unavailable");
        const [vector] = await encoder.encode("query", [query], signal);
        return vector;
      },
      adapter: provider => adapters[provider], usage: usageNow, deviceId: config.deviceId, credentials,
      enabled: () => settings.config.features.text && gate().processing,
      trace: summary => log({ event: "knowledge_agent_calls", ...summary }),
    }));
    const handlers = Object.fromEntries(Object.entries(rawHandlers).map(([kind, handler]) => [kind, metrics.wrap(featureForStudioJob, handler)]));
    const report = { instanceId, handlers: Object.keys(handlers) };
    await resources.refresh();
    const sample = setInterval(() => { void resources.refresh(); }, 5000);
    const quick = setInterval(() => { void Promise.all([
      discoverPowerAndDisk().then(v => { discovery = { ...discovery, hardware: { ...discovery.hardware, ...v } }; }),
      metrics.refreshMemory(),
    ]).then(() => pulse()).catch(() => {}); }, 60_000);
    try { await runStudioWorker({
      queue, handlers, workerId, release: version, report, concurrency: 1, once, leaseSecondsFor: companionLeaseSeconds,
      resourceAdmission: { acquire: resources.acquire, preferMaintenance: readinessDue, onIdle: () => {
        const work = runMaintenance();
        if (work) resources.startBackground(work, error => log({ event: "companion_maintenance_failed", ...deviceFailureDetails(error) }));
      } },
      heartbeatMs: 30_000, pollMs: 2000, idlePollMaxMs: 3000, signal: controller.signal, log,
    }); }
    finally { clearInterval(sample); clearInterval(quick); await Promise.allSettled([...active.values(), resources.drain()]); }
  } finally { process.off("SIGINT", shutdown); process.off("SIGTERM", shutdown); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    const code = error instanceof Error ? error.message : "";
    console.error(messages[code] ?? "Studio companion failed. Check pairing, native CLI login and the app connection.");
    process.exitCode = 1;
  });
}
