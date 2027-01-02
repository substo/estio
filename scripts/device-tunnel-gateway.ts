import { StoRouter } from "../lib/device-tunnel/sto-router";
import { readRouteGrants, authorizedScope, verifyComputer, type RouteGrant } from "../lib/device-tunnel/sto-policy";
import type { BindingScope } from "../lib/device-tunnel/gateway-authorization";
import { createServer as createHttpServer, IncomingMessage, ServerResponse } from "node:http";
import { createServer as createTcpServer, Socket } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import db from "../lib/db";
import { finishInitialLogin } from "../lib/device-tunnel/initial-login";
import { maskIpAddress, verifyDeviceTunnelToken } from "../lib/device-tunnel/auth";
import { authorizeDeviceTunnelGatewayConnection, iphoneConnectionFilter } from "../lib/device-tunnel/gateway-authorization";
import { BoundedJtiReplayCache } from "../lib/device-tunnel/jti-replay-cache";
import { isAllowedTunnelTarget, parseAllowedTunnelSuffixes } from "../lib/device-tunnel/policy";
import { countsTowardSendProof, isAllowedStudioEgressTarget, STUDIO_EGRESS_IDLE_MS, STUDIO_EGRESS_MAX_STREAMS } from "../lib/device-tunnel/studio-egress-policy";
import { calculateTunnelSendProof, type TunnelSendSnapshot } from "../lib/device-tunnel/send-proof";
import { Socks5ConnectionState } from "../lib/device-tunnel/socks5-state";
import {
    attachLiveDeviceTunnelProxyState,
    DeviceTunnelStreamHealth,
} from "../lib/device-tunnel/stream-health";
import {
    registerDeviceTunnelGatewayNode,
    heartbeatDeviceTunnelGatewayNode,
    setDeviceTunnelGatewayNodeDrainState,
} from "../lib/device-tunnel/gateway-node-registry";
import {
    requireAuthoritativeDeviceTunnelTokenMode,
    testRoutePermitted,
    resolveDeviceTunnelCanary,
} from "../lib/device-tunnel/canary-control";
import {
    DEVICE_TUNNEL_TRUSTED_HOST_SUFFIXES_ENV,
    isDeviceTunnelAndroidTrustedHostname,
    parseDeviceTunnelGatewayHostSuffixes,
    validateTrustedDeviceTunnelGatewayUrl,
} from "../lib/device-tunnel/gateway-url";
import {
    acquireDeviceTunnelSessionLease,
    createPrismaDeviceTunnelLeaseStore,
    expireDeviceTunnelSessionLease,
    renewDeviceTunnelSessionLease,
} from "../lib/device-tunnel/session-lease";
import {
    RuntimeLeaseRenewalFence,
    validateDeviceTunnelRuntimeOwnership,
    type DeviceTunnelRuntimeOwnership,
} from "../lib/device-tunnel/runtime-ownership";
import { validateWhatsAppDeviceEgressStartupConfiguration } from "../lib/device-tunnel/startup-configuration";
import {
    isOperationalRequestAuthorized,
    readBoundedOperationalJson,
    readOperationalChangeReference,
    writeOperationalJson,
} from "../lib/device-tunnel/operational-http";
import { createDeviceTunnelBridgeControlClient } from "../lib/device-tunnel/bridge-control-client";
import { DeviceTunnelGatewayDrainController } from "../lib/device-tunnel/gateway-drain-control";
import { redactOperationalIdentifier } from "../lib/device-tunnel/operational-redaction";
import { createStudioDb } from "../lib/studio/db";
import { createDeviceStore } from "../lib/studio/trends/devices/store";
import { readTrendsRelayCapability } from "../lib/studio/trends/devices/relay-policy";
import { createStoreRelayAuthority } from "../lib/device-tunnel/trends-relay-authority";
import { createTrendsRelayManager, type RelayFrame, type TrendsRelayRoute } from "../lib/device-tunnel/trends-relay";
import { verifyTrendsRelayToken } from "../lib/device-tunnel/trends-relay-token";

const PORT = Math.max(Number(process.env.DEVICE_TUNNEL_GATEWAY_PORT || 3220), 1);
const INTERNAL_SECRET = String(process.env.DEVICE_TUNNEL_INTERNAL_SECRET || "").trim();
const STARTUP_CONFIGURATION = validateWhatsAppDeviceEgressStartupConfiguration();
if (STARTUP_CONFIGURATION.disabledReason) {
    // Disabled is a clean final state: PM2 is started with --stop-exit-codes 0.
    console.log(`[device tunnel gateway] disabled: ${STARTUP_CONFIGURATION.disabledReason} (no active canary or production scope); exiting`);
    process.exit(0);
}
const DISTRIBUTED_PLACEMENT = STARTUP_CONFIGURATION.distributedPlacement;
const CONFIGURED_GATEWAY_NODE_ID = String(process.env.DEVICE_TUNNEL_GATEWAY_NODE_ID || "").trim();
if (DISTRIBUTED_PLACEMENT && !CONFIGURED_GATEWAY_NODE_ID) {
    throw new Error("DEVICE_TUNNEL_GATEWAY_NODE_ID is required when distributed placement is enabled");
}
const GATEWAY_NODE_ID = CONFIGURED_GATEWAY_NODE_ID || "device-tunnel-gateway-single";
const RUNTIME_LEASE_ENFORCEMENT = STARTUP_CONFIGURATION.runtimeLeaseEnforcement;
const RUNTIME_OWNER_INSTANCE_ID = String(process.env.DEVICE_TUNNEL_RUNTIME_OWNER_INSTANCE_ID || "").trim();
if (RUNTIME_LEASE_ENFORCEMENT && !RUNTIME_OWNER_INSTANCE_ID) {
    throw new Error("DEVICE_TUNNEL_RUNTIME_OWNER_INSTANCE_ID is required when runtime lease enforcement is enabled");
}
const RUNTIME_LEASE_TTL_MS = Math.max(Number(process.env.DEVICE_TUNNEL_RUNTIME_LEASE_TTL_MS || 30_000), 10_000);
const RUNTIME_LEASE_RENEW_INTERVAL_MS = Math.min(
    Math.max(Number(process.env.DEVICE_TUNNEL_RUNTIME_LEASE_RENEW_INTERVAL_MS || 10_000), 1_000),
    Math.floor(RUNTIME_LEASE_TTL_MS / 2),
);
const GATEWAY_STARTED_AT = new Date();
const GATEWAY_GENERATION = randomUUID();
const GATEWAY_REGION = String(process.env.DEVICE_TUNNEL_GATEWAY_REGION || "default").trim() || "default";
const RAW_GATEWAY_PUBLIC_URL = String(process.env.DEVICE_TUNNEL_PUBLIC_URL || "").trim();
const GATEWAY_PUBLIC_URL = DISTRIBUTED_PLACEMENT
    ? validateTrustedDeviceTunnelGatewayUrl({
        value: RAW_GATEWAY_PUBLIC_URL,
        trustedHostSuffixes: parseDeviceTunnelGatewayHostSuffixes(process.env[DEVICE_TUNNEL_TRUSTED_HOST_SUFFIXES_ENV]),
        production: process.env.NODE_ENV === "production",
    })
    : RAW_GATEWAY_PUBLIC_URL || null;
if (DISTRIBUTED_PLACEMENT && !isDeviceTunnelAndroidTrustedHostname(new URL(String(GATEWAY_PUBLIC_URL)).hostname)) {
    throw new Error("Distributed gateway hostname is outside the Android estio.co trust boundary");
}
const GATEWAY_INTERNAL_URL = String(process.env.DEVICE_TUNNEL_GATEWAY_INTERNAL_URL || `http://127.0.0.1:${PORT}`).trim();
const GATEWAY_CAPACITY_SESSIONS = Math.max(Number(process.env.DEVICE_TUNNEL_GATEWAY_CAPACITY_SESSIONS || 100), 1);
const GATEWAY_VERSION = String(process.env.RELEASE_VERSION || process.env.npm_package_version || "").trim() || null;
const WHATSAPP_BRIDGE_URL = String(process.env.WHATSAPP_WEB_BRIDGE_URL || "http://127.0.0.1:3218").replace(/\/+$/, "");
const WHATSAPP_BRIDGE_SECRET = String(process.env.WHATSAPP_WEB_BRIDGE_SECRET || process.env.CRON_SECRET || "").trim();
const WHATSAPP_BRIDGE_CONTROL = createDeviceTunnelBridgeControlClient({
    baseUrl: WHATSAPP_BRIDGE_URL,
    secret: WHATSAPP_BRIDGE_SECRET,
});
const MAX_STREAMS_PER_DEVICE = Math.max(Number(process.env.DEVICE_TUNNEL_MAX_STREAMS || 64), 1);
const MAX_FRAME_BYTES = Math.max(Number(process.env.DEVICE_TUNNEL_MAX_FRAME_BYTES || 512 * 1024), 64 * 1024);
const ALLOWED_SUFFIXES = parseAllowedTunnelSuffixes(process.env.DEVICE_TUNNEL_ALLOWED_HOST_SUFFIXES);

