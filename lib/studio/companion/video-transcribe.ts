import { checkSavedTranscript } from "./transcript-correction";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import type { StudioDeviceConfig } from "../devices-policy";
import type { Usage } from "../../build/contract";
import { localRoute, runLocalRoute, type ReportLocalRoute } from "./route";
import { runNativeProcess, CompanionProcessError, type ProcessRequest, type ProcessRunner } from "./process";
import type { LocalProvider, LocalTextAdapter } from "./providers";
import { commentExtractorArgs, parseYoutubeSourceMeta, youtubeSourceMetadataTemplate, type SourceMeta } from "../youtube-source-meta";
import { videoProcessEnvironment, type VideoTools } from "./video-tools";
import { preferAcceleratedSlides, slideFormats } from "./slide-formats";
import type { FrameDeclaration, VideoDeviceApi, VideoLease } from "./video-api";
import {
  VIDEO_LIMITS, VIDEO_REQUIRED_TOOLS, buildRelevancePrompt, canonicalYoutubeVideo, chunkSegments, gateOutcome, normalizeSegments, relevanceBand, relevanceJsonSchema,
  relevanceResultSchema, readSlideOccurrences, videoToolLabels, type RelevanceBand, type RelevanceContext, type RelevanceResult, type TranscriptSegment, type VideoCandidate,
} from "../video-transcription-policy";

const payloadSchema = z.object({
  transcriptionId: z.string().uuid(), recordId: z.string().uuid(), videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/), url: z.string().max(200), origin: z.string().max(40),
  gate: z.object({ thresholds: z.object({ auto: z.number(), review: z.number() }), context: z.object({
    approvedTitles: z.array(z.string()).max(30).optional(), pinnedKnowledge: z.array(z.string()).max(20).optional(), profile: z.record(z.string()).optional() }).passthrough() }).nullable(),
  limits: z.object({ maxSeconds: z.number().max(VIDEO_LIMITS.maxSeconds), maxMediaMb: z.number().max(500), maxFrames: z.number().max(VIDEO_LIMITS.maxFrames) }),
  /** "slides": redo only the slide/frame stage for a transcript that is already saved; nothing else is fetched, transcribed or replaced. */
  pass: z.literal("slides").optional(),
  slidesVersion: z.literal(1).optional(),
  saved: z.object({ method: z.enum(["local-parakeet-tdt-v3-4bit", "youtube-captions-fallback"]), language: z.string().regex(/^[a-z]{2,12}$/).nullable().optional(), durationSeconds: z.number().min(0).max(7300),
    chunks: z.number().int().min(1).max(80), segments: z.number().int().min(1).max(999_999) }).optional(),
}).passthrough();

export const VIDEO_PHASES = ["info", "download", "transcribe", "captions", "save", "slides_scan", "slides_read", "slides_save"] as const;
export type VideoPhase = typeof VIDEO_PHASES[number];
export interface VideoTranscribeDeps {
  /** Tests replace the timer that re-sends a progress report the server missed. */
  setTimer?: (run: () => void, ms: number) => unknown;
  tools: () => Promise<VideoTools>;
  api: VideoDeviceApi;
  /** Processing On, unpaused, battery/hours/disk gates (the same local gate as every other processing kind). */
  enabled: () => boolean;
  config: () => StudioDeviceConfig;
  adapter: (provider: LocalProvider) => LocalTextAdapter;
  usage: () => Promise<Usage>;
  /** This Mac's device id, so a route step pinned to another Mac is left to the server. */
  deviceId?: string;
  reportRoute?: ReportLocalRoute;
  scriptsDir: string;
  chip?: () => string;
  run?: ProcessRunner;
  tmpRoot?: string;
  readFile?: typeof readFile;
  /** Test seams: the clock (cool-down) and the pause between player clients. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Random 5-20 s pause between YouTube requests (seam for tests). */
  jitterMs?: () => number;
  /** Where metadata and captions already fetched for a video are kept, so a re-run asks YouTube for nothing. Off when unset. */
  cacheDir?: string;
  ownedCacheDirectory?: (locationId: string, recordId: string) => Promise<string | undefined>;
  /** Where a downloaded video is kept (a few, for a limited time) so redoing one stage never downloads it again. Off when unset. */
  mediaCacheDir?: string;
  /** Diagnostic line for the companion log (never shown to users). */
  log?: (event: Record<string, unknown>) => void;
  youtubePacing?: ReturnType<typeof createYoutubePacing>;
}
const MB = 1024 * 1024;
// No webpage URL: yt-dlp must not silently re-extract outside the paced fallback.
// This file contains short-lived signed media URLs and stays in the private job directory.
const PLAYBACK_TEMPLATE = "%(.{id,extractor,extractor_key,title,duration,is_live,live_status,formats,http_headers})j";

function slideMediaInfo(stdout: string) {
  const { streams } = JSON.parse(stdout) as { streams?: Array<{ width?: number; height?: number; codec_name?: string }> };
  const stream = streams?.[0];
  const resolution = Math.min(stream?.width ?? 0, stream?.height ?? 0);
  const codec = stream?.codec_name;
  if (!Number.isSafeInteger(resolution) || resolution < 1 || !codec || !/^[a-z0-9_]{1,24}$/.test(codec)) throw new Error("video_stream_missing");
  return { resolution, codec, detail: `yt-dlp, ${resolution}p ${codec === "h264" ? "H.264" : codec === "hevc" ? "H.265" : codec.toUpperCase()}` };
}
/** YouTube player clients, tried in order after yt-dlp's own default (null). Public videos only: no cookies or sign-in are ever used. */
export const YOUTUBE_CLIENT_ORDER: ReadonlyArray<string | null> = [null, "tv", "web_safari", "mweb", "tv_simply"];
/** After YouTube rate-limits or bot-checks this Mac, no YouTube request is made for this long. */
export const YOUTUBE_COOLDOWN_SECONDS = 30 * 60;
/** Human-like pacing: one YouTube request at a time, 5-20 s apart, and at most this many transcription jobs a rolling hour may touch YouTube (the metadata, captions and client retries of one job count once). */
export const YOUTUBE_MAX_REQUESTS_PER_HOUR = 3;
const defaultJitterMs = () => 5_000 + Math.floor(Math.random() * 15_000);
export const MEDIA_CACHE_KEEP = 2;
export const MEDIA_CACHE_DAYS = 14;
/** Keep the newest few downloaded videos for a limited time; anything older goes. Best effort. */
export async function pruneMediaCache(dir: string, nowMs = Date.now(), scoped = false) {
  const names = await readdir(dir).catch(() => [] as string[]);
  const format = scoped ? /^[a-f0-9-]{36}\.ocr\.(mp4|mkv|webm)$/i : /^[A-Za-z0-9_-]{11}(?:\.ocr)?\.(mp4|mkv|webm)$/;
  const files = (await Promise.all(names.filter(name => format.test(name)).map(async name => {
    const path = join(dir, name);
    const file = await (scoped ? lstat(path) : stat(path)).catch(() => null);
    if (scoped && (!file?.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.())) return null;
    return { path, at: file?.mtimeMs ?? 0 };
  }))).filter(file => file !== null).sort((a, b) => b.at - a.at);
  await Promise.all(files.filter((file, index) => index >= MEDIA_CACHE_KEEP || nowMs - file.at > MEDIA_CACHE_DAYS * 86_400_000)
    .map(file => rm(file.path, { force: true })));
}
export const baseYtDlp = (tools: VideoTools, client: string | null = null, youtubeArgs: string[] = []) => ["--ignore-config", "--no-playlist", "--no-cache-dir", "--quiet", "--no-progress", "--socket-timeout", "30", "--retries", "3",
  "--sleep-requests", "1", "--restrict-filenames", ...(tools.paths.ffmpeg ? ["--ffmpeg-location", dirname(tools.paths.ffmpeg)] : []),
  // Newer yt-dlp only enables deno by default; Homebrew node is passed by absolute path (a LaunchAgent PATH is minimal).
  ...(tools.paths.node ? ["--js-runtimes", `node:${tools.paths.node}`] : []), ...(client || youtubeArgs.length ? ["--extractor-args", `youtube:${[...(client ? [`player_client=${client}`] : []), ...youtubeArgs].join(";")}`] : [])];
