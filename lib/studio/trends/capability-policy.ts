/**
 * Studio Trends phase 1: capability policy. Default deny.
 *
 * Pure: no database, no network, no environment. The caller supplies the Location app,
 * opt-in, membership role, connection and register. Only this module creates grants.
 * Detail strings are short and never echo tokens or request text.
 */
import type {
  CapabilityEvidence, CapabilityGrant, TrendsCheckStage, TrendsDecision, TrendsDenyReason, TrendsOperation,
  TrendsPolicyContext, TrendsRequest,
} from "./contract";
import {
  PLATFORM_ACCOUNT_TYPES, TRENDS_APPS, TRENDS_ENABLED_ROUTES, TRENDS_OPERATIONS, TRENDS_PLATFORMS, TRENDS_PROVENANCES,
  TRENDS_ROUTES, TRENDS_SCOPES,
} from "./contract";
import { findEvidence } from "./capability-register";
import { addDays } from "./retention";

const STAGES: readonly TrendsCheckStage[] = ["dispatch", "pre_external", "commit"];
const READ_OPERATIONS: ReadonlySet<TrendsOperation> = new Set<TrendsOperation>([
  "post.read_public_metadata", "post.read_public_metrics", "account.read_own_media", "account.read_own_insights", "account.discover_public",
]);

/** Grants this module issued. A hand-built object, even frozen, is never a grant. */
const issuedGrants = new WeakSet<object>();
/** True only for a grant object created by decideTrendsCapability in this process. */
export function isIssuedGrant(grant: unknown): grant is CapabilityGrant {
  return typeof grant === "object" && grant !== null && issuedGrants.has(grant);
}

const deny = (reason: TrendsDenyReason, detail: string): TrendsDecision => ({ allowed: false, reason, detail });
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);
const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 255;

function validate(request: TrendsRequest, ctx: TrendsPolicyContext): string | null {
  if (!request || typeof request !== "object" || !ctx || typeof ctx !== "object") return "Request is not an object.";
  if (!(ctx.now instanceof Date) || Number.isNaN(ctx.now.getTime())) return "Context time is not valid.";
  if (!Array.isArray(ctx.register)) return "Capability register is missing.";
  if (!isOneOf(TRENDS_APPS, request.app)) return "App is not recognized.";
  if (!isOneOf(TRENDS_PLATFORMS, request.platform)) return "Platform is not recognized.";
  if (!isOneOf(PLATFORM_ACCOUNT_TYPES[request.platform], request.accountType)) return "Account type does not belong to the platform.";
  if (!isOneOf(TRENDS_OPERATIONS, request.operation)) return "Operation is not recognized.";
  if (!isOneOf(TRENDS_SCOPES, request.scope)) return "Scope is not recognized.";
  if (!isOneOf(TRENDS_ROUTES, request.route)) return "Route is not recognized.";
  if (!isOneOf(TRENDS_PROVENANCES, request.provenance)) return "Provenance is not recognized.";
  if (!isOneOf(STAGES, request.stage)) return "Check stage is not recognized.";
  if (!isId(request.locationId)) return "Location id is not valid.";
  if (!request.actor || typeof request.actor !== "object" || !isId(request.actor.userId)) return "User id is not valid.";
  if (request.actor.role !== null && request.actor.role !== "ADMIN" && request.actor.role !== "MEMBER") return "Role is not recognized.";
  if (request.connectionId !== null && !isId(request.connectionId)) return "Connection id is not valid.";
  if (!Array.isArray(request.fields) || request.fields.some(f => typeof f !== "string" || f.length === 0 || f.length > 200)) return "Fields must be a list of names.";
  return null;
}

/** Evidence is usable when verified, in date and covering this app. Used for the monitor lookup. */
function usableEvidence(e: CapabilityEvidence | null, app: TrendsRequest["app"], today: string): e is CapabilityEvidence {
  return !!e && e.status === "verified" && !reviewExpired(e, today) && e.apps.includes(app);
}

function reviewExpired(e: CapabilityEvidence, today: string): boolean {
  return !/^\d{4}-\d{2}-\d{2}$/.test(e.reviewExpiresOn) || e.reviewExpiresOn < today;
}

function lookup(register: readonly CapabilityEvidence[], q: Parameters<typeof findEvidence>[1]): CapabilityEvidence | null {
  try { return findEvidence(register, q); } catch { return null; }
}

