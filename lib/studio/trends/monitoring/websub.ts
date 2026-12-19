/**
 * Studio Trends phase 3: YouTube push notifications (WebSub / PubSubHubbub).
 *
 * A notification only hastens a read: it marks the monitor due and remembers the video id. The webhook does no provider call and
 * writes nothing but the deduplicated notification row (`studio_trends_record_youtube_notification`). Scheduled reconciliation
 * (the normal monitor runs) stays the source of truth, so a missed or forged push can never change what is stored.
 *
 * Webhook (`/api/webhooks/youtube-trends?t=<token>`):
 * - Every request names a subscription by a random token. Studio keeps only the SHA-256 of the token.
 * - GET (the hub's verification) echoes `hub.challenge` only for a known token, mode `subscribe`, the exact topic of that
 *   subscription, an active monitor, a pending or active subscription and a sane lease.
 * - POST checks `X-Hub-Signature` (HMAC of the exact body with the subscription's own secret, constant-time compare), reads at most
 *   256 KiB, and parses the Atom feed with a strict bounded parser (no DOCTYPE, no entities, no processing instructions).
 *
 * Subscribing and renewing are external writes to the hub. They run only when ALL hold: `STUDIO_TRENDS_YOUTUBE_WEBSUB=1`, a public
 * https callback origin in `STUDIO_TRENDS_WEBSUB_ORIGIN`, and an authorized YouTube `monitor.schedule` grant for the monitor's starting
 * admin. The only host ever contacted is pubsubhubbub.appspot.com, through an injected fetcher. Otherwise scheduled reads alone run.
 * Stopping is local: the subscription row is marked revoked, the hub lease ends by itself, and every later push is refused.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { StudioDb } from "../../db";
import { decryptStudioSecret, encryptStudioSecret, type StudioSecretCiphertext } from "../../secrets";
import type { TrendsAuthority } from "../authority";
import { grantRequirements, scheduledGrantRequirements } from "./adapters";
import { authorizeRequirements } from "./gate";
import { parseStoppedProviders } from "./budget";
import { YOUTUBE_TRENDS_WEBHOOK_PATH } from "../../../auth/host-routing-policy";

type Env = Record<string, string | undefined>;

export const WEBSUB_HUB_HOST = "pubsubhubbub.appspot.com";
const HUB_URL = `https://${WEBSUB_HUB_HOST}/subscribe`;
export const WEBHOOK_PATH = YOUTUBE_TRENDS_WEBHOOK_PATH;
export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_ENTRIES = 50;
/** Seconds asked from the hub, and how long before the end a lease is renewed. */
export const LEASE_SECONDS = 5 * 86_400;
export const RENEW_WITHIN_SECONDS = 86_400;

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;
const CHALLENGE = /^[\x21-\x7e]{1,200}$/;

export const youtubeTopicUrl = (channelId: string) => `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channelId}`;
const secretContext = (locationId: string, monitorId: string) => `studio:trends:youtube-websub:${locationId}:${monitorId}:secret`;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// ---- Configuration ------------------------------------------------------------------------------------------------------

export interface WebSubConfig {
  /** The explicit switch: `STUDIO_TRENDS_YOUTUBE_WEBSUB=1`. The webhook and every hub request need it. */
  enabled: boolean;
  /** A clean https origin, or null. Subscribing needs it. */
  callbackOrigin: string | null;
}

export function readWebSubConfig(env: Env = process.env): WebSubConfig {
  const enabled = env.STUDIO_TRENDS_YOUTUBE_WEBSUB === "1";
  let callbackOrigin: string | null = null;
  const raw = env.STUDIO_TRENDS_WEBSUB_ORIGIN?.trim();
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash && url.origin === raw.replace(/\/$/, "")) callbackOrigin = url.origin;
    } catch { /* Not a usable origin: subscribing stays off. */ }
  }
  return { enabled, callbackOrigin };
}

// ---- Atom feed parser (strict, bounded) ---------------------------------------------------------------------------------

export interface FeedEntry {
  videoId: string;
  channelId: string | null;
  /** The entry's `updated` time (or `published`, or the deletion time), ISO, or null. */
  updated: string | null;
  deleted: boolean;
}

export class FeedParseError extends Error { constructor() { super("The feed is not a usable Atom feed."); this.name = "FeedParseError"; } }

