import { chromium } from "playwright";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { readSourceDetailsCount, readSourceDetailsMeta, readSourceDetailsRows, SOURCE_DETAILS_BATCH, SOURCE_DETAILS_LIMIT, type SourceDetailsBatch, type SourceDetailsMetadata, type SourceDetailsRow } from "../source-details-policy";
import { canonicalYoutubeVideo } from "../video-transcription-policy";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { commentsFailureReason, parseYoutubeSourceComments, parseYoutubeSourceMeta, youtubeSourceMetadataTemplate } from "../youtube-source-meta";
import type { DeviceCredentials } from "./config";
import { deviceCall, deviceFailureDetails } from "./http-queue";
import { CompanionProcessError, runNativeProcess, type ProcessRunner } from "./process";
import type { VideoLease } from "./video-api";
import { baseYtDlp, classifyYtDlpFailure, type createYoutubePacing } from "./video-transcribe";
import type { VideoTools } from "./video-tools";
import { collectYoutubeComments } from "./youtube-comments";
import { classifyBrowserError } from "./youtube-search";

type Collection = Pick<Awaited<ReturnType<typeof collectYoutubeComments>>,
  "status" | "reason" | "unresolved_reply_threads" | "reportedCommentCount">;
export function createSourceDetailsHandler(deps: {
  tools: () => Promise<VideoTools>;
  chrome: () => Promise<string | null>;
  enabled: () => boolean;
  pacing: ReturnType<typeof createYoutubePacing>;
  save: (lease: VideoLease, batch: SourceDetailsBatch) => Promise<boolean>;
  log?: (event: Record<string, unknown>) => void;
  run?: ProcessRunner;
  collect?: typeof collectInChrome;
}): StudioJobHandler {
  return async (job, context) => {
    const commentsOnly = job.payload.mode === "comments";
    const action = commentsOnly ? "Fetch comments" : "Fetch details";
    const video = canonicalYoutubeVideo(job.payload.url);
    if (!video || video.url !== job.payload.url) throw new StudioJobError("invalid_job_payload", "This YouTube source is invalid.", false);
    if (!deps.enabled()) throw new StudioJobError("local_policy", "Mac processing is paused. Try again once it resumes.", false);
    const tools = await deps.tools();
    const chrome = await deps.chrome();
    if (!tools.paths.ytDlp || !chrome) throw new StudioJobError("source_details_tools", `${action} needs Chrome and yt-dlp on your paired Mac.`, false);

    const session = { counted: false };
    const signal = context.signal;
    const lease = { jobId: job.id, workerId: context.workerId, leaseToken: job.lease_token };
    const report = (event: string, fields: Record<string, unknown>) => deps.log?.({ event, jobId: job.id, ...fields });
    const save = async (batch: SourceDetailsBatch) => {
      const batchKind = batch.rows ? "rows" : batch.meta ? "metadata" : "outcome";
      // Saves are fenced by the lease and idempotent by YouTube ID, including lost responses.
      for (let attempt = 1; ; attempt++) {
        signal.throwIfAborted();
        const accepted = await deps.save(lease, batch).catch(error => {
          const failure = deviceFailureDetails(error);
          const retry = attempt < 3 && (failure.kind === "timeout" || failure.kind === "transport" ||
            (failure.status !== undefined && [502, 503, 504].includes(failure.status)));
          report("source_details_batch_error", { attempt, batchKind, rows: batch.rows?.length, retry, ...failure });
          if (retry) return null;
          throw new StudioJobError("source_details_save_failed", "Studio could not save the latest batch. Earlier saved details and comments are still available.", false);
        });
        if (accepted === null) {
          await delay(1000 * attempt, undefined, { signal });
          continue;
        }
        if (!accepted) throw new StudioJobError("worker_lease_lost", "Your Mac lost the job lease.", false);
        report("source_details_batch_saved", { batchKind, rows: batch.rows?.length });
        return;
      }
    };
    const stopForLimit = (kind: "rate_limited" | "bot_check") => {
      deps.pacing.block(kind);
      return new StudioJobError("source_details_limited", "YouTube limited access from your Mac. Try again in 30 minutes. Any saved details and comments are still available.", false);
    };

    const paced = async <T>(run: () => Promise<T>) => {
      try {
        return await deps.pacing.pace(() => {
          signal.throwIfAborted();
          return run();
        }, session);
      } catch (error) {
        if (error instanceof StudioJobError && (error.code === "video_paced" || error.code === "video_rate_limited")) {
          throw new StudioJobError(error.code, `YouTube is on a cooldown for this Mac. Try ${action} again in about ${Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60))} minutes.`, false);
        }
        throw error;
      }
    };
    let metadataError: string | undefined;
    let meta: SourceDetailsMetadata | null = null;
    let limitWarning: StudioJobError | undefined;
    if (!commentsOnly) try {
      const { stdout, stderr } = await paced(() => (deps.run ?? runNativeProcess)({
        command: tools.paths.ytDlp!, args: [...baseYtDlp(tools), "--retries", "0", "--extractor-retries", "0", "--skip-download", "--print", youtubeSourceMetadataTemplate, "--", video.url],
        cwd: tmpdir(), signal, timeoutMs: 90_000, maxOutputBytes: 4_194_304,
      }));
      const failure = classifyYtDlpFailure(stderr);
      if (failure === "rate_limited" || failure === "bot_check") limitWarning = stopForLimit(failure);
      const json = JSON.parse(stdout) as Record<string, unknown>;
      meta = readSourceDetailsMeta({ ...parseYoutubeSourceMeta(json), description: json.description, channelUrl: json.channel_url ?? json.uploader_url });
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof StudioJobError) throw error;
      if (error instanceof CompanionProcessError) {
        const failure = classifyYtDlpFailure(error.stderr);
        if (failure === "rate_limited" || failure === "bot_check") throw stopForLimit(failure);
      }
      metadataError = "YouTube did not return video details.";
    }

    if (meta) await save({ meta });
    if (limitWarning) throw limitWarning;
    const sentIds = new Set<string>();
    const publish = async (rows: SourceDetailsRow[]) => {
      const newRows: SourceDetailsRow[] = [];
      for (const row of rows) {
        if (sentIds.has(row.id)) continue;
        if (sentIds.size >= SOURCE_DETAILS_LIMIT) break;
        sentIds.add(row.id);
        newRows.push(row);
      }
      if (newRows.length) await save({ rows: newRows });
    };
    const collectChrome = async (): Promise<Collection> => {
      const result = await paced(() => (deps.collect ?? collectInChrome)(chrome, video, signal, publish, stopForLimit, commentsOnly,
        reason => report("source_details_chrome_failed", { reason }))).catch(error => {
        if (!commentsOnly || !(error instanceof StudioJobError) || error.code !== "source_details_browser") throw error;
        return { status: "unavailable" as const, reason: error.message, unresolved_reply_threads: 0 };
      });
      report("source_details_collected", { collector: "chrome", outcome: result.status, rowsSent: sentIds.size, unresolvedReplyThreads: result.unresolved_reply_threads });
      return result;
    };
    let result: Collection;
    let reportedCommentCount: number | null = null;
    if (commentsOnly) {
      // Both collectors use one paced session. Chrome runs only when the bounded extraction is incomplete.
      const extracted = await paced(async () => {
        try {
          return await collectWithYtDlp(deps.run ?? runNativeProcess, tools, video.url, signal, stopForLimit);
        } catch (error) {
          signal.throwIfAborted();
          if (error instanceof StudioJobError) throw error;
          const failure = error instanceof CompanionProcessError ? classifyYtDlpFailure(error.stderr) : "unknown";
          if (failure === "rate_limited" || failure === "bot_check") throw stopForLimit(failure);
          report("source_details_extractor_failed", { reason: failure });
          return null;
        }
      });
      reportedCommentCount = extracted?.expected ?? null;
      const extractedRows = extracted?.rows ?? [];
      for (let offset = 0; offset < extractedRows.length; offset += SOURCE_DETAILS_BATCH) {
        await publish(extractedRows.slice(offset, offset + SOURCE_DETAILS_BATCH));
      }
      const complete = extracted?.confirmedEmpty || (sentIds.size > 0 && sentIds.size < SOURCE_DETAILS_LIMIT &&
        reportedCommentCount !== null && sentIds.size === reportedCommentCount && extracted?.clean);
      report("source_details_collected", { collector: "yt_dlp", outcome: complete ? "reached_end" : sentIds.size ? "limited" : "unavailable", rowsSent: sentIds.size });
      if (complete) {
        result = { status: "reached_end", unresolved_reply_threads: 0,
          ...(extracted?.confirmedEmpty ? { reason: extracted.emptyReason } : {}) };
      } else {
        const browser = sentIds.size < SOURCE_DETAILS_LIMIT ? await collectChrome() : null;
        if (browser?.reportedCommentCount != null) {
          reportedCommentCount = Math.max(browser.reportedCommentCount, reportedCommentCount ?? 0);
        }
        const browserComplete = browser?.status === "reached_end" && browser.reportedCommentCount != null &&
          browser.reportedCommentCount === reportedCommentCount && sentIds.size >= browser.reportedCommentCount;
        result = browserComplete ? browser : {
          status: sentIds.size ? "limited" : "unavailable",
          unresolved_reply_threads: browser?.unresolved_reply_threads ?? 0,
          reason: sentIds.size
            ? "YouTube returned only part of the comments. Earlier saved comments are still available."
            : extracted?.emptyReason ?? browser?.reason ?? "YouTube did not return comments. Try again.",
        };
      }
    } else {
      result = meta?.commentCount === 0
        ? { status: "reached_end", reason: "YouTube reports no comments for this video.", unresolved_reply_threads: 0 }
        : await collectChrome();
      reportedCommentCount = result.reportedCommentCount ?? null;
    }
    const reason = [metadataError, result.reason].filter(Boolean).join(" ").slice(0, 300);
    await save({ outcome: metadataError && result.status === "reached_end" ? "interrupted" : result.status,
      ...(reason ? { reason } : {}), unresolved: result.unresolved_reply_threads,
      ...(reportedCommentCount === null ? {} : { reportedCommentCount }) });
    if (commentsOnly && result.status === "unavailable" && !sentIds.size) {
      throw new StudioJobError("source_comments_unavailable", reason || "YouTube did not return comments. Try again.", false);
    }
    return { sourceDetailsDone: true };
  };
}

