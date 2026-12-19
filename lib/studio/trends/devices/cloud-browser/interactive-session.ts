import { randomUUID } from "node:crypto";
import type { createTrendsRelayGatewayClient, RelayBinding, RelayOpenInput } from "../../../../device-tunnel/trends-relay-client";
import type { TrendsPlatform } from "../../contract";
import { parseTrendsLink } from "../../link-intake";
import { deviceFailure, type DeviceDenialCode } from "../policy";
import { effectiveSuffixes } from "../relay-policy";
import type { DeviceStore, Principal, RelayLeaseCheck, StoreResult } from "../store";
import type { OwnerBrowser } from "./interactive-chromium";
import type { createInteractiveLinux } from "./interactive-linux";
import {
  INTERACTIVE_HOME, INTERACTIVE_MAX_SECONDS, INTERACTIVE_VIEWPORTS,
  type InteractiveCommand, type InteractiveReply, type InteractiveViewportKind,
} from "./interactive-protocol";

const MAX_SESSIONS = 2;
const ATTACH_MS = 90_000;
const OWNER_IDLE_MS = 8000;
const GATEWAY_MS = 1500;
const WATCH_MS = 750;

export interface BrowserOwner extends Principal { sessionId: string }
type Result = StoreResult<InteractiveReply | Uint8Array>;
type Failure = Extract<Result, { ok: false }>;
const refused = (code: DeviceDenialCode): Failure => ({ ok: false, error: deviceFailure(code) });
const ok = (data: InteractiveReply | Uint8Array): Result => ({ ok: true, data });
const samePrincipal = (a: Principal, b: Principal) => a.app === b.app && a.locationId === b.locationId && a.userId === b.userId;

interface Session {
  owner: BrowserOwner;
  platform: TrendsPlatform;
  viewport: InteractiveViewportKind;
  handle: string;
  admission: AbortController;
  attachBy: number;
  expiresAt: number;
  lease?: RelayOpenInput;
  check?: RelayLeaseCheck;
  binding?: RelayBinding;
  browser?: OwnerBrowser;
  lastOwnerContact: number;
  lastFrame: number;
  busy: boolean;
  stopping?: Promise<void>;
  watcher?: NodeJS.Timeout;
  selection?: { url: string; key: string };
}

interface Dependencies {
  store: Pick<DeviceStore, "assertGrant" | "openLease" | "claimCloudLease" | "relayVerify" | "stopLease">;
  relay: Pick<ReturnType<typeof createTrendsRelayGatewayClient>, "configured" | "open" | "status" | "close">;
  runtime: ReturnType<typeof createInteractiveLinux>;
  allowed(locationId: string): readonly TrendsPlatform[];
  connectionVersion(owner: Principal, platform: TrendsPlatform, connectionId: string): Promise<string | null>;
  saveLink(owner: Principal, link: { url: string; key: string }): Promise<boolean>;
}