const MAX_TAG = 2000;
const MAX_TOKENS = 5000;
const MAX_DEPTH = 12;
const MAX_TEXT = 300;
const frameIsEntry = (name: string) => name === "entry" || name === "at:deleted-entry";

function attribute(tag: string, name: string): string | null {
  const re = new RegExp(`\\s${name}\\s*=\\s*("([^"<]{0,300})"|'([^'<]{0,300})')`);
  const match = re.exec(tag);
  return match ? (match[2] ?? match[3] ?? null) : null;
}

const toIso = (value: string | null): string | null => {
  if (!value) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/**
 * Parse a YouTube push feed. Throws `FeedParseError` for anything outside the small shape this accepts: more than 256 KiB, a DOCTYPE
 * or entity declaration, a processing instruction after the XML declaration, unbalanced tags, too deep or too many tokens, more than
 * 50 entries. Only video ids, channel ids and times are read; nothing from the feed is stored as text.
 */
export function parseYoutubeFeed(xml: string): FeedEntry[] {
  if (typeof xml !== "string" || xml.length === 0 || xml.length > MAX_BODY_BYTES) throw new FeedParseError();
  if (/<!doctype|<!entity|<!notation|<!element|<!attlist/i.test(xml)) throw new FeedParseError();
  const entries: FeedEntry[] = [];
  const stack: string[] = [];
  let current: { videoId: string | null; channelId: string | null; updated: string | null; published: string | null; deleted: boolean } | null = null;
  let text = "";
  let tokens = 0;
  let root = false;
  let i = 0;
  if (xml.startsWith("﻿")) i = 1;
  if (xml.startsWith("<?xml", i)) {
    const end = xml.indexOf("?>", i);
    if (end < 0 || end > 300) throw new FeedParseError();
    i = end + 2;
  }
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) { if (xml.slice(i).trim()) throw new FeedParseError(); break; }
    if (stack.length === 0 && xml.slice(i, lt).trim()) throw new FeedParseError();
    if (stack.length > 0 && lt > i) text += xml.slice(i, Math.min(lt, i + MAX_TEXT + 1));
    if (++tokens > MAX_TOKENS) throw new FeedParseError();
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end < 0) throw new FeedParseError();
      i = end + 3; continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end < 0) throw new FeedParseError();
      text += xml.slice(lt + 9, Math.min(end, lt + 9 + MAX_TEXT + 1));
      i = end + 3; continue;
    }
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") throw new FeedParseError();
    const gt = xml.indexOf(">", lt + 1);
    if (gt < 0 || gt - lt > MAX_TAG) throw new FeedParseError();
    const raw = xml.slice(lt + 1, gt);
    i = gt + 1;
    if (raw.startsWith("/")) {
      const name = raw.slice(1).trim();
      if (stack.pop() !== name) throw new FeedParseError();
      const value = text.trim();
      if (current) {
        if (stack.length === 2 && frameIsEntry(stack[1]) && name === "yt:videoId") current.videoId = value.slice(0, MAX_TEXT);
        else if (stack.length === 2 && frameIsEntry(stack[1]) && name === "yt:channelId") current.channelId = value.slice(0, MAX_TEXT);
        else if (stack.length === 2 && frameIsEntry(stack[1]) && name === "updated") current.updated = toIso(value);
        else if (stack.length === 2 && frameIsEntry(stack[1]) && name === "published") current.published = toIso(value);
        else if (stack.length === 1 && frameIsEntry(name)) {
          const videoId = current.videoId;
          if (videoId && VIDEO_ID.test(videoId)) {
            if (entries.length >= MAX_ENTRIES) throw new FeedParseError();
            entries.push({ videoId, channelId: current.channelId && CHANNEL_ID.test(current.channelId) ? current.channelId : null,
              updated: current.updated ?? current.published, deleted: current.deleted });
          }
          current = null;
        }
      }
      text = "";
      continue;
    }
    const selfClosing = raw.endsWith("/");
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const name = /^[A-Za-z_][A-Za-z0-9_.:-]{0,60}/.exec(body)?.[0];
    if (!name) throw new FeedParseError();
    if (stack.length === 0) {
      if (root || name !== "feed") throw new FeedParseError();
      root = true;
    }
    if (name === "entry" && stack.length === 1 && !selfClosing) current = { videoId: null, channelId: null, updated: null, published: null, deleted: false };
    if (name === "at:deleted-entry" && stack.length === 1) {
      const ref = attribute(body, "ref");
      const id = ref && /^yt:video:([A-Za-z0-9_-]{11})$/.exec(ref)?.[1];
      current = { videoId: id || null, channelId: null, updated: toIso(attribute(body, "when")), published: null, deleted: true };
    }
    if (!selfClosing) {
      stack.push(name);
      if (stack.length > MAX_DEPTH) throw new FeedParseError();
    } else if (name === "at:deleted-entry" && stack.length === 1 && current) {
      if (current.videoId && VIDEO_ID.test(current.videoId)) {
        if (entries.length >= MAX_ENTRIES) throw new FeedParseError();
        entries.push({ videoId: current.videoId, channelId: null, updated: current.updated, deleted: true });
      }
      current = null;
    }
    text = "";
  }
  if (!root || stack.length !== 0) throw new FeedParseError();
  return entries;
}