export type YoutubeFailure = "rate_limited" | "bot_check" | "private" | "removed" | "age_restricted" | "network" | "unknown";
/** Classify yt-dlp's error output. Text only informs the user message and the retry policy; it never selects a command. */
export function classifyYtDlpFailure(stderr: string): YoutubeFailure {
  if (/HTTP Error 429|too many requests/i.test(stderr)) return "rate_limited";
  if (/sign in to confirm you.?re not a bot|confirm you.?re not a bot/i.test(stderr)) return "bot_check";
  if (/private video|members-only|join this channel/i.test(stderr)) return "private";
  if (/confirm your age|age-restricted|inappropriate for some users/i.test(stderr)) return "age_restricted";
  if (/video unavailable|has been removed|account.*terminated|no longer available|not available in your country|does not exist/i.test(stderr)) return "removed";
  if (/unable to download|timed out|connection|http error 5|temporary failure|network is unreachable|name or service not known/i.test(stderr)) return "network";
  return "unknown";
}
/** One accurate, user-facing failure per cause. Every message keeps the paste-a-transcript way out. */
export function youtubeFailureError(kind: YoutubeFailure, retryAfterSeconds = YOUTUBE_COOLDOWN_SECONDS): StudioJobError {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  switch (kind) {
    case "rate_limited": return new StudioJobError("video_rate_limited", `YouTube is rate-limiting this Mac. Studio will try again in about ${minutes} minutes; you can also paste a transcript instead.`, true, retryAfterSeconds);
    case "bot_check": return new StudioJobError("video_rate_limited", `YouTube is asking this Mac to prove it is not a bot, which is usually a temporary limit on its connection. Studio will try again in about ${minutes} minutes; you can also paste a transcript instead.`, true, retryAfterSeconds);
    case "private": return new StudioJobError("video_private", "This video is private or members-only, so it cannot be transcribed. Paste a transcript instead.", false);
    case "removed": return new StudioJobError("video_unavailable", "YouTube says this video was removed or is not available. Paste a transcript instead.", false);
    case "age_restricted": return new StudioJobError("video_age_restricted", "This video is age-restricted and needs a YouTube sign-in, which Studio never uses. Paste a transcript instead.", false);
    case "network": return new StudioJobError("video_network", "Could not reach YouTube from this Mac. It will be retried.", true, 600);
    default: return new StudioJobError("video_metadata_failed", "Your Mac couldn’t read the video details from YouTube.", true, 600);
  }
}
/** Prefer the original-language captions (`xx-orig`), then English, then whatever came back. */
export function pickCaptionFile(names: string[]): { file: string; language?: string } | undefined {
  const files = names.filter(name => /^captions\..+\.json3$/.test(name));
  const lang = (name: string) => name.slice("captions.".length, -".json3".length);
  const file = files.find(n => lang(n).endsWith("-orig")) ?? files.find(n => lang(n) === "en") ?? files.find(n => /^en[-_]/.test(lang(n))) ?? files[0];
  if (!file) return undefined;
  const base = lang(file).replace(/-orig$/, "").split(/[-_]/)[0].toLowerCase();
  return { file, ...(/^[a-z]{2,12}$/.test(base) ? { language: base } : {}) };
}
/** YouTube json3 captions -> timestamped segments (ported from the archived Substo transcriber). */
export function captionsFromJson3(data: unknown): TranscriptSegment[] {
  const events = (data as { events?: Array<{ tStartMs?: number; dDurationMs?: number; segs?: Array<{ utf8?: string }> }> })?.events ?? [];
  let previous = ""; const segments: TranscriptSegment[] = [];
  for (const event of events) {
    const current = (event.segs ?? []).map(part => part.utf8 ?? "").join("").replace(/\s+/g, " ").trim();
    if (!current || current === previous) continue;
    let novel = current;
    if (current.startsWith(previous)) novel = current.slice(previous.length).trim(); else if (previous.endsWith(current)) novel = "";
    if (novel) { const start = Number(event.tStartMs ?? 0) / 1000; segments.push({ start, end: start + Number(event.dDurationMs ?? 0) / 1000, text: novel }); }
    previous = current;
  }
  return segments;
}
function fail(code: string, message: string, retryable = false, retryAfter?: number): never { throw new StudioJobError(code, message, retryable, retryAfter); }

/** One budget and cooldown for transcription and source details on this companion. */
export function createYoutubePacing(deps: Pick<VideoTranscribeDeps, "now" | "sleep" | "jitterMs"> = {}) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(done => setTimeout(done, ms)));
  /** Shared by every job on this Mac: one rate-limit answer from YouTube pauses all YouTube requests, not just this job. */
  let blockedUntil = 0;
  const jitter = deps.jitterMs ?? defaultJitterMs;
  /** Serialised across every job on this Mac; a request waits for the previous one plus a random pause. */
  let paceChain: Promise<unknown> = Promise.resolve(); let lastRequestAt = 0; const requestTimes: number[] = [];
  const pace = <T,>(request: () => Promise<T>, session: { counted: boolean }): Promise<T> => {
    const turn = paceChain.then(async () => {
      const hourAgo = now() - 3_600_000;
      while (requestTimes.length && requestTimes[0] < hourAgo) requestTimes.shift();
      if (!session.counted && requestTimes.length >= YOUTUBE_MAX_REQUESTS_PER_HOUR) {
        const wait = Math.ceil((requestTimes[0] + 3_600_000 - now()) / 1000);
        throw new StudioJobError("video_paced", `Studio paces its YouTube requests to look like a person. It will try again in about ${Math.max(1, Math.ceil(wait / 60))} minutes; you can also paste a transcript instead.`, true, wait);
      }
      if (lastRequestAt) { const gap = jitter() - (now() - lastRequestAt); if (gap > 0) await sleep(gap); }
      if (coolingDown() > 0) throw youtubeFailureError("rate_limited", coolingDown());
      if (!session.counted) { session.counted = true; requestTimes.push(now()); }
      lastRequestAt = now();
      return request();
    });
    paceChain = turn.catch(() => undefined).then(() => { lastRequestAt = now(); });
    return turn;
  };
  const coolingDown = () => Math.ceil((blockedUntil - now()) / 1000);
  const block = (kind: "rate_limited" | "bot_check") => {
    blockedUntil = now() + YOUTUBE_COOLDOWN_SECONDS * 1000;
    return youtubeFailureError(kind);
  };
  return { pace, coolingDown, block };
}

