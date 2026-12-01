import { Prisma } from "@prisma/client";
import { readProfileYoutubeConnection } from "../google/profile-youtube-credentials";
import { StudioDbError, type StudioDb } from "./db";
import type { KnowledgeWatch } from "./knowledge-base";
import { enqueueKnowledgeWatchIntake } from "./knowledge-watch-intake";
import { MAX_WATCH_ITEMS, readRepositoryTarget, watchDiffHint, watchFingerprint } from "./knowledge-watches-policy";
import { repositoryWatchPathMatches } from "./knowledge-watches-repository";
import { repositoryWatchResult } from "./knowledge-watches-repository-result";
import { collectWatchFeed, collectWatchPage, collectWatchSection, createWatchWebClient, type WatchWebEvidence } from "./knowledge-watches-web";
import { fetchLibraryImportMetadata, libraryImportTarget } from "./library-import-metadata";
import { authorizeEstioSchedule, currentEstioScheduleAuthority } from "./schedule-authority";
import { buildRelevanceContext } from "./video-discovery";
import { DEFAULT_RELEVANCE_THRESHOLDS } from "./video-transcription-policy";
import { StudioJobError, type StudioJobHandler } from "./worker/handlers";
import { discoverScheduledYoutube } from "./worker/youtube-discovery";

interface WatchState {
  app: "estio" | "substo";
  actor: string;
  items?: Record<string, string>;
  cursor?: string;
  frontier?: string[];
  videos?: string[];
  order?: string[];
}
interface ActiveWatch extends KnowledgeWatch { target: KnowledgeWatch["target"] & { _watch: WatchState } }
interface SavedEvidence { id: string; version: number }
interface CompanionJob { id: string; status: string; result: { outcome?: string } }

