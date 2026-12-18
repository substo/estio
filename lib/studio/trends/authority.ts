/**
 * Studio Trends phase 1: authority. Turns real state into a TrendsPolicyContext and asks
 * the pure policy. Default deny: any missing or failed lookup is a deny, never an allow.
 *
 * Not "server-only" so tests can import it; the defaults load Prisma lazily.
 * The check runs at dispatch, before external work and at commit (see recheck).
 */
import { decideTrendsCapability, isIssuedGrant, recheckGrant } from "./capability-policy";
import { CAPABILITY_REGISTER } from "./capability-register";
import type { TrendsActorSource } from "./actor";
import { connectionOwnerFromId, type TrendsConnectionSource } from "./connection-sources";
import type {
  CapabilityEvidence, CapabilityGrant, TrendsApp, TrendsConnection, TrendsDecision, TrendsDenyReason,
  TrendsPolicyContext, TrendsRequest,
} from "./contract";
import { PLATFORM_ACCOUNT_TYPES, TRENDS_APPS } from "./contract";
import { MANUAL_LINK_IMPLIES, parseTrendsLink, type TrendsLink, type TrendsLinkResult } from "./link-intake";
import type { TrendsOptInSource } from "./opt-in";

export interface TrendsAuthorityDeps {
  actors: TrendsActorSource;
  connections: TrendsConnectionSource;
  optIn: TrendsOptInSource;
  register?: readonly CapabilityEvidence[];
  now?: () => Date;
}

export type TrendsOperationInput = Omit<TrendsRequest, "actor"> & { userId: string };

export type ManualLinkAuthorization =
  | { ok: true; link: TrendsLink; grant: CapabilityGrant; implies: typeof MANUAL_LINK_IMPLIES }
  | { ok: false; reason: Extract<TrendsLinkResult, { ok: false }>["reason"] | TrendsDenyReason };

export interface TrendsAuthority {
  authorize(input: TrendsOperationInput): Promise<TrendsDecision>;
  recheck(grant: CapabilityGrant, input: TrendsOperationInput): Promise<TrendsDecision>;
  authorizeManualLink(access: { app: TrendsApp; userId: string; locationId: string }, url: unknown): Promise<ManualLinkAuthorization>;
}

const LOAD_FAILED: TrendsDecision = { allowed: false, reason: "invalid_request", detail: "Trends authority could not be checked." };
const invalid = (detail: string): TrendsDecision => ({ allowed: false, reason: "invalid_request", detail });

function shapeError(input: TrendsOperationInput): string | null {
  if (!input || typeof input !== "object") return "Request is not an object.";
  if (!(TRENDS_APPS as readonly string[]).includes(input.app)) return "App is not recognized.";
  if (typeof input.userId !== "string" || !input.userId || input.userId.length > 255) return "User id is not valid.";
  if (typeof input.locationId !== "string" || !input.locationId || input.locationId.length > 255) return "Location id is not valid.";
  if (input.connectionId !== null && (typeof input.connectionId !== "string" || !input.connectionId || input.connectionId.length > 255)) {
    return "Connection id is not valid.";
  }
  return null;
}