type TunnelFrame = {
    type: string;
    streamId?: string;
    host?: string;
    port?: number;
    data?: string;
    ok?: boolean;
    error?: string;
    networkType?: string;
};

type ConnectedDevice = {
    bridgeInstance?: string | null;
    iphoneFilter: ReturnType<typeof iphoneConnectionFilter> | null;
    lastControlAt: number;
    bindingId: string;
    deviceId: string;
    locationId: string;
    assignmentEpoch: number;
    bridgeSessionId: string;
    ws: WebSocket | StoRouter;
    proxyServer: ReturnType<typeof createTcpServer>;
    proxyPort: number;
    proxyGeneration: string;
    /** Streams opened by the Studio listener; excluded from WhatsApp send-proof byte counters. */
    studioStreamIds: Set<string>;
    studioProxy: { server: ReturnType<typeof createTcpServer>; port: number; idleTimer: NodeJS.Timeout } | null;
    /**
     * The Trends relay's view of this tunnel (subtask 3). Its streams live in `trendsRelays`, never in `streams` or `studioStreamIds`, so
     * they cannot move WhatsApp send-proof counters and the WhatsApp and Studio listeners are untouched.
     */
    trendsRoute: TrendsRelayRoute;
    streamHealth: DeviceTunnelStreamHealth;
    streams: Map<string, Socket>;
    pendingOpen: Map<string, NodeJS.Timeout>;
    bytesToDevice: bigint;
    bytesFromDevice: bigint;
    lastBrowserTrafficAt: Date | null;
    proofStarts: Map<string, TunnelSendSnapshot>;
    ownership: DeviceTunnelRuntimeOwnership | null;
    leaseExpiresAt: Date | null;
    renewalFence: RuntimeLeaseRenewalFence;
    renewalInFlight: boolean;
    distributedPlacement: boolean;
    runtimeLeaseEnforcement: boolean;
    authorizationExpiresAt: Date | null;
};

const devicesByBridgeSession = new Map<string, ConnectedDevice>();
/**
 * The restricted Trends relay (subtask 3). It confirms every lease through the Studio SQL fence with this process's own database client.
 * The Trends switches (STUDIO_TRENDS_DEVICES_*, STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED) are read from this process's environment for the
 * same fence. A gateway that does not have them refuses every Trends lease. That is the safe direction.
 */
const trendsDeviceStore = createDeviceStore({ db: createStudioDb(db as any) });
const trendsRelays = createTrendsRelayManager({
    authority: createStoreRelayAuthority(trendsDeviceStore),
    log: (event, detail) => console.info("[Device Tunnel] Trends relay", { event, ...(detail || {}) }),
});
/** A paired Mac's relay socket, by lease id. One socket per lease. */
type MacRelayRoute = TrendsRelayRoute & { ws: WebSocket; openDeadline: NodeJS.Timeout | null };
const macRelayRoutes = new Map<string, MacRelayRoute>();
const leaseStore = createPrismaDeviceTunnelLeaseStore(db as any);
const configuredJtiCacheEntries = Number(process.env.DEVICE_TUNNEL_JTI_CACHE_MAX_ENTRIES || 10_000);
const consumedTunnelJtis = new BoundedJtiReplayCache(
    Number.isSafeInteger(configuredJtiCacheEntries) && configuredJtiCacheEntries > 0 ? configuredJtiCacheEntries : 10_000,
);

function isInternalAuthorized(req: IncomingMessage) {
    return isOperationalRequestAuthorized({ request: req, headerName: "x-device-tunnel-secret", secret: INTERNAL_SECRET });
}

function json(res: ServerResponse, status: number, payload: unknown) {
    writeOperationalJson(res, status, payload);
}

function extractBearer(req: IncomingMessage) {
    return String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
}

async function ensureWhatsAppBrowserStarted(sessionId: string, locationId: string, ownership: DeviceTunnelRuntimeOwnership | null) {
    const instance = await WHATSAPP_BRIDGE_CONTROL.startSession({ sessionId, locationId, ownership });
    console.info("[Device Tunnel] Requested WhatsApp browser start", {
        sessionRef: redactOperationalIdentifier(sessionId, "session"),
    });
    return instance;
}

async function stopFencedWhatsAppBrowser(device: ConnectedDevice) {
    if (!device.ownership) return;
    await WHATSAPP_BRIDGE_CONTROL.fenceSession({
        sessionId: device.bridgeSessionId,
        ownership: device.ownership,
    }).catch(() => false);
}

async function readSmallJson(req: IncomingMessage) {
    return readBoundedOperationalJson(req, 16 * 1024);
}

function sendFrame(device: ConnectedDevice, frame: TunnelFrame) {
    if (
        device.runtimeLeaseEnforcement
        && (
            !device.renewalFence.canAcceptWork
            || !device.leaseExpiresAt
            || device.leaseExpiresAt <= new Date()
            || (device.authorizationExpiresAt !== null && device.authorizationExpiresAt <= new Date())
        )
    ) {
        throw new Error("Device tunnel runtime ownership was fenced");
    }
    if (device.ws.readyState !== WebSocket.OPEN) throw new Error("Device tunnel is disconnected");
    const serialized = JSON.stringify(frame);
    if (Buffer.byteLength(serialized) > MAX_FRAME_BYTES) throw new Error("Tunnel frame exceeds configured limit");
    device.ws.send(serialized);
}

async function hasCurrentRuntimeOwnership(device: ConnectedDevice) {
    if (device.iphoneFilter) {
        const authorized = await db.deviceTunnelBinding.findFirst({
            where: device.iphoneFilter, select: { id: true },
        }).catch(() => null);
        if (!authorized || device.ws.readyState !== WebSocket.OPEN
            || devicesByBridgeSession.get(device.bridgeSessionId) !== device) return false;
    }
    if (!device.runtimeLeaseEnforcement) return true;
    if (
        !device.ownership
        || !device.renewalFence.canAcceptWork
        || !device.leaseExpiresAt
        || device.leaseExpiresAt <= new Date()
        || (device.authorizationExpiresAt !== null && device.authorizationExpiresAt <= new Date())
    ) {
        return false;
    }
    return validateDeviceTunnelRuntimeOwnership({ db: db as any, ownership: device.ownership }).catch(() => false);
}

function runtimeLeaseFilter(device: ConnectedDevice) {
    return device.ownership ? {
        sessionLease: {
            is: {
                gatewayNodeId: device.ownership.gatewayNodeId,
                ownerInstanceId: device.ownership.ownerInstanceId,
                epoch: device.ownership.leaseEpoch,
                state: "active",
                expiresAt: { gt: new Date() },
            },
        },
    } : {};
}

function closeStream(device: ConnectedDevice, streamId: string, notifyDevice = true) {
    const stream = device.streams.get(streamId);
    device.streams.delete(streamId);
    device.studioStreamIds.delete(streamId);
    const pending = device.pendingOpen.get(streamId);
    if (pending) clearTimeout(pending);
    device.pendingOpen.delete(streamId);
    stream?.destroy();
    if (notifyDevice && (stream || pending) && device.ws.readyState === WebSocket.OPEN) {
        device.ws.send(JSON.stringify({ type: "close", streamId }));
    }
}

function closeStudioProxy(device: Pick<ConnectedDevice, "studioProxy" | "streams" | "studioStreamIds">) {
    const studio = device.studioProxy;
    if (!studio) return;
    device.studioProxy = null;
    clearTimeout(studio.idleTimer);
    studio.server.close();
}

