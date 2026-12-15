import { conversationLearningScope, conversationThreadRead } from "./knowledge-conversation-learning-policy";
import { codeConversationEvidence } from "./knowledge-code-conversations";
import { codeResult, readCodeTarget } from "./knowledge-code-policy";
import { CONVERSATION_AGENT_LABELS, conversationPositions, conversationProgress, conversationResult, type ConversationTurn } from "./knowledge-conversations-policy";
import { Prisma } from "@prisma/client";
import { readProfileYoutubeConnection } from "../google/profile-youtube-credentials";
import { StudioDbError, type StudioDb } from "./db";
import type { KnowledgeWatch } from "./knowledge-base";
import { MAX_WATCH_ITEMS, readConversationTarget, readRepositoryTarget, watchDiffHint, watchFingerprint } from "./knowledge-watches-policy";
import { repositoryWatchPathMatches } from "./knowledge-watches-repository";
import { repositoryWatchResult } from "./knowledge-watches-repository-result";
import { collectWatchFeed, collectWatchPage, collectWatchSection, createWatchWebClient, watchPageScope, type WatchWebEvidence } from "./knowledge-watches-web";
import { fetchLibraryImportMetadata, libraryImportTarget } from "./library-import-metadata";
import { authorizeEstioSchedule, currentEstioScheduleAuthority } from "./schedule-authority";
import { StudioJobError, type StudioJobHandler } from "./worker/handlers";
import { discoverScheduledYoutube } from "./worker/youtube-discovery";

interface WatchState {
  app: "estio" | "substo";
  actor: string;
  items?: Record<string, string>;
  cursor?: string;
  frontier?: unknown[];
  threadPositions?: unknown;
  threadRead?: unknown;
  videos?: string[];
  order?: string[];
  quickTest?: boolean;
}
interface ActiveWatch extends KnowledgeWatch { target: KnowledgeWatch["target"] & { _watch: WatchState } }
interface SavedEvidence { id: string; version: number }
interface CompanionJob { id: string; status: string; last_error_code?: string; result: { outcome?: string }; payload?: { conversationAgent?: boolean } }