async function collectWithYtDlp(run: ProcessRunner, tools: VideoTools, url: string, signal: AbortSignal,
  stopForLimit: (kind: "rate_limited" | "bot_check") => StudioJobError) {
  const { stdout, stderr } = await run({
    command: tools.paths.ytDlp!,
    args: [...baseYtDlp(tools, null, [`comment_sort=new;max_comments=${SOURCE_DETAILS_LIMIT},${SOURCE_DETAILS_LIMIT},${SOURCE_DETAILS_LIMIT},50`]),
      "--retries", "0", "--extractor-retries", "0", "--skip-download", "--write-comments", "--no-quiet", "--print",
      "%(.{comments,comment_count})j", "--", url],
    cwd: tmpdir(), signal, timeoutMs: 90_000, maxOutputBytes: 4_194_304,
  });
  const failure = classifyYtDlpFailure(stderr);
  if (failure === "rate_limited" || failure === "bot_check") throw stopForLimit(failure);
  // yt-dlp's JSON comment_count counts extracted rows. Its progress line describes YouTube's total.
  const lines = stdout.trim().split(/\r?\n/);
  const data = JSON.parse(lines.find(line => line.startsWith("{")) ?? "") as Record<string, unknown>;
  const rows = parseYoutubeSourceComments(data.comments, SOURCE_DETAILS_LIMIT).flatMap(comment => comment.id
    ? readSourceDetailsRows([{ ...comment, parentId: comment.parentId ?? null }]) ?? [] : []);
  const advertised = stdout.match(/^\[youtube\] Downloading ~(\d+) comments[ \t]*$/m);
  const expected = advertised ? readSourceDetailsCount(Number(advertised[1])) : null;
  // An explicit zero with an empty list is different from a missing list or a failed extraction.
  const clean = Array.isArray(data.comments) && !/\b(?:WARNING|ERROR):.*\b(?:comments?|repl(?:y|ies))\b/i.test(stderr);
  const confirmedEmpty = clean && expected === 0 && data.comment_count === 0 && rows.length === 0;
  return { rows, expected, clean, confirmedEmpty, emptyReason: commentsFailureReason(stderr, confirmedEmpty ? 0 : null) };
}