/** "whatsapp" is the session listener; "studio" is the isolated read-only YouTube listener (own allowlist, own caps, uncounted). */
function createSocksProxy(deviceBase: Omit<ConnectedDevice, "proxyServer" | "proxyPort">, mode: "whatsapp" | "studio" = "whatsapp") {
    const proxyServer = createTcpServer((socket) => {
        socket.pause();
        void hasCurrentRuntimeOwnership(deviceBase as ConnectedDevice).then((owned) => {
            if (!owned || (deviceBase.ws instanceof StoRouter && (!deviceBase.ws.initialized || !deviceBase.ws.usable))) return socket.destroy();
            const state = new Socks5ConnectionState();
            let buffer = Buffer.alloc(0);
            let streamId = "";

            const fail = (replyCode = 0x01) => {
                if (state.shouldWriteFailure(Boolean(streamId && deviceBase.pendingOpen.has(streamId)))) {
                    socket.write(Buffer.from([0x05, replyCode, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                }
                socket.destroy();
                if (streamId) closeStream(deviceBase as ConnectedDevice, streamId);
            };

            socket.on("data", (chunk) => {
                const chunkBuffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                if (state.isStreaming) {
                    try {
                        if (mode === "whatsapp") {
                            deviceBase.bytesToDevice += BigInt(chunkBuffer.length);
                            deviceBase.lastBrowserTrafficAt = new Date();
                        }
                        sendFrame(deviceBase as ConnectedDevice, { type: "data", streamId, data: chunkBuffer.toString("base64") });
                    } catch {
                        fail();
                    }
                    return;
                }

                buffer = Buffer.concat([buffer, chunkBuffer]);
                while (buffer.length) {
                    if (state.phase === "greeting") {
                        if (buffer.length < 2) return;
                        const methodsLength = buffer[1];
                        if (buffer.length < 2 + methodsLength) return;
                        const supportsNoAuth = buffer.subarray(2, 2 + methodsLength).includes(0x00);
                        buffer = buffer.subarray(2 + methodsLength);
                        socket.write(Buffer.from([0x05, supportsNoAuth ? 0x00 : 0xff]));
                        if (!supportsNoAuth) return socket.destroy();
                        state.acceptGreeting();
                        continue;
                    }

                    if (buffer.length < 5) return;
                    if (buffer[0] !== 0x05 || buffer[1] !== 0x01 || buffer[2] !== 0x00) return fail(0x07);
                    const addressType = buffer[3];
                    if (addressType !== 0x03) return fail(0x08);
                    const hostLength = buffer[4];
                    const requestLength = 5 + hostLength + 2;
                    if (buffer.length < requestLength) return;
                    const host = buffer.subarray(5, 5 + hostLength).toString("utf8");
                    const port = buffer.readUInt16BE(5 + hostLength);
                    buffer = buffer.subarray(requestLength);
                    if (!(mode === "studio" ? isAllowedStudioEgressTarget(host, port) : isAllowedTunnelTarget({ host, port, allowedSuffixes: ALLOWED_SUFFIXES }))) return fail(0x02);
                    if (deviceBase.streams.size >= MAX_STREAMS_PER_DEVICE || (mode === "studio" && deviceBase.studioStreamIds.size >= STUDIO_EGRESS_MAX_STREAMS)) return fail(0x01);

                    streamId = randomUUID();
                    deviceBase.streams.set(streamId, socket);
                    if (mode === "studio") deviceBase.studioStreamIds.add(streamId);
                    // SOCKS clients wait for the success response before sending TLS.
                    // Mark the request as a byte stream before resuming the socket so
                    // encrypted application data is never parsed as a second handshake.
                    state.acceptConnectRequest();
                    socket.pause();
                    const timeout = setTimeout(() => {
                        const reconnectRequired = deviceBase.streamHealth.recordOpenTimeout();
                        fail(0x04);
                        if (reconnectRequired) {
                            console.warn("[Device Tunnel] Stream health forced phone reconnect", {
                                sessionRef: redactOperationalIdentifier(deviceBase.bridgeSessionId, "session"),
                                code: "TUNNEL_STREAM_OPEN_CIRCUIT",
                            });
                            if (deviceBase.ws instanceof StoRouter && deviceBase.ws.route !== "server") {
                                deviceBase.ws.remove(deviceBase.ws.route);
                            } else void disconnectDevice(deviceBase as ConnectedDevice, "Tunnel stream health check failed");
                        }
                    }, 20_000);
                    deviceBase.pendingOpen.set(streamId, timeout);
                    try {
                        sendFrame(deviceBase as ConnectedDevice, { type: "open", streamId, host, port });
                    } catch {
                        return fail(0x01);
                    }
                    return;
                }
            });

            socket.on("close", () => {
                if (streamId) closeStream(deviceBase as ConnectedDevice, streamId);
            });
            socket.on("error", () => undefined);
            socket.resume();
        }).catch(() => socket.destroy());
    });
    return proxyServer;
}

async function disconnectDevice(device: ConnectedDevice, reason: string) {
    const isCurrentConnection = devicesByBridgeSession.get(device.bridgeSessionId) === device;
    if (isCurrentConnection) devicesByBridgeSession.delete(device.bridgeSessionId);
    device.renewalFence.fence();
    // A lost or replaced tunnel ends every Trends listener on it at once and stops the phone's Trends leases. No fallback, no reopen.
    void trendsRelays.routeLost(device.trendsRoute, isCurrentConnection ? "route_lost" : "route_changed");
    for (const streamId of Array.from(device.streams.keys())) closeStream(device, streamId, false);
    device.proxyServer.close();
    closeStudioProxy(device);
    if (device.ws.readyState === WebSocket.OPEN) {
        device.ws.close(
            device.runtimeLeaseEnforcement ? 4002 : 4003,
            device.runtimeLeaseEnforcement ? "Runtime ownership ended" : "Tunnel reconnect required",
        );
    }
    if (!isCurrentConnection) return;
    if (device.runtimeLeaseEnforcement) await stopFencedWhatsAppBrowser(device);
    await (db as any).deviceTunnelBinding.updateMany({
        where: {
            id: device.bindingId,
            deviceId: device.deviceId,
            assignmentEpoch: device.assignmentEpoch,
            desiredState: "active",
            status: { not: "revoked" },
            ...device.iphoneFilter,
            ...(device.distributedPlacement ? { gatewayNodeId: GATEWAY_NODE_ID } : {}),
            ...(device.ownership ? {
                sessionLease: {
                    is: {
                        ownerInstanceId: device.ownership.ownerInstanceId,
                        epoch: device.ownership.leaseEpoch,
                    },
                },
            } : {}),
        },
        data: {
            status: "offline", stoRoute: null, stoMobileOnline: false,
            ...(device.iphoneFilter ? { lastDeviceRuntimeState: "stopped" } : {}),
            lastError: reason,
            ...(!device.distributedPlacement ? { gatewayNodeId: null } : {}),
        },
    }).catch(() => undefined);
    if (device.ownership) {
        if (device.iphoneFilter && device.leaseExpiresAt
            && (reason === "Device tunnel disconnected" || reason === "Device tunnel websocket failed")) {
            await finishInitialLogin(db, device.ownership, Math.min(
                device.leaseExpiresAt.getTime(), device.authorizationExpiresAt?.getTime() ?? Infinity,
            )).catch(() => undefined);
        }
        await expireDeviceTunnelSessionLease({
            store: leaseStore,
            locationId: device.locationId,
            sessionId: device.ownership.sessionId,
            bindingId: device.bindingId,
            gatewayNodeId: GATEWAY_NODE_ID,
            assignmentEpoch: device.assignmentEpoch,
            ownerInstanceId: device.ownership.ownerInstanceId,
            epoch: device.ownership.leaseEpoch,
        }).catch(() => false);
    }
}

async function acceptDevice(ws: WebSocket, req: IncomingMessage) {
    const token = extractBearer(req);
    const tokenPayload = verifyDeviceTunnelToken(token, GATEWAY_NODE_ID);
    const placementMode = tokenPayload.placementMode || "compatibility";
    const canary = resolveDeviceTunnelCanary({
        locationId: tokenPayload.locationId,
        sessionId: tokenPayload.sessionId,
        bindingId: tokenPayload.bindingId,
        gatewayNodeId: GATEWAY_NODE_ID,
    });
    if (!testRoutePermitted(tokenPayload.deviceId, canary.active)) throw new Error("Outside approved test route");
    const distributedPlacement = requireAuthoritativeDeviceTunnelTokenMode({
        canary,
        placementMode,
        gatewayPublicUrl: GATEWAY_PUBLIC_URL,
    });
    if (distributedPlacement) {
        if (!DISTRIBUTED_PLACEMENT || !RUNTIME_LEASE_ENFORCEMENT) {
            throw new Error("Distributed canary placement is not active on this gateway");
        }
    }
    const runtimeLeaseEnforcement = distributedPlacement && RUNTIME_LEASE_ENFORCEMENT;
    const binding = await authorizeDeviceTunnelGatewayConnection({
        db: db as any,
        token: tokenPayload,
        gatewayNodeId: GATEWAY_NODE_ID,
        distributedPlacement,
    });
    if (!consumedTunnelJtis.consume(tokenPayload.jti, tokenPayload.exp)) {
        throw new Error("Tunnel token was already used");
    }

    // The phone is one candidate for an opted-in binding, never a new
    // browser owner. Its short-lived grant still goes through every check above.
    if (binding.stoPolicyId && binding.stoEpoch === binding.assignmentEpoch) {
        const owner = devicesByBridgeSession.get(binding.session.sessionId);
        if (!distributedPlacement || !(owner?.ws instanceof StoRouter) ||
            owner.ws.policy !== binding.stoPolicyId || !await hasCurrentRuntimeOwnership(owner)) {
            throw new Error("Route not yet available");
        }
        owner.ws.attach("mobile", ws);
        return;
    }
    await startBinding(ws, req, tokenPayload, binding, distributedPlacement, runtimeLeaseEnforcement,
        distributedPlacement ? canary.authorizationExpiresAt : null);
}

async function startBinding(ws: WebSocket | StoRouter, req: IncomingMessage | null,
    tokenPayload: BindingScope, binding: any, distributedPlacement: boolean,
    runtimeLeaseEnforcement: boolean, authorizationExpiresAt: Date | null) {
    const existing = devicesByBridgeSession.get(binding.session.sessionId);
    if (existing) {
        existing.ws.close(4001, "Replaced by a newer device connection");
        await disconnectDevice(existing, "Tunnel connection replaced");
    }

    const acquiredLease = runtimeLeaseEnforcement
        ? await acquireDeviceTunnelSessionLease({
            store: leaseStore,
            locationId: binding.locationId,
            sessionId: tokenPayload.sessionId,
            bindingId: binding.id,
            gatewayNodeId: GATEWAY_NODE_ID,
            assignmentEpoch: tokenPayload.assignmentEpoch,
            ownerInstanceId: RUNTIME_OWNER_INSTANCE_ID,
            ttlMs: RUNTIME_LEASE_TTL_MS,
        })
        : null;
    if (runtimeLeaseEnforcement && !acquiredLease) {
        throw new Error("Device tunnel runtime ownership is unavailable");
    }
    const ownership: DeviceTunnelRuntimeOwnership | null = acquiredLease ? {
        locationId: binding.locationId,
        sessionId: tokenPayload.sessionId,
        bindingId: binding.id,
        gatewayNodeId: GATEWAY_NODE_ID,
        assignmentEpoch: tokenPayload.assignmentEpoch,
        ownerInstanceId: acquiredLease.ownerInstanceId,
        leaseEpoch: acquiredLease.epoch,
    } : null;

    const streams = new Map<string, Socket>();
    const pendingOpen = new Map<string, NodeJS.Timeout>();
    let device: ConnectedDevice;
    const renewalFence = new RuntimeLeaseRenewalFence(2, () => {
        void disconnectDevice(device, "Two consecutive runtime lease renewals were missed");
    });
    const iphone = binding.device.platform === "ios";
    const base = {
        iphoneFilter: ws instanceof StoRouter ? {
            ...iphoneConnectionFilter(tokenPayload, binding.reconnectGeneration),
            device: { ...iphoneConnectionFilter(tokenPayload, binding.reconnectGeneration).device, platform: binding.device.platform },
            stoPolicyId: ws.policy, stoEpoch: binding.assignmentEpoch,
        } : iphone ? iphoneConnectionFilter(tokenPayload, binding.reconnectGeneration) : null,
        lastControlAt: Date.now(),
        bindingId: binding.id,
        deviceId: binding.deviceId,
        locationId: binding.locationId,
        assignmentEpoch: tokenPayload.assignmentEpoch,
        bridgeSessionId: binding.session.sessionId,
        ws,
        streams,
        pendingOpen,
        bytesToDevice: BigInt(0),
        bytesFromDevice: BigInt(0),
        lastBrowserTrafficAt: null,
        proofStarts: new Map(),
        ownership,
        leaseExpiresAt: acquiredLease?.expiresAt || null,
        renewalFence,
        renewalInFlight: false,
        distributedPlacement,
        runtimeLeaseEnforcement,
        authorizationExpiresAt,
        proxyGeneration: randomUUID(),
        studioStreamIds: new Set<string>(),
        studioProxy: null,
        trendsRoute: undefined as unknown as TrendsRelayRoute,
        streamHealth: new DeviceTunnelStreamHealth(3),
    };
    const proxyServer = createSocksProxy(base);
    proxyServer.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
        proxyServer.once("listening", resolve);
        proxyServer.once("error", reject);
    });
    const address = proxyServer.address();
    if (!address || typeof address === "string") throw new Error("Failed to bind tunnel proxy");
    // The SOCKS server closes over `base`, so runtime lease renewals must update
    // that same object. Copying here leaves the proxy with the initial
    // leaseExpiresAt and makes every new stream fail once the first TTL elapses.
    device = attachLiveDeviceTunnelProxyState(base, { proxyServer, proxyPort: address.port });
    device.trendsRoute = {
        kind: "android_relay",
        deviceId: binding.deviceId,
        locationId: binding.locationId,
        boundLeaseId: null,
        // Set from the phone's hello. 0 until it reports the capability. An app without it never carries Trends streams.
        relayProtocol: 0,
        isOpen: () => ws.readyState === WebSocket.OPEN && devicesByBridgeSession.get(device.bridgeSessionId) === device,
        send: (frame: RelayFrame) => sendFrame(device, frame as TunnelFrame),
        bufferedAmount: () => ws.bufferedAmount,
    };

    devicesByBridgeSession.set(device.bridgeSessionId, device);
    const forwardedFor = String(req?.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const egressIpMasked = req ? maskIpAddress(forwardedFor || String(req.socket.remoteAddress || "")) : null;
    const connected = await (db as any).deviceTunnelBinding.updateMany({
        where: {
            id: binding.id,
            deviceId: tokenPayload.deviceId,
            sessionId: tokenPayload.sessionId,
            locationId: tokenPayload.locationId,
            assignmentEpoch: tokenPayload.assignmentEpoch,
            ...(distributedPlacement ? { gatewayNodeId: GATEWAY_NODE_ID } : {}),
            ...runtimeLeaseFilter(device),
            ...device.iphoneFilter,
        },
        data: {
            ...(iphone && !(ws instanceof StoRouter) ? {
                lastDeviceRuntimeState: "connected",
                lastReconnectErrorCode: null,
                ...(binding.reconnectGeneration > 0 ? { lastReconnectAttemptedAt: new Date() } : {}),
            } : {}),
            status: ws instanceof StoRouter ? "offline" : "online",
            ...(!distributedPlacement ? { gatewayNodeId: GATEWAY_NODE_ID } : {}),
            egressIpMasked,
            stoRoute: null,
            stoMobileOnline: false,
            ...(ws instanceof StoRouter ? { networkType: null, lastVerifiedAt: null, lastProofMessageHash: null,
                lastProofBytesToDevice: null, lastProofBytesFromDevice: null } : {}),
            lastConnectedAt: new Date(),
            lastSeenAt: new Date(),
            lastError: null,
        },
    });
    if (Number(connected?.count || 0) !== 1 || ws.readyState !== WebSocket.OPEN) {
        await disconnectDevice(device, "Tunnel assignment changed during connection");
        throw new Error("Tunnel assignment changed during connection");
    }
    console.info("[Device Tunnel] Phone relay connected", {
        bindingRef: redactOperationalIdentifier(binding.id, "binding"),
        deviceRef: redactOperationalIdentifier(binding.deviceId, "device"),
        sessionRef: redactOperationalIdentifier(device.bridgeSessionId, "session"),
        gatewayNodeRef: redactOperationalIdentifier(GATEWAY_NODE_ID, "gateway"),
    });
    void (async () => {
        if (ws instanceof StoRouter && (!await ws.initialRoute() || !await hasCurrentRuntimeOwnership(device))) return;
        // Preserve an explicit Disconnect even if a network change renews the lease.
        if (binding.session.status === "disconnected" && binding.session.isDefaultOutbound === false) return;
        device.bridgeInstance = await ensureWhatsAppBrowserStarted(device.bridgeSessionId, binding.locationId, device.ownership);
    })().catch((error) => {
        console.warn(
            "[Device Tunnel] Failed to start WhatsApp browser",
            {
                sessionRef: redactOperationalIdentifier(device.bridgeSessionId, "session"),
                code: "BRIDGE_START_FAILED",
            },
        );
        if (runtimeLeaseEnforcement) void disconnectDevice(device, "WhatsApp browser ownership start failed");
    });

    ws.on("message", async (raw: WebSocket.RawData) => {
        if (
            device.runtimeLeaseEnforcement
            && (
                !device.renewalFence.canAcceptWork
                || !device.leaseExpiresAt
                || device.leaseExpiresAt <= new Date()
                || (device.authorizationExpiresAt !== null && device.authorizationExpiresAt <= new Date())
            )
        ) {
            void disconnectDevice(device, "Runtime lease expired or was fenced");
            return;
        }
        if (raw instanceof Buffer && raw.length > MAX_FRAME_BYTES) return ws.close(1009, "Frame too large");
        let frame: TunnelFrame;
        try {
            frame = JSON.parse(raw.toString());
        } catch {
            return ws.close(1003, "Invalid frame");
        }
        const streamId = String(frame.streamId || "");
        if (frame.type === "hello" && !iphone) {
            device.trendsRoute.relayProtocol = readTrendsRelayCapability((frame as { trendsRelay?: unknown }).trendsRelay)?.protocolVersion ?? 0;
        }
        // A Trends stream's frames never reach the WhatsApp code below: no send-proof counter, no WhatsApp stream map.
        if (streamId && trendsRelays.handleFrame(device.trendsRoute, frame as RelayFrame)) return;
        if (frame.type === "hello" || frame.type === "pong") {
            const observed = await (db as any).deviceTunnelBinding.updateMany({
                where: {
                    id: binding.id,
                    assignmentEpoch: device.assignmentEpoch,
                    ...(device.distributedPlacement ? { gatewayNodeId: GATEWAY_NODE_ID } : {}),
                    ...runtimeLeaseFilter(device),
                    ...device.iphoneFilter,
                },
                data: {
                    status: "online",
                    lastSeenAt: new Date(),
                    ...(frame.networkType ? { networkType: String(frame.networkType).slice(0, 32) } : {}),
                },
            }).catch(() => null);
            if (Number(observed?.count || 0) === 1) device.lastControlAt = Date.now();
            if ((iphone || device.runtimeLeaseEnforcement) && Number(observed?.count || 0) !== 1) {
                void disconnectDevice(device, "Runtime ownership was fenced");
            }
            return;
        }
        if (!streamId || !device.streams.has(streamId)) return;
        const socket = device.streams.get(streamId)!;
        if (frame.type === "open_result") {
            const pending = device.pendingOpen.get(streamId);
            if (pending) clearTimeout(pending);
            device.pendingOpen.delete(streamId);
            // An explicit response proves that the control tunnel is responsive,
            // even when Android could not open this particular destination.
            // Destination/DNS failures must not tear down the entire STO route.
            device.streamHealth.recordOpenResponse();
            if (!frame.ok) {
                device.streams.delete(streamId);
                device.studioStreamIds.delete(streamId);
                socket.end(Buffer.from([0x05, 0x04, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                return;
            }
            socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            socket.resume();
            return;
        }
        if (frame.type === "data" && frame.data) {
            const data = Buffer.from(frame.data, "base64");
            if (data.length > MAX_FRAME_BYTES) return closeStream(device, streamId);
            if (countsTowardSendProof(device.studioStreamIds, streamId)) device.bytesFromDevice += BigInt(data.length);
            socket.write(data);
            return;
        }
        if (frame.type === "close") closeStream(device, streamId, false);
    });

    ws.on("close", () => {
        if (devicesByBridgeSession.get(device.bridgeSessionId) === device)
            void disconnectDevice(device, "Device tunnel disconnected");
    });
    ws.on("error", () => void disconnectDevice(device, "Device tunnel websocket failed"));
    ws.send(JSON.stringify({ type: "ready", bindingId: binding.id, gatewayNodeId: GATEWAY_NODE_ID }));
}

/**
 * A paired Mac's relay socket (subtask 3). The Mac proves a 60-second, single-use token the app issued for one active device_relay lease
 * of exactly that Mac. The gateway repeats the SQL fence, then waits for the app to open the listener. No WhatsApp state is involved.
 */
async function acceptMacRelay(ws: WebSocket, req: IncomingMessage) {
    const claims = verifyTrendsRelayToken(extractBearer(req));
    if (!consumedTunnelJtis.consume(claims.jti, claims.exp)) throw new Error("Relay token was already used");
    const fence = await createStoreRelayAuthority(trendsDeviceStore).verify({
        locationId: claims.locationId, leaseId: claims.leaseId, expectedVersion: claims.grantVersion, deviceKind: "mac_companion", deviceId: claims.deviceId,
    });
    if (!fence.ok || fence.check.principal.app !== claims.app || trendsRelays.status(claims.leaseId).state === "closed") throw new Error("Relay lease is not usable");
    const previous = macRelayRoutes.get(claims.leaseId);
    if (previous) {
        // A second socket for the same lease replaces the first: the old listener closes and the lease never reopens.
        macRelayRoutes.delete(claims.leaseId);
        void trendsRelays.routeLost(previous, "route_changed");
        previous.ws.close(4001, "Replaced");
    }
    const route: MacRelayRoute = {
        kind: "mac_companion",
        deviceId: claims.deviceId,
        locationId: claims.locationId,
        boundLeaseId: claims.leaseId,
        // The token was issued only after the SQL fence confirmed the Mac's reported capability.
        relayProtocol: claims.protocol,
        ws,
        openDeadline: null,
        isOpen: () => ws.readyState === WebSocket.OPEN && macRelayRoutes.get(claims.leaseId) === route,
        send: (frame: RelayFrame) => {
            if (ws.readyState !== WebSocket.OPEN) throw new Error("Relay socket is closed");
            const serialized = JSON.stringify(frame);
            if (Buffer.byteLength(serialized) > MAX_FRAME_BYTES) throw new Error("Tunnel frame exceeds configured limit");
            ws.send(serialized);
        },
        bufferedAmount: () => ws.bufferedAmount,
    };
    macRelayRoutes.set(claims.leaseId, route);
    // The app must open the listener soon after the Mac connects, or the socket closes.
    route.openDeadline = setTimeout(() => { if (macRelayRoutes.get(claims.leaseId) === route && !trendsRelays.carries(route)) ws.close(4008, "No listener"); }, 60_000);
    route.openDeadline.unref?.();
    ws.on("message", (raw) => {
        if (raw instanceof Buffer && raw.length > MAX_FRAME_BYTES) return ws.close(1009, "Frame too large");
        let frame: RelayFrame;
        try { frame = JSON.parse(raw.toString()); } catch { return ws.close(1003, "Invalid frame"); }
        if (frame.type === "hello" || frame.type === "pong" || frame.type === "ping") return;
        trendsRelays.handleFrame(route, frame);
    });
    const gone = () => {
        if (route.openDeadline) clearTimeout(route.openDeadline);
        if (macRelayRoutes.get(claims.leaseId) === route) macRelayRoutes.delete(claims.leaseId);
        void trendsRelays.routeLost(route, "route_lost");
    };
    ws.on("close", gone);
    ws.on("error", gone);
    ws.send(JSON.stringify({ type: "ready", leaseId: claims.leaseId }));
}

const server = createHttpServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    if (url.pathname === "/health") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        return json(res, 200, {
            ok: true,
            gatewayNodeId: GATEWAY_NODE_ID,
            gatewayGeneration: GATEWAY_GENERATION,
            connectedDevices: devicesByBridgeSession.size,
            status: drainController.isDraining ? "draining" : "online",
            acceptingConnections: !drainController.isDraining,
        });
    }
    if (url.pathname === "/admin/drain" && req.method === "POST") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const changeRef = readOperationalChangeReference(req);
        if (!changeRef) return json(res, 400, { error: "A valid change reference is required" });
        const changed = await drainGateway(false);
        console.info("[Device Tunnel] Gateway drain requested", {
            gatewayNodeRef: redactOperationalIdentifier(GATEWAY_NODE_ID, "gateway"),
            changeRef: redactOperationalIdentifier(changeRef, "change"),
            changed,
        });
        return json(res, changed ? 200 : 409, {
            ok: changed,
            gatewayNodeId: GATEWAY_NODE_ID,
            gatewayGeneration: GATEWAY_GENERATION,
            status: "draining",
        });
    }
    if (url.pathname === "/admin/resume" && req.method === "POST") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const changeRef = readOperationalChangeReference(req);
        if (!changeRef) return json(res, 400, { error: "A valid change reference is required" });
        const changed = await resumeGateway();
        console.info("[Device Tunnel] Gateway resume requested", {
            gatewayNodeRef: redactOperationalIdentifier(GATEWAY_NODE_ID, "gateway"),
            changeRef: redactOperationalIdentifier(changeRef, "change"),
            changed,
        });
        return json(res, changed ? 200 : 409, {
            ok: changed,
            gatewayNodeId: GATEWAY_NODE_ID,
            gatewayGeneration: GATEWAY_GENERATION,
            status: changed ? "online" : "draining",
        });
    }
    const proofStartMatch = url.pathname.match(/^\/sessions\/([^/]+)\/send-proof-start$/);
    if (proofStartMatch && req.method === "POST") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const bridgeSessionId = decodeURIComponent(proofStartMatch[1]);
        const device = devicesByBridgeSession.get(bridgeSessionId);
        if (!device || device.ws.readyState !== WebSocket.OPEN) {
            return json(res, 503, { error: "Assigned phone tunnel is offline" });
        }
        if (!await hasCurrentRuntimeOwnership(device)) {
            void disconnectDevice(device, "Runtime ownership was fenced");
            return json(res, 503, { error: "Device tunnel runtime ownership is unavailable" });
        }
        if (device.ws instanceof StoRouter && !device.ws.usable) return json(res, 503, { error: "Route changing" });
        const now = new Date();
        for (const [nonce, snapshot] of device.proofStarts) {
            if (now.getTime() - snapshot.startedAt.getTime() > 120_000) device.proofStarts.delete(nonce);
        }
        const proofNonce = randomUUID();
        device.proofStarts.set(proofNonce, {
            startedAt: now,
            bytesToDevice: device.bytesToDevice,
            bytesFromDevice: device.bytesFromDevice,
        });
        return json(res, 200, { proofNonce });
    }
    const proofMatch = url.pathname.match(/^\/sessions\/([^/]+)\/verify-send$/);
    if (proofMatch && req.method === "POST") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const bridgeSessionId = decodeURIComponent(proofMatch[1]);
        const device = devicesByBridgeSession.get(bridgeSessionId);
        if (!device || device.ws.readyState !== WebSocket.OPEN) {
            return json(res, 503, { error: "Assigned phone tunnel is offline" });
        }
        if (!await hasCurrentRuntimeOwnership(device)) {
            void disconnectDevice(device, "Runtime ownership was fenced");
            return json(res, 503, { error: "Device tunnel runtime ownership is unavailable" });
        }
        const body = await readSmallJson(req).catch(() => null);
        const messageId = String(body?.messageId || "").trim();
        const proofNonce = String(body?.proofNonce || "").trim();
        if (!messageId || !proofNonce) return json(res, 400, { error: "Missing messageId or proofNonce" });
        const snapshot = device.proofStarts.get(proofNonce);
        device.proofStarts.delete(proofNonce);
        if (!snapshot) {
            return json(res, 409, { error: "Send proof window expired" });
        }
        const trafficAt = device.lastBrowserTrafficAt;
        const traffic = calculateTunnelSendProof({
            snapshot,
            now: new Date(),
            lastBrowserTrafficAt: trafficAt,
            bytesToDevice: device.bytesToDevice,
            bytesFromDevice: device.bytesFromDevice,
        });
        if (!traffic || !trafficAt) {
            return json(res, 409, { error: "No browser traffic crossed the phone tunnel during this send" });
        }
        const { bytesToDevice, bytesFromDevice } = traffic;
        const verifiedAt = new Date();
        const messageHash = createHash("sha256").update(messageId).digest("hex").slice(0, 16);
        const persisted = await (db as any).deviceTunnelBinding.updateMany({
            where: {
                id: device.bindingId,
                locationId: device.locationId,
                ...(device.ownership ? { sessionId: device.ownership.sessionId } : {}),
                gatewayNodeId: GATEWAY_NODE_ID,
                assignmentEpoch: device.assignmentEpoch,
                ...runtimeLeaseFilter(device),
                ...device.iphoneFilter,
                ...(device.ws instanceof StoRouter ? { stoRoute: device.ws.route } : {}),
            },
            data: {
                lastTrafficAt: trafficAt,
                lastVerifiedAt: verifiedAt,
                lastProofMessageHash: messageHash,
                lastProofBytesToDevice: bytesToDevice,
                lastProofBytesFromDevice: bytesFromDevice,
            },
        }).catch(() => null);
        if (Number(persisted?.count || 0) !== 1) return json(res, 409, { error: "Tunnel ownership changed before proof persistence" });
        const binding = await (db as any).deviceTunnelBinding.findUnique({
            where: { id: device.bindingId },
            select: { egressIpMasked: true, networkType: true, gatewayNodeId: true },
        }).catch(() => null);
        if (!binding) return json(res, 500, { error: "Could not read tunnel send proof" });
        return json(res, 200, {
            verified: true,
            verifiedAt: verifiedAt.toISOString(),
            trafficAt: trafficAt.toISOString(),
            messageHash,
            bytesToDevice: bytesToDevice.toString(),
            bytesFromDevice: bytesFromDevice.toString(),
            egressIpMasked: binding.egressIpMasked,
            networkType: binding.networkType,
            gatewayNodeId: binding.gatewayNodeId,
        });
    }
    const sessionMatch = url.pathname.match(/^\/sessions\/([^/]+)$/);
    if (sessionMatch && req.method === "GET") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const bridgeSessionId = decodeURIComponent(sessionMatch[1]);
        const device = devicesByBridgeSession.get(bridgeSessionId);
        if (!device || device.ws.readyState !== WebSocket.OPEN) {
            return json(res, 503, { error: "Assigned phone tunnel is offline" });
        }
        if (!await hasCurrentRuntimeOwnership(device)) {
            void disconnectDevice(device, "Runtime ownership was fenced");
            return json(res, 503, { error: "Device tunnel runtime ownership is unavailable" });
        }
        if (device.ws instanceof StoRouter && !device.ws.initialized)
            return json(res, 503, { error: "Checking preferred network" });
        return json(res, 200, {
            ready: true,
            proxyHost: "127.0.0.1",
            proxyPort: device.proxyPort,
            bindingId: device.bindingId,
            gatewayGeneration: GATEWAY_GENERATION,
            proxyGeneration: device.proxyGeneration,
            ...(device.ownership ? { ownership: device.ownership } : {}),
        });
    }
    if (url.pathname === "/trends/relay/open" && req.method === "POST") {
        // The restricted Trends relay opens SOCKS for one active relay or claimed cloud browser lease.
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const body = await readSmallJson(req).catch(() => null) as { leaseId?: unknown; grantVersion?: unknown; deviceKind?: unknown; deviceId?: unknown; locationId?: unknown } | null;
        const leaseId = typeof body?.leaseId === "string" ? body.leaseId : "";
        const grantVersion = Number(body?.grantVersion);
        const deviceId = typeof body?.deviceId === "string" ? body.deviceId : "";
        const locationId = typeof body?.locationId === "string" ? body.locationId : "";
        if (!leaseId || !deviceId || !locationId || locationId.length > 255 || deviceId.length > 64 || (body?.deviceKind !== "android_relay" && body?.deviceKind !== "mac_companion")) {
            return json(res, 400, { available: false, reason: "invalid_request" });
        }
        if (drainController.isDraining) return json(res, 503, { available: false, reason: "gateway_draining" });
        let route: TrendsRelayRoute | undefined;
        if (body.deviceKind === "android_relay") {
            const device = Array.from(devicesByBridgeSession.values()).find(item => item.deviceId === deviceId && item.locationId === locationId && item.ws.readyState === WebSocket.OPEN);
            if (device && !await hasCurrentRuntimeOwnership(device)) {
                void disconnectDevice(device, "Runtime ownership was fenced");
                return json(res, 503, { available: false, reason: "route_closed" });
            }
            route = device?.iphoneFilter ? undefined : device?.trendsRoute;
        } else {
            const mac = macRelayRoutes.get(leaseId);
            route = mac && mac.deviceId === deviceId && mac.locationId === locationId ? mac : undefined;
        }
        if (!route) return json(res, 503, { available: false, reason: "route_closed" });
        const opened = await trendsRelays.open({ leaseId, expectedVersion: grantVersion, route });
        if (!opened.ok) {
            const status = opened.reason === "invalid_request" ? 400 : opened.reason === "lease_closed" ? 410 : opened.reason === "route_closed" || opened.reason === "unavailable" || opened.reason === "listen_failed" ? 503 : 409;
            return json(res, status, { available: false, reason: opened.reason });
        }
        if (drainController.isDraining) {
            trendsRelays.closeLease(leaseId, "gateway_draining");
            return json(res, 503, { available: false, reason: "gateway_draining" });
        }
        const macRoute = macRelayRoutes.get(leaseId);
        if (macRoute === route) {
            if (macRoute.openDeadline) { clearTimeout(macRoute.openDeadline); macRoute.openDeadline = null; }
            opened.relay.onClose(() => { if (macRelayRoutes.get(leaseId) === macRoute) macRelayRoutes.delete(leaseId); macRoute.ws.close(1000, "Lease closed"); });
        }
        return json(res, 200, {
            available: true, reused: opened.reused, proxyHost: opened.relay.proxyHost, proxyPort: opened.relay.proxyPort, leaseId, platform: opened.relay.platform,
            closesAt: new Date(opened.relay.closesAt).toISOString(), gatewayGeneration: GATEWAY_GENERATION,
        });
    }
    if (url.pathname === "/trends/relay/close" && req.method === "POST") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const body = await readSmallJson(req).catch(() => null) as { leaseId?: unknown } | null;
        const leaseId = typeof body?.leaseId === "string" ? body.leaseId : "";
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(leaseId)) return json(res, 400, { error: "Invalid request" });
        const closed = trendsRelays.closeLease(leaseId, "requested");
        const mac = macRelayRoutes.get(leaseId);
        if (mac) mac.ws.close(1000, "Lease closed");
        return json(res, 200, { closed: closed || Boolean(mac) });
    }
    if (url.pathname === "/trends/relay/recheck" && req.method === "POST") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const scope = await readSmallJson(req).catch(() => null) as { app?: unknown; locationId?: unknown } | null;
        if ((scope?.app !== "estio" && scope?.app !== "substo") || typeof scope.locationId !== "string" || !scope.locationId || scope.locationId.length > 255) {
            return json(res, 400, { error: "Invalid request" });
        }
        await trendsRelays.recheck({ app: scope.app, locationId: scope.locationId });
        return json(res, 200, { checked: true });
    }
    const relayStatusMatch = url.pathname.match(/^\/trends\/relay\/([0-9a-fA-F-]{36})$/);
    if (relayStatusMatch && req.method === "GET") {
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        return json(res, 200, { ...trendsRelays.status(relayStatusMatch[1].toLowerCase()), gatewayGeneration: GATEWAY_GENERATION });
    }
    if (url.pathname === "/studio/egress" && req.method === "POST") {
        // Studio's read-only YouTube search borrows the Location's connected device network on an isolated listener.
        if (!isInternalAuthorized(req)) return json(res, 401, { error: "Unauthorized" });
        const body = await readSmallJson(req).catch(() => null) as { locationId?: unknown } | null;
        const locationId = typeof body?.locationId === "string" ? body.locationId : "";
        if (!locationId || locationId.length > 255) return json(res, 400, { error: "Invalid request" });
        const device = Array.from(devicesByBridgeSession.values()).find(item => !item.iphoneFilter && item.locationId === locationId && item.ws.readyState === WebSocket.OPEN);
        if (!device || drainController.isDraining) return json(res, 503, { available: false, error: "No connected device network" });
        if (!await hasCurrentRuntimeOwnership(device)) {
            void disconnectDevice(device, "Runtime ownership was fenced");
            return json(res, 503, { available: false, error: "Device tunnel runtime ownership is unavailable" });
        }
        if (!device.studioProxy) {
            const server = createSocksProxy(device, "studio");
            await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); server.listen(0, "127.0.0.1"); });
            const address = server.address();
            if (!address || typeof address === "string") { server.close(); return json(res, 503, { available: false, error: "Studio proxy could not start" }); }
            device.studioProxy = { server, port: address.port, idleTimer: setTimeout(() => undefined, 0) };
        }
        const studio = device.studioProxy;
        clearTimeout(studio.idleTimer);
        studio.idleTimer = setTimeout(() => closeStudioProxy(device), STUDIO_EGRESS_IDLE_MS);
        studio.idleTimer.unref?.();
        return json(res, 200, { available: true, proxyHost: "127.0.0.1", proxyPort: studio.port, gatewayGeneration: GATEWAY_GENERATION, idleMs: STUDIO_EGRESS_IDLE_MS });
    }
    return json(res, 404, { error: "Not found" });
});

