/**
 * Studio Trends phase 3: the authority gate shared by dispatch and the worker.
 *
 * One path for both: `authorize` as the monitor's `started_by` admin for every grant `grantRequirements(monitor)` lists. The
 * authority is the only thing that issues a grant (default deny). A grant never leaves this process and is never serialized.
 *
 * What a decision means for the monitor:
 * - allowed: go on.
 * - `invalid_request` ("Trends authority could not be checked"): UNCONFIRMED. A thrown error or a failed load is never proof of
 *   revocation, so nothing is paused and nothing external happens now; the next check decides.
 * - `feature_disabled`: the operator kill switch is off. The run is cancelled but the monitor is not paused, so it resumes by
 *   itself when the switch is turned on again.
 * - every other reason is a real denial (capability not verified or not permitted, connection revoked or changed, membership or
 *   role lost, field not permitted, evidence changed ...). The monitor is paused with that reason; an admin resumes it.
 */
import type { TrendsAuthority } from "../authority";
import type { CapabilityGrant, TrendsApp, TrendsDecision, TrendsDenyReason, TrendsPlatform } from "../contract";
import { grantFieldsFor, type GrantRequirement } from "./adapters";

export type DenialAction = "unconfirmed" | "cancel" | "pause";

/** What to do about a denial. Only `invalid_request` is unconfirmed; only `feature_disabled` leaves the monitor active. */
export function denialAction(reason: TrendsDenyReason): DenialAction {
  if (reason === "invalid_request") return "unconfirmed";
  if (reason === "feature_disabled") return "cancel";
  return "pause";
}

export interface GateTarget {
  app: TrendsApp;
  locationId: string;
  /** The admin who started the monitor. Every check runs as this user. */
  userId: string;
  platform: TrendsPlatform;
  /** The monitor's connection, or null (public YouTube reads use the app's API key). */
  connectionId: string | null;
}

type GateReason = TrendsDenyReason | "consent_changed";

export type GateOutcome =
  | { ok: true; grants: Partial<Record<GrantRequirement["slot"], CapabilityGrant>> }
  | { ok: false; action: DenialAction; reason: GateReason; detail: string };

export interface AuthorizeOptions {
  stage: "dispatch" | "pre_external";
  /**
   * Narrow each read grant to fields permitted by both the consent and evidence. The schedule grant has no data fields.
   */
  monitorFields?: readonly string[];
  consent?: { operations: readonly string[]; evidenceIds: readonly string[]; connectionVersion: string | null };
  /** The credential kind: a public read with the app's API key has no connection. */
  credential: "token" | "apiKey";
}

/** Authorize every required grant (and the optional ones the consent allows). Stops at the first denial of a required grant. */
export async function authorizeRequirements(
  authority: TrendsAuthority, target: GateTarget, requirements: readonly GrantRequirement[], options: AuthorizeOptions,
): Promise<GateOutcome> {
  const grants: Partial<Record<GrantRequirement["slot"], CapabilityGrant>> = {};
  const connectionId = options.credential === "apiKey" ? null : target.connectionId;
  const consent = options.consent;
  const consentDenied: GateOutcome = { ok: false, action: "pause", reason: "consent_changed", detail: "The monitor needs new consent for this capability." };
  for (const requirement of requirements) {
    if (consent && !consent.operations.includes(requirement.operation)) {
      if (requirement.need === "optional") continue;
      return consentDenied;
    }
    if (requirement.need === "optional" && options.stage === "dispatch") continue;
    const base = {
      app: target.app, userId: target.userId, locationId: target.locationId, platform: target.platform, accountType: requirement.accountType,
      operation: requirement.operation, scope: requirement.scope, route: "api_hosted" as const, provenance: "scheduled_monitor" as const,
      connectionId, stage: options.stage,
    };
    let decision: TrendsDecision;
    try {
      decision = await authority.authorize({ ...base, fields: [] });
      if (decision.allowed && requirement.slot !== "scheduleGrant" && options.monitorFields && options.monitorFields.length > 0) {
        const fields = grantFieldsFor(options.monitorFields, decision.grant.allowedFields);
        // The consent names fields, but none of them applies to this operation: nothing is consented for it.
        if (fields === null) {
          if (requirement.need === "optional") continue;
          return { ok: false, action: "pause", reason: "field_not_permitted", detail: "No consented field applies to this operation." };
        }
        if (fields.length > 0) decision = await authority.authorize({ ...base, fields });
      }
    } catch {
      // The authority threw: unconfirmed, never a revocation.
      if (requirement.need === "optional") continue;
      return { ok: false, action: "unconfirmed", reason: "invalid_request", detail: "Trends authority could not be checked." };
    }
    if (!decision.allowed) {
      if (requirement.need === "optional") continue;
      return { ok: false, action: denialAction(decision.reason), reason: decision.reason, detail: decision.detail };
    }
    if (consent && (!consent.evidenceIds.includes(decision.grant.evidenceId) || decision.grant.connectionVersion !== consent.connectionVersion)) {
      if (requirement.need === "optional") continue;
      return consentDenied;
    }
    grants[requirement.slot] = decision.grant;
  }
  return { ok: true, grants };
}

/** Recheck every grant right before the commit (optional ones too: their data is in the page). Returns the first denial, or null. */
export async function recheckGrants(
  authority: TrendsAuthority, target: GateTarget, grants: ReadonlyArray<{ grant: CapabilityGrant; requirement: GrantRequirement }>,
  credential: "token" | "apiKey",
): Promise<Extract<GateOutcome, { ok: false }> | null> {
  const connectionId = credential === "apiKey" ? null : target.connectionId;
  for (const { grant, requirement } of grants) {
    let decision: TrendsDecision;
    try {
      decision = await authority.recheck(grant, {
        app: target.app, userId: target.userId, locationId: target.locationId, platform: target.platform, accountType: requirement.accountType,
        operation: requirement.operation, scope: requirement.scope, route: "api_hosted", provenance: "scheduled_monitor", connectionId,
        fields: [...grant.allowedFields], stage: "commit",
      });
    } catch {
      return { ok: false, action: "unconfirmed", reason: "invalid_request", detail: "Trends authority could not be checked." };
    }
    if (decision.allowed && decision.grant.retentionMaxDays !== grant.retentionMaxDays) {
      return { ok: false, action: requirement.need === "optional" ? "cancel" : "pause",
        reason: "evidence_changed", detail: "The capability retention changed." };
    }
    if (!decision.allowed) {
      // An optional grant (own insights) already shaped the page. Do not commit its data, but do not pause the monitor either:
      // the next run asks again and leaves the insights out.
      const action = requirement.need === "optional" && denialAction(decision.reason) === "pause" ? "cancel" : denialAction(decision.reason);
      return { ok: false, action, reason: decision.reason, detail: decision.detail };
    }
  }
  return null;
}