export function decideTrendsCapability(request: TrendsRequest, ctx: TrendsPolicyContext): TrendsDecision {
  const invalid = validate(request, ctx);
  if (invalid) return deny("invalid_request", invalid);
  if (!ctx.optIn?.enabled) return deny("feature_disabled", "Trends is not enabled for this Location.");
  if (ctx.locationApp !== request.app) return deny("cross_app", "The Location belongs to a different app.");
  if (request.actor.role === null) return deny("not_member", "The user is not a member of this Location.");
  if (!TRENDS_ENABLED_ROUTES.includes(request.route)) return deny("route_not_available", "This route is not available in this release.");

  const today = ctx.now.toISOString().slice(0, 10);
  const key = { platform: request.platform, accountType: request.accountType, operation: request.operation, scope: request.scope, route: request.route };
  let entry: CapabilityEvidence | null;
  try { entry = findEvidence(ctx.register, key); } catch { return deny("capability_unknown", "Capability evidence is ambiguous."); }
  if (!entry) return deny("capability_unknown", "No capability evidence covers this request.");
  if (entry.status === "blocked") return deny("capability_blocked", entry.blockedReason ?? "This capability is blocked.");
  if (entry.status !== "verified") return deny("capability_unverified", "This capability is documented but not verified.");
  if (reviewExpired(entry, today)) return deny("capability_review_expired", "The capability review has expired.");
  if (!entry.apps.includes(request.app)) return deny("capability_app_not_covered", "The evidence does not cover this app.");

  if (request.provenance !== entry.provenance) {
    const scheduledRead = READ_OPERATIONS.has(request.operation) && entry.provenance === "on_demand_api" && request.provenance === "scheduled_monitor";
    if (!scheduledRead) return deny("provenance_mismatch", "The provenance does not match the evidence.");
    const monitor = lookup(ctx.register, { ...key, operation: "monitor.schedule", route: "api_hosted" });
    if (!usableEvidence(monitor, request.app, today)) return deny("monitor_not_permitted", "No verified monitor capability covers scheduled reads.");
  }

  if ((request.operation === "monitor.schedule" || request.provenance === "scheduled_monitor") && request.actor.role !== "ADMIN") {
    return deny("role_required", "An admin must schedule or run monitors.");
  }

  const scheduled = request.operation === "monitor.schedule" || request.provenance === "scheduled_monitor";
  let connectionVersion: string | null = null;
  let connectionId: string | null = null;
  if (entry.connection === "required") {
    if (request.connectionId === null) return deny("connection_required", "This capability needs a connection.");
    const c = ctx.connection;
    if (!c || c.id !== request.connectionId) return deny("connection_missing", "The connection was not found.");
    if (c.app !== request.app) return deny("connection_app_mismatch", "The connection belongs to a different app.");
    if (c.platform !== request.platform) return deny("connection_platform_mismatch", "The connection is for a different platform.");
    const shared = c.sharedLocationIds.includes(request.locationId);
    if (scheduled) {
      if (!shared) return deny("connection_not_shared_with_location", "The connection is not shared with this Location.");
    } else if (c.ownerUserId !== request.actor.userId && !shared) {
      return deny("connection_not_owned", "The connection belongs to another user and is not shared here.");
    }
    if (c.status === "revoked") return deny("connection_revoked", "The connection was revoked.");
    if (c.status === "expired") return deny("connection_expired", "The connection has expired.");
    if (c.status !== "active") return deny("connection_needs_reconnect", "The connection needs to be reconnected.");
    if (c.expiresAt !== null) {
      const expires = Date.parse(c.expiresAt);
      if (!Number.isFinite(expires) || expires <= ctx.now.getTime()) return deny("connection_expired", "The connection has expired.");
    }
    if (request.scope === "own_account" && c.accountType !== request.accountType) return deny("account_type_mismatch", "The connected account type differs from the request.");
    const missingPermission = entry.requiredGrant.permissions.filter(p => !c.grantedPermissions.includes(p));
    if (missingPermission.length) return deny("missing_permission", `The connection lacks permission: ${missingPermission.join(", ")}.`);
    const missingAccess = entry.requiredGrant.productAccess.filter(p => !c.productAccess.includes(p));
    if (missingAccess.length) return deny("missing_product_access", `The connection lacks product access: ${missingAccess.join(", ")}.`);
    connectionVersion = c.version;
    connectionId = c.id;
  }

  const requested = [...new Set(request.fields)];
  if (requested.some(f => !entry.allowedFields.includes(f))) return deny("field_not_permitted", "A requested field is not permitted.");

  const nowIso = ctx.now.toISOString();
  const grant: CapabilityGrant = Object.freeze({
    kind: "trends_capability_grant",
    evidenceId: entry.id,
    app: request.app,
    locationId: request.locationId,
    actorUserId: request.actor.userId,
    platform: request.platform,
    operation: request.operation,
    scope: request.scope,
    route: request.route,
    provenance: request.provenance,
    connectionId,
    connectionVersion,
    allowedFields: Object.freeze(requested.length ? requested : [...entry.allowedFields]),
    retentionMaxDays: entry.retention.maxDays,
    retentionDeadline: entry.retention.maxDays === null ? null : addDays(nowIso, entry.retention.maxDays),
    decidedAt: nowIso,
    stage: request.stage,
  } as const);
  issuedGrants.add(grant);
  return { allowed: true, grant };
}

/**
 * Re-run the decision at stage "commit" before results are stored. Denies when the
 * decision now fails, the connection version changed, the evidence changed, or the
 * grant does not belong to this request.
 */
export function recheckGrant(grant: CapabilityGrant, request: TrendsRequest, ctx: TrendsPolicyContext): TrendsDecision {
  if (!isIssuedGrant(grant) || grant.kind !== "trends_capability_grant" || !Object.isFrozen(grant)) return deny("grant_mismatch", "The grant is not valid.");
  const decision = decideTrendsCapability({ ...request, stage: "commit" }, ctx);
  if (!decision.allowed) return decision;
  const next = decision.grant;
  const same = grant.app === next.app && grant.locationId === next.locationId && grant.actorUserId === next.actorUserId &&
    grant.platform === next.platform && grant.operation === next.operation && grant.scope === next.scope &&
    grant.route === next.route && grant.provenance === next.provenance && grant.connectionId === next.connectionId;
  if (!same) return deny("grant_mismatch", "The grant does not match this request.");
  if (grant.evidenceId !== next.evidenceId) return deny("evidence_changed", "The capability evidence changed since the grant was issued.");
  if (grant.connectionVersion !== next.connectionVersion) return deny("connection_version_changed", "The connection changed since the grant was issued.");
  return decision;
}