// The same assigned gateway owns the browser across changes of network.
// Only explicitly authorized distributed assignments can start without a phone.
async function startOrderedRoute(grant: RouteGrant) {
    const canary = resolveDeviceTunnelCanary({ bindingId: grant.id, sessionId: grant.sessionId,
        locationId: grant.locationId, gatewayNodeId: GATEWAY_NODE_ID });
    if (!canary.active || !testRoutePermitted(grant.deviceId, true) ||
        !requireAuthoritativeDeviceTunnelTokenMode({ canary, placementMode: "distributed_canary", gatewayPublicUrl: GATEWAY_PUBLIC_URL })) return;
    const scope = { nodeId: GATEWAY_NODE_ID, bindingId: grant.id, locationId: grant.locationId, sessionId: grant.sessionId,
        assignmentEpoch: grant.assignmentEpoch, deviceId: grant.deviceId, credentialVersion: grant.tunnelCredentialVersion };
    const binding = await authorizeDeviceTunnelGatewayConnection({ db, token: scope, gatewayNodeId: GATEWAY_NODE_ID, distributedPlacement: true });
    if (binding.stoPolicyId !== grant.stoPolicyId || binding.stoEpoch !== grant.assignmentEpoch || drainController.isDraining) return;
    const sessionId = binding.session.sessionId;
    const current = devicesByBridgeSession.get(sessionId);
    if (current?.ws instanceof StoRouter && current.ws.policy === grant.stoPolicyId) {
        const pending = Array.from(current.proofStarts.values()).some(proof => Date.now() - proof.startedAt.getTime() < 120_000);
        current.ws.refresh(grant.macAvailable, !pending && binding.session.status === "ready");
        return;
    }
    if (current) {
        await disconnectDevice(current, "Route preference changed");
        return;
    }
    const router: StoRouter = new StoRouter(grant.stoPolicyId, grant.stoComputerId, grant.macAvailable,
        canary.authorizationExpiresAt, async (route, changed) => {
            const device = devicesByBridgeSession.get(sessionId);
            if (!device || device.ws !== router) return false;
            // Recheck authority before any switch. A revoked or replaced
            // device must never be treated as an ordinary network failure.
            if (changed) {
                const grants = await readRouteGrants(db, GATEWAY_NODE_ID);
                if (!grants.some(g => g.id === device.bindingId && g.stoPolicyId === router.policy && authorizedScope(g))) return false;
            }
            if (device.ws !== devicesByBridgeSession.get(sessionId)?.ws) return false;
            const updated = await (db as any).deviceTunnelBinding.updateMany({
                where: { ...device.iphoneFilter, ...runtimeLeaseFilter(device), gatewayNodeId: GATEWAY_NODE_ID },
                data: { stoRoute: router.initialized ? route : null, networkType: router.initialized ? route : null,
                    stoMobileOnline: router.mobileOnline, lastDeviceRuntimeState: router.mobileOnline ? "connected" : "stopped",
                    lastSeenAt: new Date(), status: router.initialized ? "online" : "offline",
                    ...(changed ? { lastVerifiedAt: null, lastProofMessageHash: null,
                        lastProofBytesToDevice: null, lastProofBytesFromDevice: null } : {}) },
            });
            if (updated.count === 1) device.lastControlAt = Date.now();
            return updated.count === 1;
        }, () => {
            const device = devicesByBridgeSession.get(sessionId);
            if (!device || device.ws !== router) return;
            device.proofStarts.clear();
            device.lastBrowserTrafficAt = null;
            device.bytesFromDevice = device.bytesToDevice = BigInt(0);
            for (const id of [...device.streams.keys()]) closeStream(device, id, true);
        });
    router.bindingId = grant.id;
    router.nodeId = GATEWAY_NODE_ID;
    try {
        await startBinding(router, null, scope, binding, true, true, canary.authorizationExpiresAt);
    } catch (error) {
        router.close();
        throw error;
    }
}

