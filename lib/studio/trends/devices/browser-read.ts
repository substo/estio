/**
 * Studio Trends phase 5 (subtask 2): the gate in front of every approved `local_browser_read`. Pure and shared. The server checks it
 * before it hands work to a Mac, and the companion checks it again before it touches a page.
 *
 * A read is permitted only when ALL of these hold:
 *   1. the operation is `local_browser_read` (never `local_browser_share`, `device_relay`, `cloud_browser`),
 *   2. the operation switch is on for the Location (switches.ts),
 *   3. the grant covers the platform,
 *   4. the Phase 1 capability register has a `verified` entry for that platform, scope, operation and route `local_browser`, the route
 *      is enabled, and every requested field is in the entry's allowed fields. No field is ever implied.
 *
 * Today the register has no entry with the `local_browser` route, and the route is not enabled, so every read is `not_permitted`.
 * That is the intended state: this subtask ships the lease and handshake plumbing, not a scraper. A later change must add a verified,
 * terms-reviewed register entry before any platform can be read, and must register a reader for it here.
 */
import { CAPABILITY_REGISTER, findEvidence } from "../capability-register";
import { PLATFORM_ACCOUNT_TYPES, TRENDS_ENABLED_ROUTES, type CapabilityEvidence, type TrendsOperation, type TrendsPlatform, type TrendsScope } from "../contract";
import type { DeviceOperation, DeviceSwitches } from "./policy";

export type BrowserReadRefusal = "wrong_operation" | "operation_off" | "platform_not_granted" | "route_not_enabled" | "no_register_entry" | "not_verified" | "field_not_allowed" | "no_fields" | "no_reader";
export type BrowserReadDecision = { ok: true; evidence: CapabilityEvidence } | { ok: false; reason: "not_permitted"; why: BrowserReadRefusal };

export interface BrowserReadRequest {
  operation: DeviceOperation;
  platform: TrendsPlatform;
  /** The register operation the read serves, such as `post.read_public_metadata`. */
  registerOperation: TrendsOperation;
  scope: TrendsScope;
  /** Field names to collect. Must be non-empty and inside the register entry's allowed fields. */
  fields: readonly string[];
}

export interface BrowserReadContext {
  switches: DeviceSwitches;
  grantPlatforms: readonly TrendsPlatform[];
  register?: readonly CapabilityEvidence[];
  enabledRoutes?: readonly string[];
}

const refuse = (why: BrowserReadRefusal): BrowserReadDecision => ({ ok: false, reason: "not_permitted", why });

export function authorizeBrowserRead(request: BrowserReadRequest, ctx: BrowserReadContext): BrowserReadDecision {
  if (request.operation !== "local_browser_read") return refuse("wrong_operation");
  if (!ctx.switches.devices || !ctx.switches.operations.local_browser_read) return refuse("operation_off");
  if (!ctx.grantPlatforms.includes(request.platform)) return refuse("platform_not_granted");
  if (!(ctx.enabledRoutes ?? TRENDS_ENABLED_ROUTES).includes("local_browser")) return refuse("route_not_enabled");
  if (request.fields.length === 0) return refuse("no_fields");
  const register = ctx.register ?? CAPABILITY_REGISTER;
  const evidence = PLATFORM_ACCOUNT_TYPES[request.platform]
    .map(accountType => findEvidence(register, { platform: request.platform, accountType, operation: request.registerOperation, scope: request.scope, route: "local_browser" }))
    .find((entry): entry is CapabilityEvidence => entry !== null);
  if (!evidence) return refuse("no_register_entry");
  if (evidence.status !== "verified") return refuse("not_verified");
  if (!request.fields.every(field => evidence.allowedFields.includes(field))) return refuse("field_not_allowed");
  return { ok: true, evidence };
}

/** A reader for one platform. It runs inside a lease and receives only what the register allows. Nothing implements it yet. */
export interface BrowserReader {
  platform: TrendsPlatform;
  read(request: BrowserReadRequest, evidence: CapabilityEvidence, signal: AbortSignal): Promise<unknown>;
}

export type BrowserReadResult = { ok: true; value: unknown } | { ok: false; reason: "not_permitted"; why: BrowserReadRefusal };

/** Refuses unless authorizeBrowserRead allows the request AND a reader is registered for the platform. Never calls a reader otherwise. */
export function createBrowserReadHandler(deps: { context: () => BrowserReadContext; readers?: readonly BrowserReader[] }) {
  return {
    async read(request: BrowserReadRequest, signal: AbortSignal): Promise<BrowserReadResult> {
      const decision = authorizeBrowserRead(request, deps.context());
      if (!decision.ok) return { ok: false, reason: decision.reason, why: decision.why };
      const reader = deps.readers?.find(candidate => candidate.platform === request.platform);
      if (!reader) return { ok: false, reason: "not_permitted", why: "no_reader" };
      signal.throwIfAborted();
      return { ok: true, value: await reader.read(request, decision.evidence, signal) };
    },
  };
}
export type BrowserReadHandler = ReturnType<typeof createBrowserReadHandler>;