const unavailable = (message: string) => new StudioJobError("knowledge_watch_collection", message, false);
const conversationStops = {
  knowledge_exchange_too_large: "The next whole exchange exceeds the conversation reader’s allowance. The saved position did not advance.",
  knowledge_context_limit: "The comparison ran out of context before it could finish this conversation batch. The saved position did not advance.",
};
function conversationStop(code: string | null | undefined) {
  if (code === "knowledge_context_limit" || code === "knowledge_exchange_too_large") {
    return new StudioJobError(code, conversationStops[code], false);
  }
}
const YOUTUBE_VIDEO = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export function createKnowledgeWatchHandler(db: StudioDb, deps = {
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
    const finish = (fingerprint: string | null, error: string | null, cursor?: string, frontier?: unknown[]) =>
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
      const recoverableTextWatch = ["web_page", "web_section", "rss", "youtube_comments"].includes(watch.source_type);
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
      let waitingForReader = false;
      const queue = async (recordId: string, allowDeferred = false) => {
        context.signal.throwIfAborted();
        const started = await call<string | null>("studio_offer_knowledge_watch_intake", { p_source: recordId });
        if (started) return true;
        if (allowDeferred) {
          waitingForReader = true;
          return false;
        }
        if (job.attempts < job.max_attempts) throw new StudioJobError("knowledge_watch_wait", "Waiting for your Mac to read earlier updates.", true, 300);
        throw unavailable("Your paired Mac is not ready to read this update. The next check will retry.");
      };
      const intake = async (key: string, id: string, fingerprint: string) => {
        if (!await queue(id, recoverableTextWatch)) return;
        // This is a discovery checkpoint. SQL records the read outcome when the learning lease commits.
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
          SELECT content AS text,meta#>'{importEvidence,diff}' AS diff,
            meta#>>'{knowledgeWatch,fingerprint}' AS fingerprint
          FROM studio.studio_knowledge_excerpts x
          JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(x.location_id,${watch.id}::uuid)
          WHERE x.location_id=${job.location_id}
            AND CASE WHEN x.meta->'knowledgeWatch' ? 'targetHash'
              THEN x.meta#>>'{knowledgeWatch,targetHash}'=md5((w.target-'_watch')::text)
              ELSE (w.target#>'{_watch,items}')->>(x.meta#>>'{knowledgeWatch,key}')=x.meta#>>'{knowledgeWatch,fingerprint}'
            END
            AND x.meta#>>'{knowledgeWatch,id}'=${watch.id} AND meta#>>'{knowledgeWatch,key}'=${evidence.key}
          ORDER BY x.created_at DESC,x.id LIMIT 1`);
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
        if (device.status !== "succeeded") {
          const stop = watch.source_type === "agent_conversations" ? conversationStop(device.last_error_code) : undefined;
          throw stop ?? unavailable("The paired Mac did not finish collecting this source.");
        }
        return device;
      };

      if (recoverableTextWatch) {
        const unread = await call<string[] | null>("studio_pending_knowledge_watch_intake");
        if (!unread) return { obsolete: true };
        for (const id of unread) {
          if (!await queue(id, true)) break;
        }
      }

      let pending = false;
      let partialError: string | null = null;
      let cursor: string | undefined;
      let frontier: unknown[] | undefined;
      if (watch.source_type === "youtube_channel") {
        const discovery = await call<CompanionJob | null>("studio_knowledge_watch_discovery");
        if (!discovery) return { obsolete: true };
        pending = discovery.status === "queued" || discovery.status === "running";
        if (!pending) {
          if (discovery.status !== "succeeded") throw unavailable("YouTube discovery couldn’t finish. Check the authorizing account’s YouTube connection.");
          const links = await db.one<{ ids: string[]; cursor: string | null }>(Prisma.sql`
            SELECT ARRAY(SELECT x->>'videoId' FROM jsonb_array_elements(result->'links') x ORDER BY x->>'videoId') AS ids, result->>'nextWatchPage' AS cursor
            FROM studio.studio_youtube_schedule_runs WHERE location_id=${job.location_id} AND job_id=${discovery.id}::uuid`);
          return await finish(watchFingerprint(JSON.stringify(links?.ids ?? [])), null, links?.cursor ?? undefined) as Record<string, unknown>;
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
            SELECT c.data FROM studio.studio_source_details_comments c
            JOIN studio.studio_jobs j ON j.id=c.job_id
            WHERE (j.location_id,j.id)=(${job.location_id},${device.id}::uuid)
              AND c.data->>'parentId' IS NULL
            ORDER BY COALESCE((c.data->>'likes')::bigint,0) DESC,c.item_key LIMIT 25`);
          const text = rows.map(({ data }) => `${data.author || "YouTube commenter"}: ${data.text}`)
            .sort().join("\n\n").slice(0, 40_000);
          if (!text && device.result?.outcome !== "reached_end") partialError = "The Mac could not read comments for one or more videos.";
          if (text) await saveText({ key: id, title: `Top YouTube comments · ${id}`, url: YOUTUBE_VIDEO(id), text }, { videoId: id, commentIds: rows.map(row => row.data.id) });
        }
      } else if (watch.source_type === "code_changes") {
        const device = await companion(null, null);
        if (!device) pending = true;
        else {
          const result = codeResult.parse(device.result);
          const target = readCodeTarget(watch.target);
          if (result.ref !== target.ref || !await call<boolean>("studio_record_knowledge_code_batch", { p_device_job: device.id })) {
            throw unavailable("The tracked branch or source changed while it was being checked.");
          }
          for (const feature of result.features) {
            const context = await codeConversationEvidence(db, job.location_id, watch.subject_id, target, feature.history);
            const digest = context ? `${feature.digest.slice(0, 7500)}\n\n${context.text}` : feature.digest;
            const key = `code:${feature.key}:${result.commit}`;
            const record = await save({ key, title: feature.title, url: "", text: digest }, feature.fingerprint, {
              platform: "other", format: "post", description: digest,
              importEvidence: { method: "knowledge_watch", sourceType: "code_changes",
                code: { key: feature.key, commit: result.commit, committedAt: result.committedAt, anchors: feature.files, conversationLinks: context?.links } },
            });
            await queue(record.id);
          }
          if (!state.quickTest) {
            const positions = { ...(state.frontier?.[0] as Record<string, string> | undefined), ...result.positions };
            for (const key of result.removed) delete positions[key];
            const progress = result.progress && { ...result.progress, startedAt: result.progress.startedAt ?? new Date().toISOString() };
            cursor = result.more ? "more" : result.commit;
            frontier = [positions, progress ?? null, result.more ? state.frontier?.[2] ?? null : result.commit, result.more ? result.commit : null,
              result.more ? state.frontier?.[4] ?? null : { sha: result.commit, date: result.committedAt },
              result.more ? [...(state.frontier?.[3] === result.commit && Array.isArray(state.frontier?.[5]) ? state.frontier[5] : []),
                ...Object.keys(result.positions)] : [], result.more ? result.changeOffset : 0];
          }
        }
      } else if (watch.source_type === "agent_conversations") {
        const device = await companion(null, null);
        if (!device) pending = true;
        else {
          if (device.payload?.conversationAgent !== true) {
            throw unavailable("This coding conversation check requires the Knowledge agent. The saved position did not advance.");
          }
          const result = conversationResult.parse(device.result);
          const target = readConversationTarget(watch.target);
          if (target.agents.includes("t3_code") && result.t3 === "unavailable" && result.resolution?.status !== "matched") {
            throw unavailable("T3 Code could not be read. The saved position did not advance.");
          }
          if ((result.resolution || result.heads?.length) &&
            !await call<boolean>("studio_checkpoint_conversation_learning", { p_collection: device.id })) {
            throw unavailable("The conversation source changed while it was being read.");
          }
          if (watch.target._learning && result.t3 === "unavailable" && result.resolution?.status !== "matched") {
            partialError = "T3 Code could not be read on your paired Mac.";
          }
          const learning = conversationLearningScope.safeParse(watch.target._learning).data;
          const explicit = learning?.kind === "thread";
          const earlier = conversationPositions.parse((explicit ? state.threadPositions : state.frontier?.[0]) ?? {});
          const groups = new Map<string, ConversationTurn[]>();
          for (const turn of result.turns) {
            if (!target.agents.includes(turn.agent)) throw unavailable("The Mac returned a conversation from an agent outside this source.");
            const groupKey = explicit && result.threadRead?.subagents && turn.agent === "t3_code" ? result.turns[0].conversation : turn.conversation;
            const group = groups.get(groupKey) ?? [];
            group.push(turn);
            groups.set(groupKey, group);
          }
          for (const [conversation, turns] of groups) {
            const agent = turns[0].agent;
            const source = CONVERSATION_AGENT_LABELS[agent];
            // A conversation larger than one call is split between exchanges, never inside a message. Later parts say so.
            const continued = earlier[conversation] !== undefined;
            const title = `${source} conversation · ${conversation.slice(0, 8)} · ${turns[0].timestamp.slice(0, 10)}${continued ? " · continued" : ""}`;
            let offset = 0;
            const passages = turns.map(turn => {
              const header = `[${source} · ${turn.conversation.slice(0, 8)} · ${turn.timestamp} · ${turn.role === "user" ? "User" : turn.role === "assistant" ? "Assistant final" : "Tool summary"}]`;
              const entry = `${header}\n${turn.text}`;
              const end = offset + [...entry].length;
              const span = { conversation: turn.conversation, timestamp: turn.timestamp, role: turn.role, start: offset, end, ...(turn.branch ? { branch: turn.branch } : {}) };
              offset = end + 2;
              return { entry, span };
            });
            const text = passages.map(({ entry }) => entry).join("\n\n");
            const fingerprint = watchFingerprint(text);
            const key = `conversation:${conversation}:${fingerprint}`;
            if (known[key] === fingerprint && !state.quickTest) continue;
            const record = await save({ key, title, text, url: "" }, fingerprint, {
              platform: "other", format: "post", description: text,
              importEvidence: { method: "knowledge_watch", sourceType: "agent_conversations", agent, conversation,
                ...(learning?.topicId ? { subjectId: watch.subject_id, topicId: learning.topicId } : {}),
                conversationTurns: passages.map(({ span }) => span),
                conversationReadHead: Object.fromEntries([...new Set(turns.map(turn => turn.conversation))]
                  .map(id => [id, { from: earlier[id] ?? null, through: result.positions[id] ?? null }])) },
            });
            const learningJob = await call<{ id: string; status: string } | null>("studio_queue_knowledge_thread_agent", {
              p_collection: device.id, p_source: record.id,
            });
            if (learningJob && !["queued", "running", "succeeded"].includes(learningJob.status)) {
              const stopped = await db.one<{ last_error_code: string | null }>(Prisma.sql`
                SELECT last_error_code FROM studio.studio_jobs WHERE location_id=${job.location_id}
                  AND id=${learningJob.id}::uuid AND kind='studio.knowledge_agent'
                  AND payload->>'watchId'=${watch.id} AND payload->>'collectionId'=${device.id}`);
              throw conversationStop(stopped?.last_error_code) ??
                unavailable("The Knowledge agent stopped before finishing this conversation. The saved position did not advance.");
            }
            if (learningJob?.status !== "succeeded") {
              pending = true;
              break;
            }
            if (!state.quickTest) await checkpoint(key, fingerprint);
          }
          if (pending) {
            if (job.attempts < job.max_attempts) throw new StudioJobError("knowledge_watch_wait", "Waiting for your Mac to compare this conversation.", true, 90);
            throw unavailable("The Mac did not finish this conversation in time. The next check will retry.");
          }
          // Quick test reads one recent conversation. It keeps the saved evidence but never moves the backfill cursor or positions.
          if (!state.quickTest) {
            const updated = { ...earlier };
            for (const [id, position] of Object.entries(result.positions)) {
              delete updated[id];
              updated[id] = position;
            }
            const saved = conversationProgress.safeParse(state.frontier?.[1]).data;
            const reported = result.progress ?? saved;
            const progress = reported ? { ...reported, startedAt: saved?.startedAt ?? reported.startedAt ?? new Date().toISOString() } : undefined;
            const positions = Object.fromEntries(Object.entries(updated).slice(-2000));
            if (explicit) {
              const previous = conversationThreadRead.safeParse(state.threadRead).data;
              const read = result.threadRead;
              frontier = [positions, read ? { exchanges: (previous?.exchanges ?? 0) + read.exchanges,
                subagents: read.subagents, skipped: (previous?.skipped ?? 0) + read.skipped } : previous ?? null];
            } else {
              frontier = learning?.kind === "topic" ? [positions, progress ?? null, result.matchedThreads ?? []]
                : [positions, ...(progress ? [progress] : [])];
            }
            cursor = result.more ? "more" : "";
          }
          if (target.agents.includes("t3_code") && result.t3 === "unavailable" && !watch.target._learning) {
            partialError = "T3 Code’s conversation database could not be read on the authorizing Mac (its schema may have changed). Claude Code and Codex were still collected.";
          }
        }
      } else if (watch.source_type === "repository_docs") {
        const device = await companion(null, null);
        if (!device) pending = true;
        else {
          const result = repositoryWatchResult.parse(device.result);
          const target = readRepositoryTarget(watch.target);
          for (const file of result.repositoryFiles) {
            if (!repositoryWatchPathMatches(file.path, target.includeGlobs)) throw unavailable("The Mac returned a file outside the watch’s include globs.");
            await saveText({ key: file.path, title: file.path, url: "", text: file.text }, { sourceType: "repository_docs", unverifiedByCode: true, path: file.path, gitLog: result.history });
          }
          cursor = result.cursor ?? "";
        }
      } else {
        const web = deps.web(context.signal);
        if (watch.source_type === "web_page") await collectWatchPage(web, url!, saveText, watchPageScope(url!));
        if (watch.source_type === "rss") {
          const feed = await collectWatchFeed(web, url!, known, state.cursor, (state.frontier ?? []) as string[], saveText);
          cursor = feed.cursor;
          frontier = feed.frontier;
          if (feed.failed) partialError = "Some feed items couldn’t be read.";
        }
        if (watch.source_type === "web_section") {
          const section = await collectWatchSection(web, url!, String(watch.target.includePathPrefix), known, state.cursor, (state.frontier ?? []) as string[], saveText);
          cursor = section.cursor;
          frontier = section.frontier;
          if (section.failed) partialError = "Some pages in this section couldn’t be read.";
        }
      }
      if (pending && job.attempts < job.max_attempts) throw new StudioJobError("knowledge_watch_wait", "Waiting for source collection.", true, 90);
      if (pending) partialError = "Collection did not finish in time. The next check will retry.";
      if (waitingForReader) {
        if (!cursor && !frontier && job.attempts < job.max_attempts) {
          throw new StudioJobError("knowledge_watch_wait", "Waiting for your Mac to read earlier updates.", true, 300);
        }
        partialError ??= "Your paired Mac is not ready to read this update. The next check will retry.";
        if (!cursor && !frontier) throw unavailable(partialError);
      }
      const fingerprint = watchFingerprint(JSON.stringify(watch.source_type === "code_changes" ? frontier ?? state.frontier ?? [] : Object.entries(known).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
      return await finish(fingerprint, partialError, cursor, frontier) as Record<string, unknown>;
    } catch (error) {
      if (context.signal.aborted || error instanceof StudioJobError && error.retryable) throw error;
      const code = error instanceof StudioDbError ? error.code : "";
      const needsMac = code === "KW004" || code === "SD001";
      const message = error instanceof StudioJobError ? error.message
        : code === "42501" ? "The account that configured this source no longer has access."
        : code === "KW005" ? "Connect YouTube in the configuring account’s profile."
        : code === "KW001" ? "This channel is no longer approved in the Location."
        : code === "KW003" ? "A Library record for this source is archived."
        : code === "KW010" ? "The Knowledge agent is disabled for this Location."
        : needsMac ? "A ready paired Mac is required to collect this source."
        : "The source couldn’t be checked. Studio will retry automatically.";
      await finish(null, message);
      if (needsMac) throw new StudioJobError("knowledge_watch_mac_unavailable", message, false);
      if (error instanceof StudioJobError && conversationStop(error.code)) throw error;
      throw unavailable(message);
    }
  };
}