let refreshingRoutes = false;
async function refreshOrderedRoutes() {
    if (refreshingRoutes || drainController.isDraining || !RUNTIME_LEASE_ENFORCEMENT || !DISTRIBUTED_PLACEMENT) return;
    refreshingRoutes = true;
    try {
        const grants = (await readRouteGrants(db, GATEWAY_NODE_ID)).filter(grant => authorizedScope(grant));
        for (const device of devicesByBridgeSession.values()) {
            const router = device.ws;
            if (router instanceof StoRouter && !grants.some(g => g.id === device.bindingId && g.stoPolicyId === router.policy)) {
                await disconnectDevice(device, "Route authorization ended");
            }
        }
        await Promise.allSettled(grants.map(startOrderedRoute));
    } catch {
        // A missing grant is not a request for server egress.
        for (const device of devicesByBridgeSession.values()) if (device.ws instanceof StoRouter) device.ws.close();
    } finally { refreshingRoutes = false; }
}

async function acceptStoComputer(ws: WebSocket, req: IncomingMessage) {
    const claims = verifyComputer(extractBearer(req), GATEWAY_NODE_ID);
    if (!consumedTunnelJtis.consume(claims.jti, claims.exp)) throw new Error("Already used");
    const device = [...devicesByBridgeSession.values()].find(d => d.bindingId === claims.binding);
    if (!device || !(device.ws instanceof StoRouter) || device.ws.policy !== claims.policy ||
        device.ws.computer !== claims.computer || !await hasCurrentRuntimeOwnership(device)) throw new Error("Invalid computer");
    device.ws.attach("computer", ws);
}

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    if (process.env.DEVICE_TUNNEL_TEST_DEVICE_ID && url.pathname !== "/v1/device") return socket.destroy();
    if ((url.pathname !== "/v1/device" && url.pathname !== "/v1/trends-device") || drainController.isDraining) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
        const accept = url.pathname === "/v1/trends-device" ? acceptMacRelay(ws, req)
            : req.headers["x-sto-computer"] === "1" ? acceptStoComputer(ws, req) : acceptDevice(ws, req);
        void accept.catch((error) => {
            console.warn("[Device Tunnel] Rejected device connection", { code: "TUNNEL_CONNECTION_REJECTED" });
            ws.close(4003, "Unauthorized tunnel connection");
        });
    });
});