// ---- The webhook --------------------------------------------------------------------------------------------------------

export interface WebhookDeps {
  db: Pick<StudioDb, "call">;
  env?: Env;
  now?: () => Date;
}

interface SubscriptionLookup {
  locationId: string; monitorId: string; status: string; leaseExpiresAt: string; topicUrl: string;
  secretCipher: StudioSecretCiphertext; monitorStatus: string;
}

const text = (body: string, status: number) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

async function lookup(db: Pick<StudioDb, "call">, url: URL): Promise<{ sub: SubscriptionLookup; hash: string } | null> {
  const token = url.searchParams.get("t") ?? "";
  if (!TOKEN.test(token)) return null;
  const hash = hashToken(token);
  const sub = await db.call<SubscriptionLookup | null>("studio_trends_youtube_subscription_lookup", { p_token_hash: hash });
  return sub && typeof sub === "object" ? { sub, hash } : null;
}

/** Read a request body, refusing more than `max` bytes (also when the length is not declared). Returns null when too large. */
export async function readBodyCapped(request: Request, max = MAX_BODY_BYTES): Promise<Buffer | null> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** `X-Hub-Signature: sha1=<hex>` (also sha256, sha384, sha512). Constant-time comparison against the HMAC of the raw body. */
export function verifyHubSignature(header: string | null, body: Uint8Array | string, secret: string): boolean {
  const match = /^(sha1|sha256|sha384|sha512)=([0-9a-f]+)$/i.exec((header ?? "").trim());
  if (!match || match[2].length % 2 !== 0) return false;
  const expected = createHmac(match[1].toLowerCase(), secret).update(typeof body === "string" ? Buffer.from(body) : body).digest();
  const given = Buffer.from(match[2], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function createYoutubeTrendsWebhook(deps: WebhookDeps) {
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const enabled = () => readWebSubConfig(env).enabled && !parseStoppedProviders(env.STUDIO_TRENDS_STOPPED_PROVIDERS).includes("google");
  return {
    async GET(request: Request): Promise<Response> {
      if (!enabled()) return empty(404);
      try {
        const url = new URL(request.url);
        const found = await lookup(deps.db, url);
        if (!found) return empty(404);
        const mode = url.searchParams.get("hub.mode");
        const challenge = url.searchParams.get("hub.challenge") ?? "";
        const lease = Number(url.searchParams.get("hub.lease_seconds") ?? "");
        const { sub, hash } = found;
        const ok = mode === "subscribe" && CHALLENGE.test(challenge) && url.searchParams.get("hub.topic") === sub.topicUrl
          && ["pending", "active"].includes(sub.status) && sub.monitorStatus === "active"
          && Date.parse(sub.leaseExpiresAt) > now().getTime()
          && Number.isInteger(lease) && lease >= 60 && lease <= 31 * 86_400;
        if (!ok) return empty(404);
        if (sub.status === "active") return text(challenge, 200);
        const accepted = await deps.db.call<boolean>("studio_trends_youtube_subscription_mark", {
          p_location_id: sub.locationId, p_monitor_id: sub.monitorId, p_status: "active", p_unsubscribed: false,
          p_token_hash: hash, p_lease_expires_at: new Date(now().getTime() + lease * 1000).toISOString(),
        });
        return accepted ? text(challenge, 200) : empty(404);
      } catch {
        return empty(503);
      }
    },

    async POST(request: Request): Promise<Response> {
      if (!enabled()) return empty(404);
      try {
        const url = new URL(request.url);
        const found = await lookup(deps.db, url);
        if (!found) return empty(404);
        const { sub, hash } = found;
        if (sub.status !== "active" || sub.monitorStatus !== "active" || !(Date.parse(sub.leaseExpiresAt) > now().getTime())) return empty(410);
        const body = await readBodyCapped(request);
        if (body === null) return empty(413);
        let secret: string;
        try { secret = decryptStudioSecret(sub.secretCipher, secretContext(sub.locationId, sub.monitorId), env); }
        catch { return empty(503); }
        // WebSub: a bad signature is acknowledged (2xx) and ignored, so a forger learns nothing and the hub does not retry.
        if (!verifyHubSignature(request.headers.get("x-hub-signature"), body, secret)) return empty(202);
        let entries: FeedEntry[];
        try { entries = parseYoutubeFeed(new TextDecoder("utf-8", { fatal: true }).decode(body)); } catch { return empty(202); }
        const channel = /channel_id=(UC[A-Za-z0-9_-]{22})$/.exec(sub.topicUrl)?.[1] ?? null;
        for (const entry of entries) {
          // Another channel's video is never this monitor's business.
          if (!channel || (!entry.deleted && entry.channelId !== channel) || (entry.channelId && entry.channelId !== channel)) continue;
          if (!entry.updated || Date.parse(entry.updated) > now().getTime() + 86_400_000) continue;
          await deps.db.call("studio_trends_record_youtube_notification", { p_token_hash: hash, p_video_id: entry.videoId, p_updated: entry.updated });
        }
        return empty(204);
      } catch {
        // The notification could not be recorded: ask the hub to try again.
        return empty(503);
      }
    },
  };
}

// ---- Subscriptions: subscribe, renew, stop ------------------------------------------------------------------------------

export interface HubClient {
  /** POST a subscribe request. True when the hub accepted it for verification (202 or 204). Never follows a redirect. */
  subscribe(input: { callback: string; topic: string; secret: string; leaseSeconds: number }): Promise<boolean>;
}

/** The hub client. The URL is a constant on a fixed host; nothing from a monitor or a request can change where it goes. */
export function createHubClient(fetcher: typeof fetch): HubClient {
  return {
    async subscribe({ callback, topic, secret, leaseSeconds }) {
      const url = new URL(HUB_URL);
      if (url.protocol !== "https:" || url.hostname !== WEBSUB_HUB_HOST) throw new Error("The hub address is fixed.");
      const body = new URLSearchParams({
        "hub.callback": callback, "hub.topic": topic, "hub.verify": "async", "hub.mode": "subscribe", "hub.secret": secret, "hub.lease_seconds": String(leaseSeconds),
      }).toString();
      const response = await fetcher(url.toString(), {
        method: "POST", redirect: "error", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(10_000),
      });
      return response.status === 202 || response.status === 204;
    },
  };
}

export interface ReconcileDeps {
  db: Pick<StudioDb, "call" | "rows">;
  authority: TrendsAuthority;
  /** The fetcher the hub client uses. Injected; tests pass a fake and nothing else ever reaches the network. */
  fetcher: typeof fetch;
  env?: Env;
  now?: () => Date;
  limit?: number;
  /** `Date.now()` value after which no new request starts. */
  deadline?: number;
  /** Test seams. */
  randomBytes?: (n: number) => Buffer;
}

export interface ReconcileResult {
  subscribed: number; renewed: number; stopped: number;
  /** Skipped because the switch, the origin or the authority did not allow a hub request. */
  blocked: number;
  failed: number;
}

interface DueAction { locationId: string; monitorId: string; externalAccountId: string; action: "subscribe" | "renew" | "unsubscribe" }
interface MonitorRow {
  started_by: string | null; app: string; scope: "own_account" | "rival_public"; connection_id: string | null; status: string;
  consent_version: number; connection_version: string | null; operations: string[]; evidence_ids: string[]; fields: string[];
}

/**
 * Keep YouTube subscriptions in step with the monitors. Stopping a subscription is always local. Subscribing and renewing make a
 * request to the hub and need the switch, the origin and an authorized `monitor.schedule` grant; otherwise nothing is sent.
 */
export async function reconcileYoutubeSubscriptions(deps: ReconcileDeps): Promise<ReconcileResult> {
  const env = deps.env ?? process.env;
  const config = readWebSubConfig(env);
  const now = deps.now?.() ?? new Date();
  const result: ReconcileResult = { subscribed: 0, renewed: 0, stopped: 0, blocked: 0, failed: 0 };
  const due = await deps.db.call<DueAction[]>("studio_trends_youtube_subscriptions_due", { p_now: now.toISOString(), p_within_seconds: RENEW_WITHIN_SECONDS, p_limit: deps.limit ?? 20 });
  const rand = deps.randomBytes ?? randomBytes;
  const hub = createHubClient(deps.fetcher);
  for (const item of Array.isArray(due) ? due : []) {
    if (deps.deadline !== undefined && Date.now() >= deps.deadline) break;
    try {
      if (item.action === "unsubscribe") {
        // Local only: the lease ends at the hub by itself and the webhook refuses pushes for a revoked subscription.
        await deps.db.call("studio_trends_youtube_subscription_mark", { p_location_id: item.locationId, p_monitor_id: item.monitorId, p_status: "revoked", p_lease_expires_at: null, p_unsubscribed: true });
        result.stopped += 1;
        continue;
      }
      if (parseStoppedProviders(env.STUDIO_TRENDS_STOPPED_PROVIDERS).includes("google") || !config.enabled || !config.callbackOrigin || !CHANNEL_ID.test(item.externalAccountId)) { result.blocked += 1; continue; }
      const [monitor] = await deps.db.rows<MonitorRow>(Prisma.sql`select m.started_by,m.app,m.scope,m.connection_id,m.status,m.consent_version,c.connection_version,c.operations,c.evidence_ids,c.fields
        from studio.studio_trends_monitors m join studio.studio_trends_monitor_consents c
          on c.location_id=m.location_id and c.monitor_id=m.id and c.version=m.consent_version and c.revoked_at is null
        where m.location_id = ${item.locationId} and m.id = ${item.monitorId}::uuid and m.platform = 'youtube'`);
      if (!monitor || monitor.status !== "active" || !monitor.started_by || (monitor.app !== "estio" && monitor.app !== "substo")) { result.blocked += 1; continue; }
      if (monitor.scope === "rival_public" && !env.YOUTUBE_DATA_API_KEY?.trim()) { result.blocked += 1; continue; }
      const requirements = grantRequirements({ platform: "youtube", accountType: "youtube_channel", scope: monitor.scope, externalAccountId: item.externalAccountId });
      const target = { app: monitor.app, locationId: item.locationId, userId: monitor.started_by, platform: "youtube", connectionId: monitor.connection_id } as const;
      const options = { credential: requirements.credential, monitorFields: monitor.fields,
        consent: { operations: monitor.operations, evidenceIds: monitor.evidence_ids, connectionVersion: monitor.connection_version } };
      const needs = scheduledGrantRequirements(requirements);
      const dispatch = await authorizeRequirements(deps.authority, target, needs, { ...options, stage: "dispatch" });
      if (!dispatch.ok) { result.blocked += 1; continue; }
      const token = rand(32).toString("base64url");
      const secret = rand(24).toString("hex");
      const topic = youtubeTopicUrl(item.externalAccountId);
      // The row first (so the hub's verification request finds it), then the hub request.
      const saved = await deps.db.call<boolean>("studio_trends_youtube_subscription_save", {
        p_location_id: item.locationId, p_monitor_id: item.monitorId, p_topic_url: topic, p_callback_token_hash: hashToken(token),
        p_secret_cipher: encryptStudioSecret(secret, secretContext(item.locationId, item.monitorId), env), p_lease_expires_at: new Date(now.getTime() + 300_000).toISOString(), p_status: "pending", p_consent_version: monitor.consent_version,
      });
      if (!saved) { result.blocked += 1; continue; }
      const preExternal = await authorizeRequirements(deps.authority, target, needs, { ...options, stage: "pre_external" });
      if (!preExternal.ok || (deps.deadline !== undefined && Date.now() >= deps.deadline)) {
        result.blocked += 1;
        continue;
      }
      let accepted = false;
      try { accepted = await hub.subscribe({ callback: `${config.callbackOrigin}${WEBHOOK_PATH}?t=${token}`, topic, secret, leaseSeconds: LEASE_SECONDS }); } catch { accepted = false; }
      if (accepted) { if (item.action === "renew") result.renewed += 1; else result.subscribed += 1; }
      else {
        result.failed += 1;
        await deps.db.call("studio_trends_youtube_subscription_mark", { p_location_id: item.locationId, p_monitor_id: item.monitorId, p_status: "expired", p_lease_expires_at: null, p_unsubscribed: false, p_token_hash: hashToken(token) });
      }
    } catch {
      result.failed += 1;
    }
  }
  return result;
}
