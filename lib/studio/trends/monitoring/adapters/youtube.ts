/**
 * Studio Trends phase 3: YouTube monitor adapter.
 *
 * - Own channel (`account.read_own_media`, the owner's OAuth token): the uploads playlist (`channels` + `playlistItems` +
 *   `videos`) for discover, `videos` by id for observe. One grant reads every field.
 * - Public channel (`post.read_public_metrics` with the app's API key): the channel's uploads playlist (`UU` + the channel id
 *   without `UC`), one page of at most 50, then `videos.list` in batches of at most 50 ids. Metadata and counts are different
 *   operations with different allowed fields, so the call needs two grants: `grant` is the metrics grant and
 *   `deps.metadataGrant` the `post.read_public_metadata` grant. Observe reads counts only (metadata grant used only for
 *   notified videos that are new to the monitor).
 * - `short` only from a verified `/shorts/` signal passed in `request.shortsVideoIds`; never from duration.
 * - A video the provider does not return (private or deleted) is reported removed.
 * - WebSub notifications: `mergeNotifiedVideoIds` puts notified ids into the request. They are read in the same run, deduped
 *   against the page and the due ids. A notification never writes anything by itself.
 */
import { MonitorAdapterError } from "../errors";
import { classifyYoutubeFormat, precisionFor } from "../classify";
import { isYoutubeChannelId, isYoutubeVideoId } from "../../platforms/youtube";
import type { TrendsConnectorResult } from "../../contract";
import { MAX_DUE_IDS } from "../planner";
import type { MonitorAdapter, MonitorObservation, MonitorPage, MonitorPageRequest } from "../types";
import { assemblePage, checkGrant, checkRequest, cursorOut, emptyPage, guarded, publishedMsOf, readOnce, runContext, withPrecision } from "./shared";

/** Notified ids one discover run reads on top of the playlist page (the page shrinks so a call stays within 50 ids). */
export const MAX_NOTIFIED_IDS = 25;
const OWN_PAGE = 20;
const EXPECTED = ["publishedAt"] as const;

const unique = <T,>(items: readonly T[]): T[] => [...new Set(items)];

/**
 * Merge video ids from WebSub notifications into a request. Pure: it returns a new request.
 * Invalid ids are dropped; ids already due (`dueExternalIds`) or already notified are not added twice; the total ids of one
 * run stay within 50 (`dueExternalIds` first, then the notified ids that fit, and at most `MAX_NOTIFIED_IDS` in discover).
 */
export function mergeNotifiedVideoIds(request: MonitorPageRequest, notified: readonly string[]): MonitorPageRequest {
  const have = new Set([...request.dueExternalIds, ...(request.notifiedVideoIds ?? [])]);
  const merged = [...(request.notifiedVideoIds ?? [])];
  const room = request.mode === "discover" ? MAX_NOTIFIED_IDS : MAX_DUE_IDS - request.dueExternalIds.length;
  for (const id of notified) {
    if (!isYoutubeVideoId(id) || have.has(id)) continue;
    if (merged.length >= Math.max(0, room)) break;
    have.add(id);
    merged.push(id);
  }
  return { ...request, notifiedVideoIds: merged };
}

function mergeResults(parts: readonly TrendsConnectorResult[]): TrendsConnectorResult {
  return {
    grantEvidenceId: parts[0]?.grantEvidenceId ?? "",
    posts: parts.flatMap(p => p.posts),
    observations: parts.flatMap(p => p.observations),
    droppedFields: unique(parts.flatMap(p => p.droppedFields)).sort(),
    nextCursor: parts[0]?.nextCursor ?? null,
  };
}