async function startGateway() {
    await registerDeviceTunnelGatewayNode(db as any, {
        id: GATEWAY_NODE_ID,
        region: GATEWAY_REGION,
        publicUrl: GATEWAY_PUBLIC_URL,
        internalUrl: GATEWAY_INTERNAL_URL,
        capacitySessions: GATEWAY_CAPACITY_SESSIONS,
        version: GATEWAY_VERSION,
        startedAt: GATEWAY_STARTED_AT,
        metadata: { runtime: "device-tunnel-gateway" },
    });
    server.listen(PORT, "127.0.0.1", () => {
        console.log("[Device Tunnel] Gateway listening", {
            gatewayNodeRef: redactOperationalIdentifier(GATEWAY_NODE_ID, "gateway"),
            loopback: true,
            port: PORT,
        });
    });
}

void startGateway().catch((error) => {
    console.error("[Device Tunnel] Gateway node registration failed", { code: "GATEWAY_REGISTRATION_FAILED" });
    process.exitCode = 1;
});

setInterval(() => {
    for (const device of devicesByBridgeSession.values()) {
        if (!device.runtimeLeaseEnforcement) continue;
        if (device.authorizationExpiresAt !== null && device.authorizationExpiresAt <= new Date()) {
            void disconnectDevice(device, "Distributed authorization scope expired");
            continue;
        }
        if (!device.ownership || device.renewalInFlight || !device.renewalFence.canAcceptWork) continue;
        if (!device.leaseExpiresAt || device.leaseExpiresAt <= new Date()) {
            void disconnectDevice(device, "Runtime lease expired");
            continue;
        }
        device.renewalInFlight = true;
        void renewDeviceTunnelSessionLease({
            store: leaseStore,
            locationId: device.locationId,
            sessionId: device.ownership.sessionId,
            bindingId: device.bindingId,
            gatewayNodeId: GATEWAY_NODE_ID,
            assignmentEpoch: device.assignmentEpoch,
            ownerInstanceId: device.ownership.ownerInstanceId,
            epoch: device.ownership.leaseEpoch,
            ttlMs: RUNTIME_LEASE_TTL_MS,
        }).then((renewed) => {
            if (renewed) {
                device.leaseExpiresAt = renewed.expiresAt;
                device.renewalFence.recordSuccess();
                return;
            }
            device.renewalFence.recordFailure();
        }).catch(() => {
            device.renewalFence.recordFailure();
        }).finally(() => {
            device.renewalInFlight = false;
        });
    }
}, RUNTIME_LEASE_RENEW_INTERVAL_MS).unref?.();