export function createVideoTranscribeHandler(deps: VideoTranscribeDeps): StudioJobHandler {
  const run = deps.run ?? runNativeProcess;
  const read = deps.readFile ?? readFile;
  const now = deps.now ?? Date.now;
  const { pace, coolingDown, block } = deps.youtubePacing ?? createYoutubePacing(deps);
  let workingClient: string | null | undefined;
  return async (job, context) => {
    if (job.payload.correctionOnly === true) {
      if (!deps.enabled()) fail("local_policy", "Turn on Mac processing to check the saved transcript.", true, 300);
      const lease = { jobId: job.id, workerId: context.workerId, leaseToken: job.lease_token };
      const checked = await checkSavedTranscript(deps, lease, context.signal);
      if (!checked) fail("video_correction_waiting", "The saved transcript check could not finish. Check the Mac subscription and try again.", true, 300);
      return { transcriptCorrection: true };
    }
    const parsed = payloadSchema.safeParse(job.payload);
    const video = parsed.success ? canonicalYoutubeVideo(parsed.data.url) : null;
    if (!parsed.success || !video || video.videoId !== parsed.data.videoId || video.url !== parsed.data.url) fail("invalid_job_payload", "This transcription job is invalid.");
    const payload = parsed.data;
    const scopedDirectory = () => deps.ownedCacheDirectory?.(job.location_id, payload.recordId).catch(() => undefined);
    const scopedCache = await scopedDirectory();
    const cacheDir = deps.ownedCacheDirectory ? scopedCache : deps.cacheDir;
    const mediaCacheDir = deps.ownedCacheDirectory ? scopedCache : deps.mediaCacheDir;
    const cacheId = deps.ownedCacheDirectory ? payload.recordId : video.videoId;
    const lease: VideoLease = { jobId: job.id, workerId: context.workerId, leaseToken: job.lease_token };
    /** Live progress for the Source page. It never affects the job, but a report the server missed (the link to it is sometimes slow) is sent again a few times,
     * so a page never sits on "Starting" while the Mac is already working. The first report is made before any local check. */
    let lastKey = ""; let lastAt = 0; let finished = false;
    let activePhase: VideoPhase | undefined;
    let phaseStarted = performance.now();
    const logPhase = (next?: VideoPhase) => {
      if (next === activePhase) return;
      const at = performance.now();
      if (activePhase) deps.log?.({ event: "video_phase", jobId: job.id, phase: activePhase, elapsedMs: Math.round(at - phaseStarted) });
      activePhase = next;
      phaseStarted = at;
    };
    let progressWrites: Promise<void> | undefined;
    const report = (phase: VideoPhase, percent?: number, detail?: string) => {
      logPhase(phase);
      const key = `${phase}:${percent ?? ""}:${detail ?? ""}`;
      if (!deps.api.progress || key === lastKey || (percent !== undefined && key.startsWith(lastKey.split(":")[0] + ":") && now() - lastAt < 1500)) return;
      lastKey = key; lastAt = now();
      const body = { phase, ...(percent === undefined ? {} : { percent: Math.max(0, Math.min(100, Math.round(percent))) }), ...(detail ? { detail: detail.slice(0, 160) } : {}) };
      const send = (retriesLeft: number): void => {
        const post = () => deps.api.progress!(lease, body);
        progressWrites = (progressWrites ? progressWrites.then(post) : post()).catch(error => {
          deps.log?.({ event: "video_progress_failed", jobId: job.id, phase, code: describeError(error).code });
          if (retriesLeft > 0 && !finished && lastKey === key && !context.signal.aborted) {
            (deps.setTimer ?? setTimeout)(() => {
              if (!finished && lastKey === key && !context.signal.aborted) send(retriesLeft - 1);
            }, 3000);
          }
        });
      };
      send(4);
    };
    report("info", undefined, "Picked up by your Mac");
    if (!deps.enabled()) fail("local_policy", "Waiting for the Mac's processing settings (power, working hours or disk).", true, 300);
    const config = deps.config();
    if (!config.features.transcription) fail("video_mac_settings_changed", "Video transcription was turned off in Mac Setup. Transcribe again once it is on.");
    const tools = await deps.tools();
    const missing = VIDEO_REQUIRED_TOOLS.filter(name => !tools.report.tools[name]);
    if (missing.length || !tools.paths.ytDlp || !tools.paths.python || !tools.paths.ffmpeg) fail("video_tools_missing", `Mac transcription tools are missing: ${missing.map(name => videoToolLabels[name]).join(", ") || "tools"}. Run the Mac Setup guide.`, true, 900);
    const signal = context.signal;
    const env = videoProcessEnvironment(tools);
    const slidesOnly = payload.pass === "slides";
    if (slidesOnly && !payload.saved) fail("invalid_job_payload", "This slides job has no saved transcript to build on.");
    const slidesController = new AbortController();
    const slidesSignal = AbortSignal.any([signal, slidesController.signal]);
    const visualToolsReady = Boolean(tools.paths.ffmpeg && tools.paths.ffprobe && tools.paths.tesseract);
    const maxMediaMb = payload.limits.maxMediaMb;
    const maxMediaBytes = maxMediaMb * MB;
    const mediaCached = async (): Promise<string | null> => {
      if (!mediaCacheDir) return null;
      for (const ext of ["mp4", "mkv", "webm"]) {
        const path = join(mediaCacheDir, `${cacheId}.ocr.${ext}`);
        const file = await (scopedCache ? lstat(path) : stat(path)).catch(() => null);
        if (file?.isFile() && (!scopedCache || file.nlink === 1 && file.uid === process.getuid?.()) && file.size > 0 && file.size <= maxMediaBytes && Date.now() - file.mtimeMs <= MEDIA_CACHE_DAYS * 86_400_000) return path;
      }
      return null;
    };
    const cachedMedia = visualToolsReady ? await mediaCached() : null;
    const cacheFile = cacheDir ? join(cacheDir, `${cacheId}.json`) : null;
    let cached: { meta: { title: string; description: string; channel: string; duration: number; live: boolean }; captions: { segments: TranscriptSegment[]; language?: string }; source?: SourceMeta } | null = null;
    if (cacheFile && !slidesOnly) cached = await (async () => {
      if (scopedCache) {
        const file = await lstat(cacheFile);
        if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.()) return null;
      }
      const text = await readFile(cacheFile, scopedCache ? { encoding: "utf8", flag: constants.O_NOFOLLOW | constants.O_RDONLY } : "utf8");
      const data = JSON.parse(text);
      return Array.isArray(data?.captions?.segments) && data?.meta?.duration > 0 ? data : null;
    })().catch(() => null);
    /** During a cool-down nothing asks YouTube; a video whose captions are already stored still gets its transcript (only the slide download waits). */
    /** An older cache entry has no comments; it is only reused while cooling down, otherwise the one metadata request is made again so the page gets them. */
    if (cached && !cached.source && coolingDown() <= 0) cached = null;
    if (coolingDown() > 0 && !cached && !(slidesOnly && cachedMedia)) throw youtubeFailureError("rate_limited", coolingDown());
    const work = await mkdtemp(join(deps.tmpRoot ?? tmpdir(), "studio-video-"));
    /** Runs a script that writes {phase,percent,detail} to a progress file, and forwards it while the script works. */
    const withProgress = async <T,>(run: (progressFile: string) => Promise<T>): Promise<T> => {
      const file = join(work, `progress-${Math.random().toString(36).slice(2)}.json`);
      let active = true;
      const timer = setInterval(() => { void read(file, "utf8").then(text => { const p = JSON.parse(String(text)) as { phase?: string; percent?: number; detail?: string };
        if (active && p.phase && (VIDEO_PHASES as readonly string[]).includes(p.phase)) report(p.phase as VideoPhase, typeof p.percent === "number" ? p.percent : undefined, p.detail); }).catch(() => undefined); }, 2000);
      try { return await run(file); } finally { active = false; clearInterval(timer); }
    };
    const exec = async (command: string, args: string[], timeoutMs: number, maxOutputBytes = 64 * 1024, withEnv = false, extraEnv: Record<string, string> = {}, processSignal = signal, onStdout?: ProcessRequest["onStdout"]) => {
      if (signal.aborted) fail("worker_lease_lost", "The Mac lost its job lease.", true);
      try { return await run({ command, args, cwd: work, signal: processSignal, timeoutMs, maxOutputBytes, onStdout, ...(command === tools.paths.python ? { niceness: 10 } : {}), ...(withEnv ? { env: { ...process.env, ...env, ...extraEnv } } : {}) }); }
      catch (error) {
        if (signal.aborted) fail("worker_lease_lost", "The Mac lost its job lease.", true);
        throw error instanceof CompanionProcessError ? error : new Error("process_failed");
      }
    };
    /** yt-dlp through the player-client ladder. A 429 stops everything and starts the cool-down; a bot check is tried on the other clients first. */
    const session = { counted: false };
    const playbackFile = join(work, "playback.json");
    const logTiming = (phase: string, started: number, extra: Record<string, unknown> = {}) =>
      deps.log?.({ event: "video_io_timing", jobId: job.id, phase, elapsedMs: Math.round(performance.now() - started), ...extra });
    const ytdlp = async (args: string[], timeoutMs: number, maxOutputBytes = 64 * 1024, youtubeArgs: string[] = [], processSignal = signal, onStdout?: ProcessRequest["onStdout"]) => {
      if (coolingDown() > 0) throw youtubeFailureError("rate_limited", coolingDown());
      const order = workingClient === undefined ? YOUTUBE_CLIENT_ORDER : [workingClient, ...YOUTUBE_CLIENT_ORDER.filter(client => client !== workingClient)];
      let last: unknown; let botChecked = false;
      for (const [index, client] of order.entries()) {
        const queuedAt = performance.now();
        try {
          const out = await pace(async () => {
            if (processSignal.aborted) throw new CompanionProcessError("cli_cancelled");
            logTiming("youtube_pacing", queuedAt, { clientAttempt: index + 1 });
            const started = performance.now();
            try {
              return await exec(tools.paths.ytDlp!, [...baseYtDlp(tools, client, youtubeArgs), ...(deps.cacheDir ? ["--cache-dir", join(deps.cacheDir, "yt-dlp")] : []), ...args], timeoutMs, maxOutputBytes, false, {}, processSignal, onStdout);
            } finally { logTiming("youtube_process", started, { clientAttempt: index + 1 }); }
          }, session);
          workingClient = client;
          return out;
        } catch (error) {
          if (!(error instanceof CompanionProcessError) || ["cli_timeout", "cli_cancelled", "cli_unavailable", "cli_output_limit"].includes(error.code)) throw error;
          last = error;
          const kind = classifyYtDlpFailure(error.stderr);
          if (kind === "rate_limited") throw block(kind);
          if (kind === "bot_check") botChecked = true;
          if (kind === "private" || kind === "removed") throw youtubeFailureError(kind);
        }
      }
      if (botChecked) throw block("bot_check");
      throw last;
    };
    /** Captions first: cheap, no media download. Original language, uploaded subtitles or YouTube's automatic ones. */
    let captionsMemo: Promise<{ segments: TranscriptSegment[]; language?: string } | null> | undefined;
    const captions = () => captionsMemo ??= cached ? Promise.resolve(cached.captions) : (async () => {
      let stderr = "";
      try {
        stderr = (await ytdlp(["--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", ".*-orig,en,en-.*", "--sub-format", "json3",
          "-o", join(work, "captions.%(ext)s"), "--", video.url], 3 * 60_000)).stderr;
      } catch (error) { if (error instanceof StudioJobError) throw error; return null; }
      const picked = pickCaptionFile(await readdir(work));
      if (!picked) {
        // yt-dlp reports a rate-limited subtitle request as a warning and still exits 0.
        if (/HTTP Error 429|too many requests/i.test(stderr)) throw block("rate_limited");
        return null;
      }
      if ((await stat(join(work, picked.file))).size > 8 * MB) return null;
      const segments = normalizeSegments(captionsFromJson3(JSON.parse(String(await read(join(work, picked.file), "utf8")))), meta.duration + 60);
      const found = segments.map(s => s.text).join(" ").length >= 20 ? { segments, ...(picked.language ? { language: picked.language } : {}) } : null;
      if (found && cacheFile && !signal.aborted) {
        const value = JSON.stringify({ meta, captions: found, ...(source ? { source } : {}) });
        if (scopedCache) {
          if (await scopedDirectory() !== scopedCache) return found;
          const partial = `${cacheFile}.${basename(work)}.part`;
          await writeFile(partial, value, { flag: "wx", mode: 0o600 })
            .then(async () => {
              if (await scopedDirectory() === scopedCache) await rename(partial, cacheFile);
              else await rm(partial, { force: true });
            }).catch(() => {});
        } else {
          await mkdir(dirname(cacheFile), { recursive: true }).then(() => writeFile(cacheFile, value)).catch(() => {});
        }
      }
      return found;
    })();
    const mediaLimits = ["--match-filter", `duration <= ${Math.min(payload.limits.maxSeconds, VIDEO_LIMITS.maxSeconds)}`, "--max-filesize", `${maxMediaMb}M`];
    const boundedFile = async (prefix: string, extension: RegExp) => {
      for (const name of await readdir(work)) {
        if (!name.startsWith(`${prefix}.`) || !extension.test(name.slice(prefix.length + 1))) continue;
        const path = join(work, name);
        const { size } = await stat(path);
        if (size > maxMediaBytes) throw new Error("video_media_too_large");
        if (size > 0) return path;
      }
      throw new Error("video_media_missing");
    };
    const audioFormat = ["-N", "4", "-f", "ba[abr>=48]/ba", "--format-sort-force", "-S", "+abr", "-o", join(work, "audio.%(ext)s")];
    const downloadAudio = async () => {
      report("download", undefined, "Downloading audio for transcription");
      await ytdlp([...mediaLimits, ...audioFormat, "--", video.url], 40 * 60_000);
      return boundedFile("audio", /^(m4a|webm|mp4|ogg|opus|aac|mp3)$/);
    };
    let reusablePlayback = false;
    const chip = deps.chip?.() ?? "";
    const savePlayback = visualToolsReady && !cachedMedia;
    const preparePlayback = async () => {
      if (!savePlayback) return;
      // The file is append-only across player-client attempts. Keep the final record.
      const size = (await stat(playbackFile).catch(() => null))?.size ?? 0;
      if (size > 0 && size <= 4 * MB) {
        try {
          const text = await readFile(playbackFile, "utf8");
          await writeFile(playbackFile, text.trim().split("\n").at(-1) ?? "");
          reusablePlayback = true;
        } catch { /* The slide pass can refresh the formats under the pacing rules. */ }
      }
    };
    const probeMedia = async (path: string) => {
      const probe = await exec(tools.paths.ffprobe!, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,codec_name", "-of", "json", path], 30_000);
      return slideMediaInfo(probe.stdout);
    };
    let mediaMemo: Promise<{ path: string; detail: string }> | undefined;
    const media = () => mediaMemo ??= (async () => {
      let path = cachedMedia;
      const cachedInfo = cachedMedia ? await probeMedia(cachedMedia) : null;
      if (cachedInfo && cachedInfo.resolution > 1080 && !["h264", "hevc"].includes(cachedInfo.codec)
        && preferAcceleratedSlides(chip, payload.saved?.durationSeconds ?? meta?.duration ?? 0)) {
        deps.log?.({ event: "video_slide_cache_decoder", jobId: job.id, media: cachedInfo.detail });
        path = null;
      }
      if (!path) {
        const started = performance.now();
        const download = async (prefix: string) => {
          const info = JSON.parse(await readFile(playbackFile, "utf8"));
          const duration = Number(info.duration);
          if (info.id !== video.videoId || info.is_live || !(duration > 0) || duration > payload.limits.maxSeconds) {
            throw new Error("video_media_missing");
          }
          const candidates = slideFormats(info.formats, duration, maxMediaBytes, chip);
          if (!candidates.length) throw new Error("video_no_slide_format");
          for (const [index, format] of candidates.entries()) {
            const remaining = 40 * 60_000 - (performance.now() - started);
            if (remaining <= 0) throw new CompanionProcessError("cli_timeout");
            report("slides_scan", undefined, index ? `Trying another ${format.resolution}p video for slide OCR`
              : `Downloading ${format.resolution}p video for slide OCR`);
            const oversize = new AbortController();
            const attemptSignal = AbortSignal.any([slidesSignal, oversize.signal]);
            // Some streams have no Content-Length. Bound their temporary file as
            // well as checking the final file and yt-dlp's own size check.
            const monitor = setInterval(() => {
              void readdir(work).then(names => Promise.all(names.filter(name => name.startsWith(`${prefix}.`))
                .map(name => stat(join(work, name)).catch(() => null))))
                .then(files => {
                  if (files.some(file => file && file.size > maxMediaBytes)) oversize.abort();
                }).catch(() => undefined);
            }, 1000);
            try {
              // yt-dlp interprets unquoted numeric IDs as numbers. Format IDs are strings.
              await exec(tools.paths.ytDlp!, [...baseYtDlp(tools), ...mediaLimits, "-f", `bv*[format_id="${format.id}"]`,
                "--sleep-requests", "0", "--no-check-formats", "--abort-on-unavailable-fragments", "--load-info-json", playbackFile, "-o", join(work, `${prefix}.%(ext)s`)],
              remaining, 256 * 1024, false, {}, attemptSignal);
              return await boundedFile(prefix, /^(mp4|mkv|webm)$/);
            } catch (error) {
              if (slidesSignal.aborted) throw error;
              if (error instanceof CompanionProcessError && classifyYtDlpFailure(error.stderr) === "rate_limited") throw block("rate_limited");
              // yt-dlp can exit successfully without a file when --max-filesize
              // skips a rendition. Both that case and an overrun get a fallback.
              if (!oversize.signal.aborted && !(error instanceof Error && ["video_media_too_large", "video_media_missing"].includes(error.message))) throw error;
              deps.log?.({ event: "video_slide_format_over_limit", jobId: job.id, resolution: format.resolution, format: format.id });
            } finally { clearInterval(monitor); }
            await Promise.all((await readdir(work)).filter(name => name.startsWith(`${prefix}.`))
              .map(name => rm(join(work, name), { force: true })));
          }
          throw new Error("video_no_slide_format");
        };
        if (reusablePlayback && coolingDown() <= 0) {
          try {
            path = await download("reused-video");
          } catch (error) {
            if (slidesSignal.aborted || error instanceof StudioJobError
              || error instanceof Error && ["video_no_slide_format", "cli_timeout"].includes(error.message)) throw error;
          } finally { logTiming("reuse_video_formats", started, { downloaded: Boolean(path) }); }
        }
        if (!path) {
          const { stdout } = await ytdlp(["--skip-download", "--print", PLAYBACK_TEMPLATE, "--", video.url],
            150_000, 4 * MB, [], slidesSignal);
          await writeFile(playbackFile, stdout);
          path = await download("video");
        }
        logTiming("slide_download", started);
      }
      const usedCache = path === cachedMedia;
      const { detail } = usedCache && cachedInfo ? cachedInfo : await probeMedia(path);
      if (usedCache) {
        await utimes(path, new Date(), new Date()).catch(() => undefined);
      } else if (mediaCacheDir && !signal.aborted) {
        const ext = path.slice(path.lastIndexOf("."));
        const target = join(mediaCacheDir, `${cacheId}.ocr${ext}`);
        const partial = `${target}.${basename(work)}.part`;
        try {
          if (!scopedCache) await mkdir(mediaCacheDir, { recursive: true });
          if (!scopedCache || await scopedDirectory() === scopedCache) {
            await copyFile(path, partial, scopedCache ? constants.COPYFILE_EXCL : undefined);
            if (!scopedCache || await scopedDirectory() === scopedCache) {
              await rename(partial, target);
              await pruneMediaCache(mediaCacheDir, Date.now(), !!scopedCache);
            } else {
              await rm(partial, { force: true });
            }
          }
        } catch { await rm(partial, { force: true }).catch(() => undefined); }
      }
      return { path, detail };
    })();
    let meta!: { title: string; description: string; channel: string; duration: number; live: boolean };
    let source: SourceMeta | undefined;
    let downloadedAudio: string | undefined;
    let combinedAudioFailure: unknown;
    const resultFile = join(work, "transcript.json");
    const setMetadata = (json: Record<string, unknown>, stderr: string) => {
      meta = { title: String(json.title ?? ""), description: String(json.description ?? ""), channel: String(json.channel ?? json.uploader ?? ""), duration: Number(json.duration ?? 0), live: json.is_live === true };
      source = parseYoutubeSourceMeta(json, stderr);
    };
    const staged = new Map<number, string>();
    let stagedWrites = Promise.resolve();
    const uploadChunk = async (index: number, chunk: TranscriptSegment[]) => {
      const version = JSON.stringify(chunk);
      if (staged.get(index) === version) return;
      if (signal.aborted) fail("worker_lease_lost", "The Mac lost its job lease.", true);
      await deps.api.chunk(lease, index, chunk);
      staged.set(index, version);
    };
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    const partial: unknown[] = [];
    const onAsrOutput = (data: Buffer) => {
      buffer += decoder.write(data);
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        try {
          const event = JSON.parse(line) as { phase: string; elapsedMs: number; audioSeconds?: number; gpuPeakMb?: number; device?: string; segments?: unknown[] };
          if (Array.isArray(event.segments) && !payload.gate) {
            for (const segment of event.segments) partial.push(segment);
            const chunks = chunkSegments(normalizeSegments(partial, meta.duration + 60));
            if (chunks.length > VIDEO_LIMITS.maxChunks) continue;
            stagedWrites = stagedWrites.then(async () => {
              for (const [index, chunk] of chunks.entries()) await uploadChunk(index, chunk);
            }).catch(() => undefined);
          } else if (["model_load", "audio_conversion", "inference"].includes(event.phase) && Number.isFinite(event.elapsedMs)) {
            deps.log?.({ event: "video_asr_timing", jobId: job.id, phase: event.phase, elapsedMs: event.elapsedMs,
              ...(Number.isFinite(event.audioSeconds) ? { audioSeconds: event.audioSeconds } : {}),
              ...(Number.isFinite(event.gpuPeakMb) ? { gpuPeakMb: event.gpuPeakMb } : {}),
              ...(event.device === "metal" ? { device: "metal" } : {}) });
          }
        } catch { /* diagnostic output cannot affect a finished transcript */ }
      }
    };
    const startAsr = (file: string) =>
      withProgress(progressFile => exec(tools.paths.python!, ["-I", resolve(deps.scriptsDir, "transcribe-local.py"), file, resultFile],
        40 * 60_000, 4 * MB, true, { STUDIO_PROGRESS_FILE: progressFile }, signal, onAsrOutput));
    try {
      if (slidesOnly) {
        // Only the slide/frame stage runs: the transcript is already saved on the server, and the video comes from this Mac's cache when it is there.
        const saved = payload.saved!;
        const visual = await visualPass({ exec, media, report, withProgress, tools, work, segments: [], lease, api: deps.api, signal, scriptsDir: deps.scriptsDir, payload, read, log: deps.log, sleep: deps.sleep ?? ((ms: number) => new Promise<void>(done => setTimeout(done, ms))) })
          .then(frames => ({ status: "ready" as const, frames }), (error: unknown) => {
            if (signal.aborted) fail("worker_lease_lost", "The Mac lost its job lease.", true);
            if (error instanceof StudioJobError && error.retryable) throw error;
            deps.log?.({ event: "video_slides_failed", jobId: job.id, ...describeError(error) });
            return { status: "failed" as const, error: visualMessage(error) };
          });
        return { outcome: "transcribed", method: saved.method, ...(saved.language ? { language: saved.language } : {}), durationSeconds: saved.durationSeconds,
          transcript: { chunks: saved.chunks, segments: saved.segments }, visual };
      }
      report("info", undefined, "Checking the video on YouTube");
      // Owner imports can select and fetch audio in the same yt-dlp invocation.
      // Discovery still checks metadata and relevance before it touches media.
      if (cached) {
        meta = cached.meta;
        source = cached.source && {
          ...cached.source,
          description: cached.source.description || parseYoutubeSourceMeta({ description: meta.description }).description,
        };
      }
      else if (!payload.gate) {
        try {
          const limits = ["--match-filter", `!is_live & duration > 0 & duration <= ${Math.min(payload.limits.maxSeconds, VIDEO_LIMITS.maxSeconds)}`, "--max-filesize", `${maxMediaMb}M`];
          const out = await ytdlp([...limits, ...audioFormat, "--sleep-requests", "0", "--no-check-formats", "--no-simulate", "--print", `before_dl:${youtubeSourceMetadataTemplate}`,
            ...(savePlayback ? ["--print-to-file", `before_dl:${PLAYBACK_TEMPLATE}`, playbackFile] : []), "--", video.url],
            40 * 60_000, 4 * MB, [], signal, () => report("download", undefined, "Downloading audio for transcription"));
          setMetadata(JSON.parse(out.stdout), out.stderr);
          downloadedAudio = await boundedFile("audio", /^(m4a|webm|mp4|ogg|opus|aac|mp3)$/);
          await preparePlayback();
          report("download", 100, "Audio downloaded");
        } catch (error) {
          if (signal.aborted || error instanceof StudioJobError) throw error;
          combinedAudioFailure = error;
        }
      }
      if (!meta) try {
        const args = ["--skip-download", "--print", youtubeSourceMetadataTemplate,
          ...(savePlayback ? ["--print-to-file", PLAYBACK_TEMPLATE, playbackFile] : [])];
        const readMetadata = (withComments: boolean) => ytdlp(
          [...args, ...(withComments ? ["--write-comments"] : []), "--", video.url], 150_000, 4 * MB, withComments ? [commentExtractorArgs] : [],
        );
        // Optional comments can still make the output too big. Continue with the same bounded metadata once without them.
        let commentsTooLarge = false;
        const out = await readMetadata(true).catch(error => {
          if (!(error instanceof CompanionProcessError) || error.code !== "cli_output_limit") throw error;
          commentsTooLarge = true;
          return readMetadata(false);
        });
        setMetadata(JSON.parse(out.stdout), out.stderr);
        await preparePlayback();
        if (commentsTooLarge && source) source.commentsError = "Comments exceeded the safe size limit. Use Fetch comments to try again.";
        if (classifyYtDlpFailure(out.stderr) === "rate_limited") {
          const error = block("rate_limited");
          if (source) await deps.api.meta?.(lease, source).catch(() => undefined);
          throw error;
        }
      } catch (error) {
        if (error instanceof StudioJobError) throw error;
        if (error instanceof CompanionProcessError && error.code === "cli_output_limit") {
          fail("video_metadata_too_large", "The video details exceeded your Mac’s safe size limit. You can paste a transcript to continue.");
        }
        const failure = error instanceof CompanionProcessError ? (error.code === "cli_timeout" ? "network" : classifyYtDlpFailure(error.stderr)) : "unknown";
        throw youtubeFailureError(failure);
      }
      // The fast audio path prints before download. Older cache entries can also lack comments.
      // Keep the transcript independent of this bounded, best-effort request.
      if ((downloadedAudio || cached) && source && !source.comments.length && source.commentCount !== 0 && coolingDown() <= 0) {
        try {
          const out = await ytdlp(["--skip-download", "--write-comments", "--print", "%(.{comments,comment_count})j", "--", video.url],
            90_000, 4 * MB, [commentExtractorArgs]);
          const collected = parseYoutubeSourceMeta(JSON.parse(out.stdout), out.stderr);
          source.comments = collected.comments;
          source.commentsError = collected.commentsError;
          if (classifyYtDlpFailure(out.stderr) === "rate_limited") block("rate_limited");
        } catch (error) {
          if (signal.aborted) fail("worker_lease_lost", "The Mac lost its job lease.", true);
          source.commentsError = "Comments could not be loaded during import. Use Fetch comments to try again.";
          deps.log?.({ event: "video_comments_failed", jobId: job.id, ...describeError(error) });
        }
      }
      // Best effort: save metadata and comments even if transcription later fails.
      const metadataSave = source ? deps.api.meta?.(lease, source).catch(() => undefined) : undefined;
      if (meta.live) fail("video_unavailable", "Live streams cannot be transcribed until they end.");
      if (!Number.isFinite(meta.duration) || meta.duration <= 0) fail("video_unavailable", "This video's length is unknown, so it was not downloaded.");
      if (meta.duration > Math.min(payload.limits.maxSeconds, VIDEO_LIMITS.maxSeconds)) fail("video_too_long", "Videos over 2 hours are not transcribed.");

      // 2. Relevance gate (approved-channel discovery only): the Mac's own subscription text route; high auto, borderline asks, low is logged.
      let relevance: (RelevanceResult & { band?: RelevanceBand }) | undefined;
      let routeActual: { provider: LocalProvider; model: string } | undefined;
      if (payload.gate) {
        const thresholds = payload.gate.thresholds;
        // The Location order supplied with the job; without one, Setup's provider only.
        const defaultModel = (p: LocalProvider) => p === config.textProvider ? config.textModel ?? undefined : undefined;
        const routed = localRoute(job, { deviceId: deps.deviceId, defaultModel });
        if (!routed && !config.textProvider) fail("local_policy", "Choose a text subscription provider in Mac Setup so relevance can be checked.", true, 900);
        if (routed && !routed.steps.length) fail("video_relevance_unavailable", "No subscription in this Location's order can check this video. Use Transcribe on your Mac to run it anyway.");
        const steps = routed?.steps ?? [{ provider: config.textProvider!, model: defaultModel(config.textProvider!) }];
        let candidate: VideoCandidate | undefined;
        const attempt = await runLocalRoute(steps, { adapter: deps.adapter, usage: deps.usage }, signal, async (adapter, step) => {
          if (!candidate) {
            const text = (await captions().catch(() => null))?.segments.map(s => s.text).join(" ").slice(0, 5000);
            candidate = { title: meta.title, description: meta.description, channel: meta.channel, ...(text ? { captions: text } : {}) };
          }
          return adapter.generate({ workflowContext: "video_relevance", signal, model: step.model, prompt: buildRelevancePrompt(candidate, payload.gate!.context as RelevanceContext, thresholds),
            jsonSchema: relevanceJsonSchema as unknown as Record<string, unknown>, validate: value => relevanceResultSchema.parse(value), timeoutMs: 120_000, maxResultBytes: 4096 });
        }, () => fail("video_relevance_failed", "Relevance could not be scored with your subscription. Use Transcribe on your Mac to run it anyway."));
        if (!attempt) fail("video_provider_waiting", "Waiting for a subscription in this Location's order to be signed in and available.", true, 300);
        deps.reportRoute?.(job.id, attempt);
        if (routed) routeActual = { provider: attempt.provider, model: attempt.model ?? "native-default" };
        relevance = attempt.value;
        const band = relevanceBand(relevance!, thresholds);
        relevance = { ...relevance!, band };
        if (band !== "high") return { outcome: gateOutcome(band), relevance: stripBand(relevance), ...(routeActual ? { routeActual } : {}) };
      }

      // 3. The transcript is made on this Mac (Parakeet, accurate timestamps). YouTube's own captions are only the fallback when that cannot run. No paid service is ever called.
      let segments: TranscriptSegment[] = []; let method: "local-parakeet-tdt-v3-4bit" | "youtube-captions-fallback" = "local-parakeet-tdt-v3-4bit"; let language: string | undefined;
      let audioFailure: unknown; let captionFailure: StudioJobError | undefined;
      try {
        if (combinedAudioFailure) throw combinedAudioFailure;
        const file = downloadedAudio ?? await downloadAudio();
        report("transcribe", 0, "Transcribing on your Mac");
        await startAsr(file);
        const size = (await stat(resultFile)).size; if (size > 8 * MB) throw new Error("transcript_too_large");
        const result = JSON.parse(String(await read(resultFile, "utf8"))) as { segments?: unknown; language?: unknown };
        segments = normalizeSegments(result.segments, meta.duration + 60);
        if (typeof result.language === "string" && /^[a-z]{2,12}$/.test(result.language)) language = result.language;
        if (!segments.length) throw new Error("empty_transcript");
      } catch (error) {
        if (error instanceof StudioJobError && error.code === "worker_lease_lost") throw error;
        audioFailure = error; segments = [];
      }
      if (!segments.length) {
        report("captions", undefined, "Using YouTube's captions instead");
        method = "youtube-captions-fallback";
        const fromCaptions = await captions().catch(error => { if (error instanceof StudioJobError) captionFailure = error; return null; });
        if (fromCaptions) { segments = fromCaptions.segments; language = fromCaptions.language; }
      }
      if (!segments.length) {
        if (captionFailure) throw captionFailure;
        if (audioFailure instanceof StudioJobError) throw audioFailure;
        const network = audioFailure instanceof CompanionProcessError && ["cli_timeout"].includes(audioFailure.code);
        fail(network ? "video_network" : "video_no_transcript", network ? (relevance ? "Downloading the audio timed out after scoring relevance." : "Downloading the audio timed out. It will be retried.") : "The transcript could not be made on this Mac and YouTube has no captions for this video. You can paste a transcript instead.", network && !relevance, 600);
      }

      // 4. Save the timestamped transcript on the server first: it must survive any visual failure.
      const chunks = chunkSegments(segments);
      if (!chunks.length || chunks.length > VIDEO_LIMITS.maxChunks) fail("video_transcript_too_large", "The transcript is larger than a Library source can hold.");
      await stagedWrites;
      for (const [index, chunk] of chunks.entries()) {
        report("save", (index / chunks.length) * 100, "Saving the transcript");
        if (signal.aborted) fail("worker_lease_lost", "The Mac lost its job lease.", true);
        await uploadChunk(index, chunk).catch(() => fail("video_network", "Could not reach Studio to save the transcript.", !relevance, 120));
      }

      // Record the completed transcript before slides so a later claim can use the saved transcript.
      // Best effort. The final result applies the same transcript if this call never arrives.
      await deps.api.transcriptSaved?.(lease, chunks.length).catch((error: unknown) => deps.log?.({ event: "video_transcript_saved_failed", jobId: job.id, ...describeError(error) }));

      await metadataSave;

      // 5. Slides: scene detection + Tesseract with ±15s transcript context. Any failure here leaves a usable transcript (partial).
      const visual = await visualPass({ exec, media, report, withProgress, tools, work, segments, lease, api: deps.api, signal, scriptsDir: deps.scriptsDir, payload, read, log: deps.log, sleep: deps.sleep ?? ((ms: number) => new Promise<void>(done => setTimeout(done, ms))) })
        .then(frames => ({ status: "ready" as const, frames }), (error: unknown) => {
          if (signal.aborted) fail("worker_lease_lost", "The Mac lost its job lease.", true);
          deps.log?.({ event: "video_slides_failed", jobId: job.id, ...describeError(error) });
          return { status: "failed" as const, error: visualMessage(error) };
        });
      return { outcome: "transcribed", ...(routeActual ? { routeActual } : {}), ...(relevance ? { relevance: stripBand(relevance) } : {}), method, ...(language ? { language } : {}), durationSeconds: Math.round(meta.duration * 100) / 100,
        transcript: { chunks: chunks.length, segments: segments.length }, visual };
    } finally {
      finished = true;
      await progressWrites;
      logPhase();
      slidesController.abort();
      await mediaMemo?.catch(() => undefined);
      await rm(work, { recursive: true, force: true });
    }
  };
}
const stripBand = (r: RelevanceResult & { band?: RelevanceBand }): RelevanceResult => ({ relevant: r.relevant, score: r.score, reason: r.reason, matches: r.matches });
function visualMessage(error: unknown) {
  if (error instanceof StudioJobError) return error.message.slice(0, 280);
  const code = error instanceof CompanionProcessError ? error.code : error instanceof Error ? error.message : "failed";
  const known: Record<string, string> = { missing_visual_tools: "Slides were skipped: ffmpeg, ffprobe and tesseract are needed.", cli_timeout: "The slide scan timed out.", cli_output_limit: "The slide scan produced too much output.", video_media_missing: "YouTube did not provide a playable video for the slide scan.", video_no_slide_format: "No available video quality fits the Mac’s download limit. The transcript is saved.", video_media_too_large: "The video exceeded the Mac’s download limit.", video_upload_failed: "Frame upload failed.", video_upload_refused: "Frame upload was refused.", frames_unverified: "Frames could not be verified in private storage." };
  if (error instanceof CompanionProcessError && /no space left on device/i.test(error.stderr)) return "The Mac ran out of disk space during the slide scan.";
  return known[code] ?? "The Mac could not finish reading the slides. The transcript is saved.";
}
/** Full detail for the companion log only: where it stopped and the tail of the tool's error output. */
function describeError(error: unknown) {
  return error instanceof CompanionProcessError ? { code: error.code, stderr: error.stderr.slice(-600) }
    : error instanceof Error ? { code: error.message.slice(0, 120), stack: String(error.stack ?? "").split("\n").slice(0, 4).join(" | ").slice(0, 500) } : { code: "unknown" };
}
async function visualPass(input: {
  exec: (c: string, a: string[], t: number, m?: number, e?: boolean, x?: Record<string, string>) => Promise<{ stdout: string; stderr: string }>; tools: VideoTools; work: string; segments: TranscriptSegment[]; lease: VideoLease; api: VideoDeviceApi;
  media: () => Promise<{ path: string; detail: string }>; report: (phase: VideoPhase, percent?: number, detail?: string) => void;
  withProgress: <T>(run: (progressFile: string) => Promise<T>) => Promise<T>;
  signal: AbortSignal; scriptsDir: string; payload: z.infer<typeof payloadSchema>; read: typeof readFile; log?: (event: Record<string, unknown>) => void; sleep: (ms: number) => Promise<void>;
}): Promise<number> {
  const { exec, tools, work, signal } = input;
  if (!tools.paths.ffmpeg || !tools.paths.ffprobe || !tools.paths.tesseract || !tools.paths.python) throw new Error("missing_visual_tools");
  input.report("slides_scan", undefined, "Preparing the video for slide OCR");
  const { path: videoPath, detail } = await input.media();
  input.report("slides_scan", undefined, `Looking for slide changes · ${detail}`);
  const framesDir = join(work, "frames"); await mkdir(framesDir, { recursive: true });
  const resultFile = join(work, "frames.json");
  await input.withProgress(progressFile => exec(tools.paths.python!, ["-I", resolve(input.scriptsDir, "extract-frames.py"), videoPath, framesDir, resultFile], 20 * 60_000, 64 * 1024, true, { STUDIO_PROGRESS_FILE: progressFile, STUDIO_SLIDE_MEDIA: detail, STUDIO_SLIDE_LIMIT: String(input.payload.limits.maxFrames) }));
  if ((await stat(resultFile)).size > 4 * MB) throw new Error("frames_result_too_large");
  const extraction = JSON.parse(String(await input.read(resultFile, "utf8"))) as {
    frames?: unknown; timing?: Record<string, number>; counts?: Record<string, number>;
  };
  if (!Array.isArray(extraction.frames) || extraction.frames.length > input.payload.limits.maxFrames) throw new Error("invalid_slide_count");
  const startedHashing = performance.now();
  const declared: Array<FrameDeclaration & { path: string }> = [];
  for (const item of extraction.frames) {
    const f = item as Record<string, unknown>;
    if (typeof f.file !== "string" || !/^frame-\d{5}\.jpg$/.test(f.file) || basename(f.file) !== f.file) continue;
    const path = join(framesDir, f.file); const size = (await stat(path).catch(() => null))?.size ?? 0;
    if (size < 1 || size > VIDEO_LIMITS.maxFrameBytes) continue;
    const bytes = await input.read(path);
    const time = clamp(Number(f.time)), start = clamp(Number(f.sceneStart)), end = clamp(Number(f.sceneEnd));
    const around = input.segments.filter(s => s.end >= time - VIDEO_LIMITS.contextSeconds && s.start <= time + VIDEO_LIMITS.contextSeconds).map(s => s.text).join(" ").slice(0, 1000);
    declared.push({ index: declared.length, timeSeconds: time, sceneStart: start, sceneEnd: Math.max(start, end), ocr: String(f.ocr ?? "").replace(/\s+/g, " ").trim().slice(0, 1200), audioContext: around,
      ...(f.occurrences !== undefined ? { occurrences: readSlideOccurrences(f.occurrences, time) } : {}),
      selection: /^[a-z][a-z0-9-]{0,39}$/.test(String(f.selection)) ? String(f.selection) : "settled-visual-change", sha256: createHash("sha256").update(bytes).digest("hex"), byteSize: size, path });
  }
  const hashingSeconds = (performance.now() - startedHashing) / 1000;
  const startedUpload = performance.now();
  // Bound both bytes sent and concurrency. Keep retry batches stable.
  for (let i = 0; i < declared.length;) {
    if (signal.aborted) throw new Error("aborted");
    const batchStart = i;
    const batch: typeof declared = [];
    let bytes = 0;
    while (i < declared.length && batch.length < VIDEO_LIMITS.framesPerCall) {
      const next = declared[i];
      const size = Buffer.byteLength(JSON.stringify(next));
      if (batch.length && bytes + size > 100_000) break;
      batch.push(next);
      bytes += size;
      i++;
    }
    input.report("slides_save", (batchStart / declared.length) * 100, `Saving slides (${i} of ${declared.length}) · ${detail}`);
    // One flaky request must not throw away a whole pass: each batch is retried (reserve and verify are idempotent; verified frames are skipped).
    for (let attempt = 1; ; attempt++) {
      try {
        const plan = await input.api.reserve(input.lease, batch.map(({ path: _path, ...rest }) => rest));
        const pending = plan.filter(slot => slot.status === "pending");
        for (let offset = 0; offset < pending.length; offset += 4) {
          const uploads = await Promise.allSettled(pending.slice(offset, offset + 4).map(async slot => {
            const frame = batch.find(b => b.index === slot.index);
            if (!frame || !slot.uploadUrl) throw new Error("video_upload_refused");
            await input.api.upload(slot.uploadUrl, await input.read(frame.path), signal);
          }));
          for (const upload of uploads) if (upload.status === "rejected") throw upload.reason;
        }
        const checked = await input.api.verify(input.lease, batch.map(b => b.index));
        if (checked.missing > 0) throw new Error("frames_unverified");
        break;
      } catch (error) {
        if (signal.aborted || attempt >= 3) throw error;
        input.log?.({ event: "video_slides_batch_retry", batchStart, attempt, detail: error instanceof Error ? error.message.slice(0, 160) : "failed" });
        await input.sleep(2000 * attempt);
      }
    }
  }
  input.log?.({ event: "video_slides_timing", jobId: input.lease.jobId, media: detail,
    ...extraction.timing, ...extraction.counts, saved: declared.length, hashingSeconds, uploadSeconds: (performance.now() - startedUpload) / 1000 });
  return declared.length;
}
const clamp = (n: number) => Number.isFinite(n) ? Math.min(Math.max(n, 0), VIDEO_LIMITS.maxSeconds + 100) : 0;