export const youtubeAdapter: MonitorAdapter = async (grant, request, deps) => {
  checkRequest(request, "youtube");
  const m = request.monitor;
  if (m.accountType !== "youtube_channel") throw new MonitorAdapterError("scope_refused");
  if (deps.insightsGrant !== undefined) throw new MonitorAdapterError("grant_mismatch");
  const own = m.scope === "own_account";
  checkGrant(grant, request, { platform: "youtube", operation: own ? "account.read_own_media" : "post.read_public_metrics", scope: m.scope });
  if (!isYoutubeChannelId(m.externalAccountId)) throw new MonitorAdapterError("missing_input");
  const expectedChannelId = m.externalAccountId;
  if (!own) {
    if (deps.metadataGrant !== undefined) checkGrant(deps.metadataGrant, request, { platform: "youtube", operation: "post.read_public_metadata", scope: "rival_public" });
  }
  const meta = own ? undefined : deps.metadataGrant;
  const observe = request.mode === "observe";
  const shorts = new Set((request.shortsVideoIds ?? []).filter(isYoutubeVideoId));
  const due = request.dueExternalIds.filter(isYoutubeVideoId);
  const notified = unique((request.notifiedVideoIds ?? []).filter(isYoutubeVideoId)).filter(id => !due.includes(id))
    .slice(0, observe ? Math.max(0, MAX_DUE_IDS - due.length) : MAX_NOTIFIED_IDS);
  if (!own && !observe && !meta) throw new MonitorAdapterError("missing_input"); // discovery needs the publication time and URL
  if (observe && due.length === 0 && notified.length === 0) return emptyPage(request, 0);

  const ctx = runContext(request, deps);
  return guarded(request, { platform: "youtube", credential: own ? "connection" : "api_key" }, ctx.counter, async (): Promise<MonitorPage> => {
    const formatOf = (post: { externalId: string | null; fields: Record<string, unknown> }) =>
      classifyYoutubeFormat(post.externalId ?? "", shorts, post.fields.liveBroadcastContent);
    const allowedNames = [...grant.allowedFields, ...(meta?.allowedFields ?? [])];

    // ---- Own channel: one grant reads everything. ----
    if (own) {
      const ids = unique([...due, ...notified]);
      const result = await readOnce(grant, observe ? { videoIds: ids, expectedChannelId }
        : { cursor: request.cursor, limit: OWN_PAGE, additionalVideoIds: notified, expectedChannelId }, ctx);
      const assembled = assemblePage({ platform: "youtube", result, allowedFields: grant.allowedFields, formatOf, expectedFields: EXPECTED, ...(observe ? { keepIds: new Set(ids) } : {}) });
      const publishedMs = publishedMsOf(result.posts);
      return {
        posts: assembled.posts, observations: assembled.observations,
        removedExternalIds: (observe ? ids : notified).filter(id => !assembled.returnedIds.has(id)),
        hiddenCount: assembled.hiddenCount, missingCount: assembled.missingCount, droppedFields: result.droppedFields,
        nextCursor: cursorOut(request, result.nextCursor, publishedMs), calls: ctx.counter.count(),
      };
    }

    // ---- Public channel: metadata (its own grant), then counts (this grant). ----
    const metaParts: TrendsConnectorResult[] = [];
    let providerNext: string | null = null;
    let pageIds: string[] = [];
    if (!observe && meta) {
      const page = await readOnce(meta, { channelId: m.externalAccountId, expectedChannelId, cursor: request.cursor, limit: 50 - notified.length, additionalVideoIds: notified }, ctx);
      providerNext = page.nextCursor;
      pageIds = page.posts.map(p => p.externalId).filter((id): id is string => id !== null);
      metaParts.push(page);
    }
    // Notified videos the page does not already hold. They are new to this run, so they need metadata too.
    const extras = observe && meta ? notified : [];
    if (extras.length && meta) metaParts.push(await readOnce(meta, { videoIds: extras, expectedChannelId }, ctx));
    const metadata = mergeResults(metaParts.length ? metaParts : [{ grantEvidenceId: meta?.evidenceId ?? grant.evidenceId, posts: [], observations: [], droppedFields: [], nextCursor: null }]);

    const countIds = unique(observe ? [...due, ...extras] : [...pageIds, ...extras]).slice(0, MAX_DUE_IDS);
    const counts = countIds.length ? await readOnce(grant, { videoIds: countIds, expectedChannelId }, ctx) : null;
    const countReturned = new Set((counts?.posts ?? []).map(p => p.externalId).filter((id): id is string => id !== null));

    const posts = assemblePage({ platform: "youtube", result: { ...metadata, observations: [] }, allowedFields: meta?.allowedFields ?? [], formatOf, expectedFields: EXPECTED });
    const trackedIds = new Set(posts.posts.map(p => p.externalId as string));
    const observations: MonitorObservation[] = [];
    let hidden = 0;
    for (const o of counts?.observations ?? []) {
      // Counts for a post this page also carries, or for a due post that SQL already tracks.
      if (!trackedIds.has(o.externalPostId) && !(observe && due.includes(o.externalPostId))) continue;
      observations.push({ ...withPrecision(o, "youtube"), precision: precisionFor(o.definition) });
      if (o.state === "hidden") hidden += 1;
    }
    // Asked for but not returned: private or deleted. Reported removed, never a count of zero.
    const asked = observe ? [...due, ...extras] : extras;
    const removed = (observe ? asked : notified).filter(id => !countReturned.has(id));
    const dropped = unique([...metadata.droppedFields, ...(counts?.droppedFields ?? [])]).filter(name => !allowedNames.includes(name)).sort();
    const publishedMs = publishedMsOf(metadata.posts);
    return {
      posts: posts.posts, observations, removedExternalIds: removed, hiddenCount: hidden, missingCount: posts.missingCount, droppedFields: dropped,
      nextCursor: cursorOut(request, providerNext, publishedMs), calls: ctx.counter.count(),
    };
  });
};