export function createTrendsAuthority(deps: TrendsAuthorityDeps): TrendsAuthority {
  const register = deps.register ?? CAPABILITY_REGISTER;
  const now = deps.now ?? (() => new Date());

  /** Load real state into a request and policy context. Throws on loader failure. */
  async function build(input: TrendsOperationInput, stage: TrendsRequest["stage"]): Promise<{ request: TrendsRequest; ctx: TrendsPolicyContext }> {
    const { userId, ...rest } = input;
    const [actor, optIn] = await Promise.all([
      deps.actors.load({ app: input.app, locationId: input.locationId, userId }),
      deps.optIn.read(input.app, input.locationId),
    ]);
    let connection: TrendsConnection | null = null;
    if (input.connectionId !== null) {
      // The id names its owner. Your own connection loads by id. Another user's connection loads only through an active share
      // with THIS Location: the share must be for the connection's current version and its owner must still be an active
      // same-realm member of the Location (both are decided in SQL and arrive as `sharedLocationIds`). Anything else is
      // "connection not found", so a caller cannot learn whether another user's connection exists.
      const owner = connectionOwnerFromId(input.connectionId);
      if (owner && owner.app === input.app && owner.platform === input.platform) {
        const loaded = await deps.connections.load({
          app: owner.app, platform: owner.platform, ownerUserId: owner.ownerUserId, connectionId: input.connectionId,
        });
        if (loaded && (owner.ownerUserId === userId || loaded.sharedLocationIds.includes(input.locationId))) connection = loaded;
      }
    }
    const request: TrendsRequest = { ...rest, actor: { userId, role: actor.role }, stage };
    return { request, ctx: { now: now(), locationApp: actor.locationApp, optIn, connection, register } };
  }

  async function authorize(input: TrendsOperationInput): Promise<TrendsDecision> {
    const bad = shapeError(input);
    if (bad) return invalid(bad);
    try {
      const { request, ctx } = await build(input, input.stage);
      return decideTrendsCapability(request, ctx);
    } catch {
      return LOAD_FAILED;
    }
  }

  async function recheck(grant: CapabilityGrant, input: TrendsOperationInput): Promise<TrendsDecision> {
    if (!isIssuedGrant(grant)) return { allowed: false, reason: "grant_mismatch", detail: "The grant is not valid." };
    const bad = shapeError(input);
    if (bad) return invalid(bad);
    try {
      const { request, ctx } = await build(input, "commit");
      return recheckGrant(grant, request, ctx);
    } catch {
      return LOAD_FAILED;
    }
  }

  async function authorizeManualLink(access: { app: TrendsApp; userId: string; locationId: string }, url: unknown): Promise<ManualLinkAuthorization> {
    const parsed = parseTrendsLink(url);
    if (!parsed.ok) return { ok: false, reason: parsed.reason };
    const { link } = parsed;
    // The actor comes from the live session (getStudioAccess); the role is re-read from the DB anyway.
    const decision = await authorize({
      app: access?.app, userId: access?.userId, locationId: access?.locationId,
      platform: link.platform, accountType: PLATFORM_ACCOUNT_TYPES[link.platform][0],
      operation: "link.manual_submit", scope: "rival_public", route: "manual", provenance: "manual_link",
      connectionId: null, fields: [], stage: "dispatch",
    });
    return decision.allowed
      ? { ok: true, link, grant: decision.grant, implies: MANUAL_LINK_IMPLIES }
      : { ok: false, reason: decision.reason };
  }

  return { authorize, recheck, authorizeManualLink };
}

/** Production wiring. Dynamic imports keep Prisma out of tests that inject fakes. */
export function defaultTrendsAuthority(): TrendsAuthority {
  let cached: Promise<TrendsAuthority> | null = null;
  const real = () => cached ??= (async () => {
    const [{ prismaActorSource }, { defaultConnectionSource }, { envOptInSource, studioOptInSource, combinedOptInSource }, { studioDb }, { default: prisma }] = await Promise.all([
      import("./actor"), import("./connection-sources"), import("./opt-in"), import("../studio-db"), import("../../db"),
    ]);
    return createTrendsAuthority({
      actors: prismaActorSource(prisma as never, studioDb), connections: defaultConnectionSource(studioDb),
      optIn: combinedOptInSource(envOptInSource(), studioOptInSource(studioDb)),
    });
  })();
  const guard = async <T>(fn: (a: TrendsAuthority) => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(await real()); } catch { cached = null; return fallback; }
  };
  return {
    authorize: input => guard(a => a.authorize(input), LOAD_FAILED),
    recheck: (grant, input) => guard(a => a.recheck(grant, input), LOAD_FAILED),
    authorizeManualLink: (access, url) => guard(a => a.authorizeManualLink(access, url), { ok: false, reason: "invalid_request" } as ManualLinkAuthorization),
  };
}