async function collectInChrome(
  executablePath: string, video: { url: string; videoId: string }, signal: AbortSignal,
  rows: NonNullable<Parameters<typeof collectYoutubeComments>[5]>["rows"],
  stopForLimit: (kind: "rate_limited" | "bot_check") => StudioJobError, preferNewest: boolean,
  reportError: (reason: ReturnType<typeof classifyBrowserError>) => void,
): Promise<Collection> {
  // Use a temporary browser context. The saved YouTube profile remains available for related-video search.
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 20_000 }).catch(() => {
    throw new StudioJobError("source_details_browser", "Chrome could not start on your Mac. Try again.", false);
  });
  const timeout = AbortSignal.timeout(8 * 60_000);
  const controller = new AbortController();
  const combined = AbortSignal.any([timeout, signal, controller.signal]);
  const close = () => { void browser.close().catch(() => undefined); };
  combined.addEventListener("abort", close, { once: true });
  let limitError: StudioJobError | undefined;
  try {
    combined.throwIfAborted();
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 900 } });
    await page.route(/^https:\/\/(?:[^/]+\.)?googlevideo\.com\//, route => route.abort());
    page.on("response", response => {
      const url = new URL(response.url());
      if (url.hostname === "www.youtube.com" && response.status() === 429 && (url.pathname === "/watch" || url.pathname.startsWith("/youtubei/"))) {
        limitError ??= stopForLimit("rate_limited");
        controller.abort();
      }
    });
    await page.goto(video.url + "&hl=en", { waitUntil: "domcontentloaded", timeout: 25_000 });
    const result = await collectYoutubeComments(page, video.videoId, SOURCE_DETAILS_LIMIT, undefined, preferNewest, { rows, signal: combined });
    if (result.reason?.includes("browser verification")) throw stopForLimit("bot_check");
    return result;
  } catch (error) {
    if (limitError) throw limitError;
    signal.throwIfAborted();
    if (error instanceof StudioJobError) throw error;
    reportError(classifyBrowserError(error));
    if (timeout.aborted) return { status: "limited", reason: "Stopped after 8 minutes. Any saved comments and replies are still available.", unresolved_reply_threads: 0 };
    throw new StudioJobError("source_details_browser", "YouTube’s comments page could not be read. Any saved details and comments are still available.", false);
  } finally {
    combined.removeEventListener("abort", close);
    await browser.close().catch(() => undefined);
  }
}

export const sourceDetailsWriter = (credentials: DeviceCredentials) => (lease: VideoLease, batch: SourceDetailsBatch) =>
  deviceCall(credentials.origin, credentials.token, "source_details_batch", { ...lease, ...batch }, z.boolean());
