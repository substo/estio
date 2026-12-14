import { Prisma } from "@prisma/client";
import type { StudioDb } from "../db";
import { StudioDbError } from "../db";
import { authorizeEstioSchedule, type ScheduleRest } from "../schedule-authority";
import { readProfileYoutubeAccess } from "../../google/profile-youtube-credentials";
import { createYoutubeApi, YoutubeError } from "../../google/youtube-api";
import { StudioJobError, type StudioJobHandler } from "./handlers";
import { enqueueDiscoveredVideos } from "../video-discovery";
export interface YoutubeDiscoveryContext {
  outcome: "ready"; brand: "estio" | "substo"; userId: string; connectionVersion: string;
  source: "approved_channel" | "search" | "subscription"; channelId: string; query: string;
}
type DiscoveryInput = Omit<YoutubeDiscoveryContext, "brand"> & { app: YoutubeDiscoveryContext["brand"] };
type WatchPage = { videos: string[]; nextWatchPage: string };

export interface YoutubeDiscoveryDeps {
  db: StudioDb;
  authorize(locationId: string, userId: string): Promise<boolean>;
  discover(context: YoutubeDiscoveryContext): Promise<string[]>;
  discoverWatch?(context: YoutubeDiscoveryContext, cursor: string): Promise<WatchPage>;
  /** After the result is saved. Defaults to Mac transcription gating/suggestions; a failure retries the job (the saved result is reused). */
  videos?(db: StudioDb, fence: { location: string; run: string; job: string; worker: string; lease: string }): Promise<unknown>;
}
export function createYoutubeDiscoveryHandler(deps: YoutubeDiscoveryDeps): StudioJobHandler {
  return async (job, context) => {
    const id = String(job.payload.discoveryRunId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new StudioJobError("invalid_job_payload", "This discovery job is invalid.", false);
    const [run] = await deps.db.rows<{ result: Record<string, unknown> | null; actor_app: string; created_by_clerk_user_id: string }>(Prisma.sql`select result,actor_app,created_by_clerk_user_id from studio.studio_youtube_schedule_runs t where location_id = ${job.location_id} and id = ${id}::uuid and job_id = ${job.id}::uuid limit 1`);
    if (!run) throw new StudioJobError("discovery_missing", "This discovery run is unavailable.", false);
    const watched = typeof job.payload.knowledgeWatchId === "string";
    const afterSaved = async () => {
      // The result is durable before the gated Mac transcription or suggestion is offered.
      active();
      try {
        const fence = { location: job.location_id, run: id, job: job.id, worker: context.workerId, lease: job.lease_token };
        if (deps.videos) await deps.videos(deps.db, fence);
        else {
          const { videos } = await enqueueDiscoveredVideos(deps.db, fence);
          await deps.db.call("studio_attach_youtube_knowledge_intake", {
            p_location: fence.location, p_run: fence.run, p_job: fence.job, p_worker: fence.worker, p_lease: fence.lease, p_videos: videos,
          });
        }
      }
      catch (error) {
        if (error instanceof StudioDbError && error.code === "42501") {
          if (watched) throw error;
          return;
        }
        throw new StudioJobError("video_enqueue_unavailable", "Saved discovery; Mac transcription queueing will retry.", true, 300);
      }
    };
    const fence = { p_location: job.location_id, p_run: id, p_job: job.id, p_worker: context.workerId, p_lease: job.lease_token };
    const rpc = <T>(name: string, body: Record<string, unknown> = {}) => deps.db.call<T>(name, { ...fence, ...body });
    const active = () => { if (context.signal.aborted) throw new StudioJobError("worker_lease_lost", "The worker lost its lease.", true); };
    let stop: string | null = null;
    async function authority() {
      active();
      if (run!.actor_app === "estio" && !await deps.authorize(job.location_id, run!.created_by_clerk_user_id)) {
        stop = "authority_revoked"; throw new StudioJobError("discovery_authority_revoked", "Discovery authorization no longer has workspace access.", false);
      }
    }
    try {
      await authority();
      if (run.result) { await afterSaved(); return { discoveryRunId: id, alreadySaved: true }; }
      const input = await rpc<DiscoveryInput | { outcome: "saved"; result: unknown } | { outcome: "quota" }>("studio_begin_youtube_discovery");
      if (input.outcome === "saved") { await afterSaved(); return { discoveryRunId: id, alreadySaved: true }; }
      if (input.outcome === "quota") throw new StudioJobError("discovery_daily_limit", "This workspace reached its daily discovery limit.", true, 3600);
      active();
      const { app, ...source } = input;
      const discovery = { ...source, brand: app };
      const page = watched && deps.discoverWatch
        ? await deps.discoverWatch(discovery, String(job.payload.watchPage ?? ""))
        : undefined;
      const videos = page?.videos ?? await deps.discover(discovery);
      if (videos.length > 10 || new Set(videos).size !== videos.length || videos.some(v => !/^[A-Za-z0-9_-]{11}$/.test(v))) throw new Error("Invalid discovery result");
      await authority(); active();
      if (page) await rpc("studio_finish_knowledge_watch_discovery", { p_videos: videos, p_next_page: page.nextWatchPage });
      else await rpc("studio_finish_youtube_discovery", { p_videos: videos });
      await afterSaved();
      return { discoveryRunId: id };
    } catch (error) {
      if (error instanceof YoutubeError && ["google_reconnect", "youtube_not_connected", "profile_key_unavailable"].includes(error.code)) stop = "profile_grant_changed";
      if (error instanceof YoutubeError && ["not_subscribed", "youtube_channel_missing"].includes(error.code)) stop = "source_unavailable";
      if (stop && !context.signal.aborted) await rpc("studio_stop_youtube_discovery", { p_reason: stop }).catch(() => {});
      if (error instanceof StudioDbError && error.code === "42501") throw new StudioJobError("discovery_authorization_changed", "Profile grant, channel approval or schedule consent changed. Reauthorize discovery.", false);
      if (error instanceof YoutubeError) throw new StudioJobError(stop ? "discovery_authorization_changed" : "youtube_unavailable", stop ? "Reconnect your profile or review the selected source, then reauthorize discovery." : "YouTube is unavailable or quota-limited. This bounded read can retry.", !stop);
      throw error;
    }
  };
}
export async function discoverScheduledYoutube(input: YoutubeDiscoveryContext, db: StudioDb, fetcher: typeof fetch = fetch) {
  const grant = await readProfileYoutubeAccess(db, { brand: input.brand, userId: input.userId }, input.connectionVersion, fetcher);
  const api = createYoutubeApi({ accessToken: grant.token }, fetcher);
  if (input.source === "subscription") {
    const subscribed = await api.subscriptions("", input.channelId);
    if (!subscribed.channels.some(channel => channel.id === input.channelId)) throw new YoutubeError("not_subscribed", "This channel is no longer subscribed.");
  }
  const result = input.source === "search" ? await api.search(input.query) : await api.channelVideos(input.channelId);
  return [...new Set(result.videos.map(video => video.id))].slice(0, 10);
}
export async function discoverWatchedYoutube(input: YoutubeDiscoveryContext, cursor: string, db: StudioDb, fetcher: typeof fetch = fetch) {
  const grant = await readProfileYoutubeAccess(db, { brand: input.brand, userId: input.userId }, input.connectionVersion, fetcher);
  const api = createYoutubeApi({ accessToken: grant.token }, fetcher);
  const head = await api.channelVideos(input.channelId, "", 5);
  const next = cursor || head.nextPageToken;
  let older: Awaited<ReturnType<typeof api.channelVideos>> | undefined;
  if (next) {
    try { older = await api.channelVideos(input.channelId, next, 5); }
    catch (error) {
      // A stale position can be invalidated when the uploads playlist changes.
      if (!(cursor && error instanceof YoutubeError && error.code === "youtube_page_token_invalid")) throw error;
    }
  }
  return {
    videos: [...new Set([...head.videos, ...(older?.videos ?? [])].map(video => video.id))].slice(0, 10),
    nextWatchPage: older?.nextPageToken ?? "",
  };
}

export function productionYoutubeDiscoveryDeps(db: StudioDb): YoutubeDiscoveryDeps {
  return { db, authorize: (locationId, userId) => authorizeEstioSchedule(db, locationId, userId),
    discover: input => discoverScheduledYoutube(input, db),
    discoverWatch: (input, cursor) => discoverWatchedYoutube(input, cursor, db) };
}