setInterval(() => {
    void heartbeatDeviceTunnelGatewayNode({
        db: db as any,
        nodeId: GATEWAY_NODE_ID,
        startedAt: GATEWAY_STARTED_AT,
        activeSessions: devicesByBridgeSession.size,
    }).then((updated) => {
        if (!updated) {
            console.warn("[Device Tunnel] Gateway node heartbeat was fenced", {
                gatewayNodeRef: redactOperationalIdentifier(GATEWAY_NODE_ID, "gateway"),
            });
            if (RUNTIME_LEASE_ENFORCEMENT) {
                for (const device of devicesByBridgeSession.values()) void disconnectDevice(device, "Gateway node heartbeat was fenced");
            }
        }
    }).catch((error) => {
        console.warn("[Device Tunnel] Gateway node heartbeat failed", { code: "GATEWAY_HEARTBEAT_FAILED" });
    });
}, 15_000).unref?.();

setInterval(() => {
    for (const device of devicesByBridgeSession.values()) {
        if (device.ws.readyState === WebSocket.OPEN) {
            if (device.iphoneFilter && Date.now() - device.lastControlAt > 45_000) {
                void disconnectDevice(device, "iPhone stopped responding");
                continue;
            }
            device.ws.send(JSON.stringify({ type: "ping" }));
        }
    }
}, 20_000).unref?.();