const unavailable = (message: string) => new StudioJobError("knowledge_watch_collection", message, false);
const YOUTUBE_VIDEO = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export function createKnowledgeWatchHandler(db: StudioDb, deps = {
  intake: enqueueKnowledgeWatchIntake,
  web: createWatchWebClient,
}) : StudioJobHandler {
  return async (job, context) => {
    const fence = {
      p_location: job.location_id, p_watch: job.payload.watchId, p_token: job.payload.token,
      p_worker_lease: job.lease_token,
    };
    const call = <T>(name: string, args = {}) => db.call<T>(name, { ...fence, ...args });
    const check = () => {
      context.signal.throwIfAborted();
      return call<ActiveWatch | null>("studio_begin_knowledge_watch");
    };
    const finish = (fingerprint: string | null, error: string | null, cursor?: string, frontier?: string[]) =>
      call("studio_record_knowledge_watch_check", { p_fingerprint: fingerprint, p_error: error, p_cursor: cursor, p_frontier: frontier });
    try {
      const watch = await check();
      if (!watch) return { obsolete: true };
      const { _watch: state, url, channelId } = watch.target;
      const principal = { brand: state.app, userId: state.actor };
      if (state.app === "estio" && !await authorizeEstioSchedule(db, job.location_id, state.actor, (actor, location) =>
        currentEstioScheduleAuthority(actor, location, "ADMIN"))) {
        throw unavailable("The account that configured this source no longer manages this Location. Edit the source to reauthorize it.");
      }
      const known = { ...state.items };
      const order = new Set(state.order ?? Object.keys(known));
      const save = async (evidence: WatchWebEvidence, fingerprint: string, patch: Record<string, unknown>, youtube = false) => {
        context.signal.throwIfAborted();
        const record = await call<SavedEvidence | null>("studio_save_knowledge_watch_evidence", {
          p_key: evidence.key, p_fingerprint: fingerprint, p_title: evidence.title || "Watched source", p_patch: patch, p_youtube: youtube,
        });
        if (!record) throw unavailable("The source changed while it was being checked.");
        return record;
      };
      const intake = async (key: string, id: string, fingerprint: string) => {
        if (!await check()) throw unavailable("The source changed while it was being checked.");
        await deps.intake({ locationId: job.location_id, recordId: id, subjectId: watch.subject_id, watchId: watch.id, authority: watch.authority });
        await checkpoint(key, fingerprint);
      };
      const checkpoint = async (key: string, fingerprint: string) => {
        context.signal.throwIfAborted();
        const accepted = await call<boolean>("studio_checkpoint_knowledge_watch", { p_key: key, p_fingerprint: fingerprint });
        if (!accepted) throw unavailable("The source changed while it was being checked.");
        known[key] = fingerprint;
        order.delete(key);
        order.add(key);
        if (order.size > MAX_WATCH_ITEMS) {
          const oldest = order.values().next().value!;
          order.delete(oldest);
          delete known[oldest];
        }
      };
      const saveText = async (evidence: WatchWebEvidence, metadata: Record<string, unknown> = {}) => {
        const fingerprint = watchFingerprint(evidence.text);
        if (known[evidence.key] === fingerprint) return;
        const old = await db.one<{ text: string | null; diff: ReturnType<typeof watchDiffHint>; fingerprint: string }>(Prisma.sql`
          SELECT payload->>'description' AS text,payload#>'{importEvidence,diff}' AS diff,
            payload#>>'{knowledgeWatch,fingerprint}' AS fingerprint FROM studio.studio_records
          WHERE location_id=${job.location_id} AND kind='reference'
            AND payload#>>'{knowledgeWatch,id}'=${watch.id} AND payload#>>'{knowledgeWatch,key}'=${evidence.key}
          ORDER BY archived,created_at,id LIMIT 1`);
        const diff = old?.fingerprint === fingerprint ? old.diff : old?.text ? watchDiffHint(old.text, evidence.text) : null;
        const record = await save(evidence, fingerprint, {
          ...(evidence.url ? { url: evidence.url } : {}), platform: "other", format: "post",
          description: evidence.text,
          importEvidence: { method: "knowledge_watch", sourceUrl: evidence.url || null, diff, ...metadata },
        });
        await intake(evidence.key, record.id, fingerprint);
      };
      const channelVideos = async () => {
        if (state.videos) return state.videos;
        const connection = await readProfileYoutubeConnection(db, principal);
        if (!connection) throw unavailable("Connect YouTube in the configuring account’s profile.");
        const videos = await discoverScheduledYoutube({
          outcome: "ready", ...principal, connectionVersion: connection.version,
          source: "approved_channel", channelId: channelId!, query: "",
        }, db);
        if (!await call("studio_pin_knowledge_watch_videos", { p_videos: videos })) throw unavailable("The source changed while it was being checked.");
        return videos;
      };
      const saveVideo = async (id: string) => {
        const videoUrl = YOUTUBE_VIDEO(id);
        const existing = await db.one<SavedEvidence>(Prisma.sql`
          SELECT id,version FROM studio.studio_records WHERE location_id=${job.location_id}
            AND kind='reference' AND NOT archived AND source_url=${videoUrl} ORDER BY created_at,id LIMIT 1`);
        if (existing) return existing;
        const imported = await fetchLibraryImportMetadata(libraryImportTarget(videoUrl, "youtube"));
        return save({ key: id, title: imported.title, url: videoUrl, text: "" }, watchFingerprint(id), imported.payload, true);
      };
      const companion = async (recordId: string | null, videoUrl: string | null) => {
        const device = await call<CompanionJob | null>("studio_knowledge_watch_companion_job", { p_record: recordId, p_url: videoUrl });
        if (!device) throw unavailable("The source changed while it was being checked.");
        if (device.status === "queued" || device.status === "running") return null;
        if (device.status !== "succeeded") throw unavailable("The paired Mac did not finish collecting this source.");
        return device;
      };

      let pending = false;
      let partialError: string | null = null;
      let cursor: string | undefined;
      let frontier: string[] | undefined;
      if (watch.source_type === "youtube_channel") {
        const videos = (await channelVideos()).filter(id => !known[id]);
        const relevance = videos.length ? { thresholds: DEFAULT_RELEVANCE_THRESHOLDS, context: await buildRelevanceContext(db, job.location_id) } : null;
        for (const id of videos) {
          const record = await saveVideo(id);
          const transcription = await call<{ status: string } | null>("studio_knowledge_watch_video", { p_record: record.id, p_context: relevance });
          if (!transcription) throw unavailable("The source changed while it was being checked.");
          if (["queued", "running"].includes(transcription.status)) { pending = true; continue; }
          if (["skipped", "failed", "cancelled"].includes(transcription.status)) {
            partialError = "Video transcription is unavailable. Check your paired Mac and try again.";
            continue;
          }
          if (["ready", "partial"].includes(transcription.status)) await intake(id, record.id, watchFingerprint(id));
          else if (transcription.status !== "suggested") await checkpoint(id, watchFingerprint(id));
          // A suggestion remains eligible if the owner subsequently transcribes this video.
        }
      } else if (watch.source_type === "youtube_comments") {
        const ids = channelId ? (await channelVideos()).slice(0, 3) : [String(watch.target.videoId)];
        for (const id of ids) {
          const source = await saveVideo(id);
          const device = await companion(source.id, YOUTUBE_VIDEO(id));
          if (!device) { pending = true; continue; }
          if (!["reached_end", "limited", "interrupted"].includes(String(device.result?.outcome))) {
            partialError = "The Mac could not read comments for one or more videos.";
            continue;
          }
          const rows = await db.rows<{ data: { id: string; text: string; author: string; likes?: number } }>(Prisma.sql`
            SELECT data FROM studio.studio_source_details_comments WHERE job_id=${device.id}::uuid
              AND data->>'parentId' IS NULL ORDER BY
              COALESCE((data->>'likes')::bigint,0) DESC,item_key LIMIT 25`);
          const text = rows.map(({ data }) => `${data.author || "YouTube commenter"}: ${data.text}`)
            .sort().join("\n\n").slice(0, 40_000);
          if (!text && device.result?.outcome !== "reached_end") partialError = "The Mac could not read comments for one or more videos.";
          if (text) await saveText({ key: id, title: `Top YouTube comments · ${id}`, url: YOUTUBE_VIDEO(id), text }, { videoId: id, commentIds: rows.map(row => row.data.id) });
        }
      } else if (watch.source_type === "repository_docs") {
        const device = await companion(null, null);
        if (!device) pending = true;
        else {
          const result = repositoryWatchResult.parse(device.result);
          const target = readRepositoryTarget(watch.target);
          for (const file of result.repositoryFiles) {
            if (!repositoryWatchPathMatches(file.path, target.includeGlobs)) throw unavailable("The Mac returned a file outside the watch’s include globs.");
            await saveText({ key: file.path, title: file.path, url: "", text: file.text }, { path: file.path, gitLog: result.history });
          }
          cursor = result.cursor ?? "";
        }
      } else {
        const web = deps.web(context.signal);
        const original = new URL(url!);
        // Official evidence must come from the host the owner designated as official.
        const scope = watch.authority === "official" || watch.trust_auto_apply === true ? (link: URL) =>
          link.hostname === original.hostname && (original.protocol === "http:" || link.protocol === "https:") : undefined;
        if (watch.source_type === "web_page") await collectWatchPage(web, url!, saveText, scope);
        if (watch.source_type === "rss" && await collectWatchFeed(web, url!, known, saveText, scope)) {
          partialError = "Some feed items couldn’t be read.";
        }
        if (watch.source_type === "web_section") {
          const section = await collectWatchSection(web, url!, String(watch.target.includePathPrefix), known, state.cursor, state.frontier ?? [], saveText);
          cursor = section.cursor;
          frontier = section.frontier;
          if (section.failed) partialError = "Some pages in this section couldn’t be read.";
        }
      }
      if (pending && job.attempts < job.max_attempts) throw new StudioJobError("knowledge_watch_mac_wait", "Waiting for the paired Mac.", true, 90);
      if (pending) partialError = "The paired Mac did not finish in time. The next check will retry.";
      const fingerprint = watchFingerprint(JSON.stringify(Object.entries(known).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
      return await finish(fingerprint, partialError, cursor, frontier) as Record<string, unknown>;
    } catch (error) {
      if (context.signal.aborted || error instanceof StudioJobError && error.retryable) throw error;
      const code = error instanceof StudioDbError ? error.code : "";
      const message = error instanceof StudioJobError ? error.message
        : code === "42501" ? "The account that configured this source no longer has access."
        : code === "KW001" ? "This channel is no longer approved in the Location."
        : code === "KW003" ? "A Library record for this source is archived."
        : code === "KW004" || code === "SD001" ? "A ready paired Mac is required to collect this source."
        : "The source couldn’t be checked. Studio will retry automatically.";
      await finish(null, message);
      throw unavailable(message);
    }
  };
}