export function createInteractiveBrowser({ store, relay, runtime, allowed, connectionVersion, saveLink }: Dependencies) {
  const sessions = new Map<string, Session>();
  const cap = AbortSignal.timeout;
  const routeSignal = (session: Session) => AbortSignal.any([session.admission.signal, cap(GATEWAY_MS)]);

  function stop(session: Session) {
    if (session.stopping) return session.stopping;
    clearTimeout(session.watcher);
    session.admission.abort();
    session.selection = undefined;
    session.stopping = (async () => {
      try {
        await Promise.allSettled([
          session.browser?.close(),
          session.lease && relay.close(session.lease.leaseId, cap(GATEWAY_MS)),
        ]);
        if (session.lease) await store.stopLease(session.owner, { leaseId: session.lease.leaseId, ended: true });
      } finally { sessions.delete(session.handle); }
    })();
    return session.stopping;
  }

  async function checkRoute(session: Session) {
    session.admission.signal.throwIfAborted();
    if (!session.binding || !session.lease || !allowed(session.owner.locationId).includes(session.platform) || Date.now() >= session.expiresAt) {
      throw new Error("Route closed");
    }
    const status = await relay.status(session.lease.leaseId, routeSignal(session));
    if (status.state !== "open" || status.proxyPort !== session.binding.proxyPort ||
        status.gatewayGeneration !== session.binding.gatewayGeneration || status.closesAt <= Date.now()) {
      throw new Error("Route closed");
    }
    session.admission.signal.throwIfAborted();
  }

  function watch(session: Session) {
    session.watcher = setTimeout(async () => {
      try {
        const now = Date.now();
        if (!allowed(session.owner.locationId).includes(session.platform) || now >= session.expiresAt ||
            (!session.binding && now >= session.attachBy) ||
            (session.browser && now - session.lastOwnerContact > OWNER_IDLE_MS)) {
          void stop(session);
          return;
        }
        if (session.binding) await checkRoute(session);
        if (!session.admission.signal.aborted) watch(session);
      } catch { void stop(session); }
    }, WATCH_MS);
    session.watcher.unref();
  }

  async function prepare(owner: BrowserOwner, command: Extract<InteractiveCommand, { action: "prepare" }>, signal: AbortSignal): Promise<Result> {
    if (!allowed(owner.locationId).includes(command.platform)) return refused("operation_disabled");
    if (!relay.configured || !runtime.configured()) return refused("unavailable");
    if (sessions.size >= MAX_SESSIONS || [...sessions.values()].some(session =>
      samePrincipal(session.owner, owner) && session.owner.sessionId === owner.sessionId)) return refused("session_in_use");

    const now = Date.now();
    const session: Session = {
      owner, platform: command.platform, viewport: command.viewport ?? "desktop", handle: randomUUID(), admission: new AbortController(),
      attachBy: now + ATTACH_MS, expiresAt: now + INTERACTIVE_MAX_SECONDS * 1000, lastOwnerContact: now, lastFrame: 0, busy: false,
    };
    sessions.set(session.handle, session);
    let prepared = false;
    try {
      const current = await store.assertGrant(owner, { grantId: command.grantId, expectedVersion: command.expectedVersion, platform: command.platform });
      if (!current.ok) return current;
      if (current.data.grant.operation !== "cloud_browser" || !current.data.grant.connectionId) return refused("connection_unavailable");
      const version = await connectionVersion(owner, command.platform, current.data.grant.connectionId);
      if (!version) return refused("connection_unavailable");
      signal.throwIfAborted();
      const host = new URL(INTERACTIVE_HOME[command.platform]).hostname;
      const opened = await store.openLease(owner, {
        grantId: command.grantId, expectedVersion: command.expectedVersion, sessionId: randomUUID(),
        platform: command.platform, ttlSeconds: INTERACTIVE_MAX_SECONDS,
      });
      if (!opened.ok) return opened;
      const { lease } = opened.data;
      if (opened.data.reused || lease.grantId !== command.grantId || lease.operation !== "cloud_browser" ||
          lease.platform !== command.platform || lease.deviceId !== current.data.grant.deviceId ||
          lease.deviceKind !== current.data.grant.deviceKind || lease.grantVersion !== command.expectedVersion) return refused("lease_not_found");

      session.lease = { leaseId: lease.id, grantVersion: lease.grantVersion, deviceId: lease.deviceId, deviceKind: lease.deviceKind, locationId: owner.locationId };
      const claimed = await store.claimCloudLease(owner, {
        leaseId: lease.id, expectedVersion: lease.grantVersion, platform: command.platform, host, interactive: true,
      });
      if (!claimed.ok) return claimed;
      const check = claimed.data;
      if (!samePrincipal(check.principal, owner) || check.lease.id !== lease.id || check.lease.stoppedAt ||
          check.platform !== command.platform || check.cloudTargetHost !== host || check.cloudInteractive !== true ||
          check.grant.connectionId !== current.data.grant.connectionId || check.grant.version !== lease.grantVersion ||
          check.cloudConnectionVersion !== version) return refused("lease_not_found");

      session.check = check;
      session.expiresAt = Math.min(session.expiresAt, Date.parse(lease.expiresAt), Date.parse(check.grant.expiresAt));
      if (!Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) return refused("lease_expired");
      signal.throwIfAborted();
      watch(session);
      prepared = true;
      return ok({ state: "prepared", handle: session.handle, leaseId: lease.id });
    } catch { return refused("unavailable"); }
    finally { if (!prepared) void stop(session); }
  }

  async function connect(session: Session, signal: AbortSignal): Promise<Result> {
    const { lease, check } = session;
    if (!lease || !check || session.binding || session.browser || Date.now() >= session.attachBy) return refused("lease_stopped");
    const verified = await store.relayVerify({
      leaseId: lease.leaseId, expectedVersion: lease.grantVersion, locationId: lease.locationId,
      deviceId: lease.deviceId, deviceKind: lease.deviceKind,
    });
    if (!verified.ok) { void stop(session); return verified; }
    if (!samePrincipal(verified.data.principal, session.owner) || verified.data.cloudInteractive !== true ||
        verified.data.grant.connectionId !== check.grant.connectionId || verified.data.platform !== session.platform) {
      void stop(session);
      return refused("lease_not_found");
    }
    const active = AbortSignal.any([session.admission.signal, signal]);
    const opened = await relay.open(lease, AbortSignal.any([active, cap(GATEWAY_MS)]));
    if (!opened.ok && opened.reason === "route_closed" && !active.aborted) return refused("device_offline");
    if (!opened.ok || opened.reused || opened.leaseId !== lease.leaseId || opened.platform !== session.platform ||
        opened.proxyHost !== "127.0.0.1" || !Number.isInteger(opened.proxyPort) || opened.proxyPort < 1 ||
        opened.proxyPort > 65535 || !opened.gatewayGeneration || !(opened.closesAt > Date.now())) {
      void stop(session);
      return refused("unavailable");
    }
    session.binding = opened;
    session.expiresAt = Math.min(session.expiresAt, opened.closesAt);
    await checkRoute(session);
    // Keep only the session's signal after launch. Aborting its opening request still destroys the session.
    const abortOpen = () => { void stop(session); };
    signal.addEventListener("abort", abortOpen, { once: true });
    try {
      signal.throwIfAborted();
      const browser = await runtime.launch({
        platform: session.platform, viewport: session.viewport, suffixes: effectiveSuffixes(check.grant.destinations, session.platform),
        requests: check.lease.limits.requests - check.lease.usage.requests, proxyPort: opened.proxyPort,
        checkRoute: () => checkRoute(session), signal: session.admission.signal,
      });
      if (session.admission.signal.aborted) { await browser.close(); return refused("unavailable"); }
      session.browser = browser;
      void browser.closed.then(() => stop(session), () => stop(session));
      await checkRoute(session);
      session.lastOwnerContact = Date.now();
      return ok({ state: "active", expiresAt: session.expiresAt, viewport: session.viewport });
    } finally { signal.removeEventListener("abort", abortOpen); }
  }

  async function command(owner: BrowserOwner, input: InteractiveCommand, signal: AbortSignal): Promise<Result> {
    if (input.action === "prepare") return prepare(owner, input, signal);
    const session = sessions.get(input.handle);
    if (!session || !samePrincipal(session.owner, owner) || session.owner.sessionId !== owner.sessionId) return refused("lease_not_found");
    if (input.action === "stop") { void stop(session); return ok({ state: "stopped" }); }
    if (session.admission.signal.aborted || Date.now() >= session.expiresAt ||
        (session.browser && Date.now() - session.lastOwnerContact > OWNER_IDLE_MS) ||
        !allowed(owner.locationId).includes(session.platform)) { void stop(session); return refused("lease_stopped"); }
    if (session.busy) return refused("session_in_use");

    session.busy = true;
    try {
      signal.throwIfAborted();
      if (input.action === "connect") return await connect(session, signal);
      const browser = session.browser;
      if (!browser) return refused("device_offline");
      await checkRoute(session);
      session.lastOwnerContact = Date.now();

      if (input.action === "frame") {
        if (Date.now() - session.lastFrame < 200) return refused("limit_reached");
        session.lastFrame = Date.now();
        const frame = await browser.frame();
        await checkRoute(session);
        return ok(frame);
      }
      if (input.action === "input") {
        const view = INTERACTIVE_VIEWPORTS[session.viewport];
        if (input.input.type === "click" && (input.input.x >= view.width || input.input.y >= view.height)) return refused("invalid_request");
        session.selection = undefined;
        await browser.input(input.input);
        return ok({ state: "applied" });
      }
      if (input.action === "select") {
        const parsed = parseTrendsLink(await browser.currentUrl());
        await checkRoute(session);
        session.selection = undefined;
        if (!parsed.ok || parsed.link.platform !== session.platform || parsed.link.kind === "short_link") return refused("invalid_link");
        session.selection = { url: parsed.link.canonicalUrl, key: randomUUID() };
        return ok({ state: "selected", url: session.selection.url });
      }
      const selected = session.selection;
      const current = parseTrendsLink(await browser.currentUrl());
      if (!selected || !current.ok || current.link.canonicalUrl !== selected.url) return refused("invalid_link");
      await checkRoute(session);
      if (!await saveLink(owner, selected)) return refused("unavailable");
      session.selection = undefined;
      return ok({ state: "shared" });
    } catch {
      void stop(session);
      return refused("unavailable");
    } finally { session.busy = false; }
  }

  return { command, configured: runtime.configured };
}