const drainController = new DeviceTunnelGatewayDrainController({
    persistDrainState: (draining) => setDeviceTunnelGatewayNodeDrainState({
        db: db as any,
        nodeId: GATEWAY_NODE_ID,
        startedAt: GATEWAY_STARTED_AT,
        draining,
    }).catch(() => false),
    fenceConnectedSessions: async () => {
        trendsRelays.closeAll("gateway_draining");
        for (const route of macRelayRoutes.values()) route.ws.close(1001, "Gateway draining");
        await Promise.all(Array.from(devicesByBridgeSession.values()).map((device) => (
            disconnectDevice(device, "Gateway node is draining")
        )));
    },
    closeServer: () => server.close(),
});

// A replacement browser process cannot reattach a profile owned by a live
// lease. Fence once and let the normal authorized reconnect acquire a new epoch.
// Timeouts, failed probes and an intentional browser close are not process changes.
let checkingBridge = false;
setInterval(async () => {
    if (checkingBridge || drainController.isDraining) return;
    const monitored = [...devicesByBridgeSession.values()].filter(d => d.ownership && d.bridgeInstance);
    if (!monitored.length) return;
    checkingBridge = true;
    try {
        const instance = await WHATSAPP_BRIDGE_CONTROL.instance();
        if (!instance || drainController.isDraining) return;
        await Promise.allSettled(monitored.map(async device => {
            if (device.bridgeInstance !== instance && devicesByBridgeSession.get(device.bridgeSessionId) === device)
                await disconnectDevice(device, "WhatsApp bridge process replaced");
        }));
    } catch {
        // A temporarily unreachable bridge can still own a healthy browser.
    } finally { checkingBridge = false; }
}, 15_000).unref();

setInterval(() => void refreshOrderedRoutes(), 4_000).unref();

const drainGateway = (shutdown = false) => drainController.drain(shutdown);
const resumeGateway = () => drainController.resume();

process.once("SIGTERM", () => void drainGateway(true));
process.once("SIGINT", () => void drainGateway(true));
