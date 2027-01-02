import db from "@/lib/db";
import { redactOperationalIdentifier } from "@/lib/device-tunnel/operational-redaction";
import {
    getWhatsAppWebBridgeSendRequestTimeoutMs,
    WhatsAppWebBridgeDeliveryUnconfirmedError,
} from "@/lib/whatsapp/web-bridge-send";
import {
    WHATSAPP_WEB_BRIDGE_CHAT_LIST_TIMEOUT_MS,
    WHATSAPP_WEB_BRIDGE_HISTORY_TIMEOUT_MS,
} from "@/lib/whatsapp/web-bridge-chat-inventory";
import {
    isWhatsAppWebBridgeRecipientCandidateUsable,
    isWhatsAppWebBridgeRecipientVerificationUnknown,
    isWhatsAppWebBridgeRecipientVerified,
    type WhatsAppWebBridgeResolvedChat,
} from "@/lib/whatsapp/web-bridge-recipient-resolution";

export type { WhatsAppWebBridgeResolvedChat } from "@/lib/whatsapp/web-bridge-recipient-resolution";

export const WHATSAPP_WEB_BRIDGE_PROVIDER = "whatsapp_web_bridge";
export const WHATSAPP_WEB_BRIDGE_TRANSPORT = "web_bridge";

export type WhatsAppWebBridgeSessionStatus =
    | "disconnected"
    | "starting"
    | "qr"
    | "authenticated"
    | "ready"
    | "failed";

export type WhatsAppWebBridgeSessionRow = {
    id: string;
    locationId: string;
    sessionId: string;
    phone?: string | null;
    status: WhatsAppWebBridgeSessionStatus | string;
    qrCode?: string | null;
    lastReadyAt?: Date | null;
    lastSeenAt?: Date | null;
    lastError?: string | null;
    isDefaultOutbound: boolean;
    metadata?: any;
};

export type WhatsAppWebBridgeHealthSession = {
    sessionId?: string;
    locationId?: string;
    sessionRef?: string | null;
    locationRef?: string | null;
    ready: boolean;
    phone?: string | null;
    status?: string | null;
    startedAt?: string | null;
    lastEventAt?: string | null;
    lastReadyAt?: string | null;
    lastWebhookSuccessAt?: string | null;
    lastWebhookErrorAt?: string | null;
    activeProbeHealthy?: boolean;
    lastActiveProbeAt?: string | null;
    lastActiveProbeSuccessAt?: string | null;
    lastActiveProbeErrorAt?: string | null;
    gatewayGeneration?: string | null;
    lastError?: string | null;
    // Sent by the bridge service health payload (scripts/whatsapp-web-bridge-service.ts).
    sessionAuthMode?: "local" | "encrypted_snapshot" | string | null;
    runtimeLeaseEnforced?: boolean;
    authDurableReady?: boolean;
    authState?: string | null;
};

export type WhatsAppWebBridgeHealth = {
    reachable: boolean;
    ok: boolean;
    baseUrl: string;
    uptimeSeconds?: number | null;
    sessionCount?: number | null;
    sessions?: WhatsAppWebBridgeHealthSession[];
    sessionDir?: string | null;
    sessionDirFingerprint?: string | null;
    maxInlineMediaBytes?: number | null;
    protocolTimeoutMs?: number | null;
    error?: string | null;
};

export type WhatsAppWebBridgeChatIdentity = {
    rawId: string;
    phone: string;
    chatId: string;
    lid?: string;
    identityKind: "phone" | "lid" | "unsupported";
    isSupported: boolean;
    reason?: "missing_id" | "group_unsupported" | "broadcast_unsupported" | "newsletter_unsupported" | "lid_identity" | "invalid_phone";
};

const DEFAULT_BRIDGE_BASE_URL = "http://127.0.0.1:3218";

export function getWhatsAppWebBridgeBaseUrl() {
    return String(process.env.WHATSAPP_WEB_BRIDGE_URL || DEFAULT_BRIDGE_BASE_URL).replace(/\/+$/, "");
}

export function getWhatsAppWebBridgeSecret() {
    return String(process.env.WHATSAPP_WEB_BRIDGE_SECRET || process.env.CRON_SECRET || "").trim();
}

export function buildWhatsAppWebBridgeSessionId(locationId: string) {
    const normalized = String(locationId || "").trim();
    if (!normalized) throw new Error("Missing location id for WhatsApp Web bridge session.");
    return `estio_loc_${normalized}`;
}

export function normalizeWhatsAppWebChatId(value: unknown) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (raw.includes("@")) {
        const identity = parseWhatsAppWebChatIdentity(raw);
        return identity.isSupported ? identity.chatId || raw : "";
    }
    const digits = raw.replace(/\D/g, "");
    return digits ? `${digits}@c.us` : "";
}

export function extractPhoneFromWhatsAppWebId(value: unknown) {
    return parseWhatsAppWebChatIdentity(value).phone;
}

export function parseWhatsAppWebChatIdentity(value: unknown): WhatsAppWebBridgeChatIdentity {
    const rawId = String(value || "").trim();
    if (!rawId) {
        return { rawId, phone: "", chatId: "", identityKind: "unsupported", isSupported: false, reason: "missing_id" };
    }

    const lower = rawId.toLowerCase();
    if (lower.endsWith("@g.us")) {
        return { rawId, phone: "", chatId: rawId, identityKind: "unsupported", isSupported: false, reason: "group_unsupported" };
    }
    if (lower.endsWith("@broadcast") || lower.includes("status@broadcast")) {
        return { rawId, phone: "", chatId: rawId, identityKind: "unsupported", isSupported: false, reason: "broadcast_unsupported" };
    }
    if (lower.endsWith("@newsletter")) {
        return { rawId, phone: "", chatId: rawId, identityKind: "unsupported", isSupported: false, reason: "newsletter_unsupported" };
    }
    if (lower.endsWith("@lid")) {
        return { rawId, phone: "", chatId: rawId, lid: rawId, identityKind: "lid", isSupported: true, reason: "lid_identity" };
    }

    const withoutDomain = rawId.replace(/@(c\.us|s\.whatsapp\.net)$/i, "");
    const withoutDevice = withoutDomain.split(":")[0];
    const phone = withoutDevice.replace(/\D/g, "");
    if (phone.length < 7) {
        return { rawId, phone: "", chatId: rawId.includes("@") ? rawId : "", identityKind: "unsupported", isSupported: false, reason: "invalid_phone" };
    }

    return {
        rawId,
        phone,
        chatId: `${phone}@c.us`,
        identityKind: "phone",
        isSupported: true,
    };
}

function serializeSession(row: any): WhatsAppWebBridgeSessionRow | null {
    if (!row) return null;
    return {
        id: String(row.id),
        locationId: String(row.locationId),
        sessionId: String(row.sessionId),
        phone: row.phone || null,
        status: String(row.status || "disconnected"),
        qrCode: row.qrCode || null,
        lastReadyAt: row.lastReadyAt || null,
        lastSeenAt: row.lastSeenAt || null,
        lastError: row.lastError || null,
        isDefaultOutbound: Boolean(row.isDefaultOutbound),
        metadata: row.metadata || null,
    };
}

export async function getWhatsAppWebBridgeSession(locationId: string) {
    const id = String(locationId || "").trim();
    if (!id) return null;
    const row = await (db as any).whatsAppWebBridgeSession.findUnique({
        where: { locationId: id },
    }).catch(() => null);
    return serializeSession(row);
}

export async function getReadyWhatsAppWebBridgeSession(locationId: string) {
    const session = await getWhatsAppWebBridgeSession(locationId);
    if (session?.status === "ready") return session;

    const health = await getWhatsAppWebBridgeHealth().catch(() => null);
    const expectedSessionId = session?.sessionId || buildWhatsAppWebBridgeSessionId(locationId);
    const expectedSessionRef = redactOperationalIdentifier(expectedSessionId, "session");
    const expectedLocationRef = redactOperationalIdentifier(locationId, "location");
    const workerSession = (health?.sessions || []).find((item: any) =>
        item?.locationId === locationId
        || item?.sessionId === expectedSessionId
        || item?.locationRef === expectedLocationRef
        || item?.sessionRef === expectedSessionRef
    );
    if (!health?.reachable || !workerSession?.ready) return null;

    return upsertWhatsAppWebBridgeSession(locationId, {
        sessionId: workerSession.sessionId || expectedSessionId,
        status: "ready",
        qrCode: null,
        phone: workerSession.phone || session?.phone || null,
        lastReadyAt: workerSession.lastReadyAt ? new Date(workerSession.lastReadyAt) : new Date(),
        lastSeenAt: new Date(),
        lastError: null,
        isDefaultOutbound: true,
    });
}

export async function upsertWhatsAppWebBridgeSession(locationId: string, data?: Partial<WhatsAppWebBridgeSessionRow>) {
    const sessionId = data?.sessionId || buildWhatsAppWebBridgeSessionId(locationId);
    const row = await (db as any).whatsAppWebBridgeSession.upsert({
        where: { locationId },
        create: {
            locationId,
            sessionId,
            status: data?.status || "disconnected",
            phone: data?.phone || null,
            qrCode: data?.qrCode || null,
            lastReadyAt: data?.lastReadyAt || null,
            lastSeenAt: data?.lastSeenAt || null,
            lastError: data?.lastError || null,
            isDefaultOutbound: data?.isDefaultOutbound ?? true,
            metadata: data?.metadata || undefined,
        },
        update: {
            sessionId,
            ...(data?.status ? { status: data.status } : {}),
            ...(data?.phone !== undefined ? { phone: data.phone || null } : {}),
            ...(data?.qrCode !== undefined ? { qrCode: data.qrCode || null } : {}),
            ...(data?.lastReadyAt !== undefined ? { lastReadyAt: data.lastReadyAt || null } : {}),
            ...(data?.lastSeenAt !== undefined ? { lastSeenAt: data.lastSeenAt || null } : {}),
            ...(data?.lastError !== undefined ? { lastError: data.lastError || null } : {}),
            ...(data?.isDefaultOutbound !== undefined ? { isDefaultOutbound: Boolean(data.isDefaultOutbound) } : {}),
            ...(data?.metadata !== undefined ? { metadata: data.metadata || undefined } : {}),
        },
    });
    return serializeSession(row)!;
}

async function bridgeFetch(path: string, init?: RequestInit & { timeoutMs?: number }) {
    const secret = getWhatsAppWebBridgeSecret();
    const timeoutMs = Math.max(Number(init?.timeoutMs || 10_000), 1_000);
    const { timeoutMs: _timeoutMs, ...fetchInit } = init || {};
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(`${getWhatsAppWebBridgeBaseUrl()}${path}`, {
            ...fetchInit,
            signal: init?.signal || controller.signal,
            headers: {
                "Content-Type": "application/json",
                ...(secret ? { "x-whatsapp-web-bridge-secret": secret } : {}),
                ...(init?.headers || {}),
            },
        });
        const json = await response.json().catch(() => ({}));
        if (!response.ok) {
            const responseCode = String((json as any)?.code || "");
            if (
                /\/send$/.test(path)
                && response.status >= 500
                && !["DEVICE_EGRESS_OFFLINE", "WHATSAPP_SESSION_NOT_READY", "WHATSAPP_CHAT_NOT_FOUND"].includes(responseCode)
            ) {
                throw new WhatsAppWebBridgeDeliveryUnconfirmedError();
            }
            const error: any = new Error(String((json as any)?.error || response.statusText || "WhatsApp Web bridge request failed."));
            if (responseCode === "DEVICE_EGRESS_OFFLINE") {
                error.code = "DEVICE_EGRESS_OFFLINE";
                error.providerClassification = { retryable: true, reason: "device_egress_offline" };
            }
            throw error;
        }
        return json as any;
    } catch (error: any) {
        if (error?.name === "AbortError") {
            if (/\/send$/.test(path)) throw new WhatsAppWebBridgeDeliveryUnconfirmedError();
            throw new Error(`WhatsApp Web bridge request timed out after ${timeoutMs}ms.`);
        }
        throw error;
    } finally {
        clearTimeout(timeout);
    }
}

export async function getWhatsAppWebBridgeHealth(timeoutMs = 5_000, mode: 'snapshot' | 'probe' = 'probe'): Promise<WhatsAppWebBridgeHealth> {
    const baseUrl = getWhatsAppWebBridgeBaseUrl();
    const secret = getWhatsAppWebBridgeSecret();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(250, timeoutMs));

    try {
        const response = await fetch(`${baseUrl}/health${mode === "snapshot" ? "?snapshot=1" : ""}`, {
            cache: "no-store",
            method: "GET",
            signal: controller.signal,
            headers: {
                ...(secret ? { "x-whatsapp-web-bridge-secret": secret } : {}),
            },
        });
        const json = await response.json().catch(() => ({}));
        if (!response.ok) {
            return {
                reachable: false,
                ok: false,
                baseUrl,
                error: String((json as any)?.error || response.statusText || `Bridge health returned ${response.status}.`),
            };
        }

        return {
            reachable: true,
            ok: Boolean((json as any)?.ok),
            baseUrl,
            uptimeSeconds: Number.isFinite(Number((json as any)?.uptimeSeconds)) ? Number((json as any).uptimeSeconds) : null,
            sessionCount: Number.isFinite(Number((json as any)?.sessionCount)) ? Number((json as any).sessionCount) : null,
            sessions: Array.isArray((json as any)?.sessions) ? (json as any).sessions : [],
            sessionDir: (json as any)?.sessionDir || null,
            maxInlineMediaBytes: Number.isFinite(Number((json as any)?.maxInlineMediaBytes)) ? Number((json as any).maxInlineMediaBytes) : null,
            protocolTimeoutMs: Number.isFinite(Number((json as any)?.protocolTimeoutMs)) ? Number((json as any).protocolTimeoutMs) : null,
            error: null,
        };
    } catch (error: any) {
        return {
            reachable: false,
            ok: false,
            baseUrl,
            error: error?.name === "AbortError"
                ? "WhatsApp Web Bridge health check timed out."
                : (error?.message || "WhatsApp Web Bridge is not reachable."),
        };
    } finally {
        clearTimeout(timeout);
    }
}

export async function startWhatsAppWebBridgeSession(locationId: string) {
    const session = await upsertWhatsAppWebBridgeSession(locationId, {
        status: "starting",
        qrCode: null,
        lastError: null,
        isDefaultOutbound: true,
    });
    return bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/start`, {
        method: "POST",
        body: JSON.stringify({ locationId }),
        timeoutMs: 20_000,
    });
}

export async function resolveWhatsAppWebBridgeChatForPhone(input: {
    locationId: string;
    phone: string;
    preferredChatId?: string | null;
}): Promise<WhatsAppWebBridgeResolvedChat> {
    const session = await getReadyWhatsAppWebBridgeSession(input.locationId);
    if (!session) {
        throw new Error("WhatsApp Web Bridge is not connected. Scan the QR code and wait until the session is ready.");
    }

    const preferred = normalizeWhatsAppWebChatId(input.preferredChatId);
    if (preferred) {
        return { chatId: preferred, source: "preferred" };
    }

    const digits = String(input.phone || "").replace(/\D/g, "");
    if (!digits) {
        throw new Error("Missing phone number for WhatsApp Web chat resolution.");
    }

    return bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/resolve-chat`, {
        method: "POST",
        body: JSON.stringify({ phone: digits }),
        timeoutMs: WHATSAPP_WEB_BRIDGE_HISTORY_TIMEOUT_MS,
    });
}

export function isResolvedWhatsAppWebBridgeChatAvailable(result: WhatsAppWebBridgeResolvedChat | null | undefined) {
    const chatId = normalizeWhatsAppWebChatId(result?.chatId);
    if (!chatId) return false;

    const source = String(result?.source || "").trim();
    if (source === "not_found" || source === "phone_fallback") return false;
    if (result?.available === false) return false;

    return isWhatsAppWebBridgeRecipientVerified(result);
}

export function isResolvedWhatsAppWebBridgeChatVerificationUnknown(result: WhatsAppWebBridgeResolvedChat | null | undefined) {
    return isWhatsAppWebBridgeRecipientVerificationUnknown(result);
}

export function isResolvedWhatsAppWebBridgeChatUsableForSend(result: WhatsAppWebBridgeResolvedChat | null | undefined) {
    return isWhatsAppWebBridgeRecipientCandidateUsable(result);
}

export function selectWhatsAppWebBridgeConversationChatId(
    syncRows: Array<{ providerConversationId?: string | null }> | null | undefined,
) {
    for (const row of syncRows || []) {
        const chatId = normalizeWhatsAppWebChatId(row?.providerConversationId);
        if (chatId) return chatId;
    }
    return "";
}

export async function getWhatsAppWebBridgeConversationChatId(input: {
    locationId: string;
    conversationId: string;
}) {
    const locationId = String(input.locationId || "").trim();
    const conversationId = String(input.conversationId || "").trim();
    if (!locationId || !conversationId) return "";

    const rows = await (db as any).conversationSync.findMany({
        where: {
            locationId,
            conversationId,
            provider: WHATSAPP_WEB_BRIDGE_PROVIDER,
            providerConversationId: { not: null },
        },
        select: { providerConversationId: true },
        orderBy: { updatedAt: "desc" },
        take: 2,
    }).catch(() => []);
    return selectWhatsAppWebBridgeConversationChatId(rows);
}

export async function stopWhatsAppWebBridgeSession(locationId: string) {
    const session = await getWhatsAppWebBridgeSession(locationId);
    if (!session) return { success: true, skipped: true };
    const result = await bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/stop`, { method: "POST", timeoutMs: 10_000 });
    await upsertWhatsAppWebBridgeSession(locationId, {
        status: "disconnected",
        qrCode: null,
        lastError: null,
        isDefaultOutbound: false,
    });
    return result;
}

export async function restartWhatsAppWebBridgeSession(locationId: string) {
    const session = await getWhatsAppWebBridgeSession(locationId);
    if (session) {
        await bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/stop`, { method: "POST", timeoutMs: 10_000 }).catch(() => null);
    }
    return startWhatsAppWebBridgeSession(locationId);
}

export async function clearWhatsAppWebBridgeSession(locationId: string, unlinkedDeviceId?: string) {
    const session = await db.whatsAppWebBridgeSession.findUnique({
        where: {
            locationId,
            ...(unlinkedDeviceId ? { tunnelBinding: { is: { deviceId: unlinkedDeviceId, desiredState: "disabled" } } } : {}),
        },
        include: { tunnelBinding: { select: { id: true } } },
    });
    if (!session) return { success: true, skipped: true, workerCleared: true };

    let workerCleared = true;
    await bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/clear`, {
        method: "POST",
        timeoutMs: 15_000,
    }).catch((error) => {
        workerCleared = false;
        console.warn("[WhatsApp Web Bridge] Worker clear unavailable; local session remains deactivated", {
            locationRef: redactOperationalIdentifier(locationId, "location"),
            reason: error instanceof Error ? error.message : "worker_clear_failed",
        });
    });

    // Unlink already fenced the placement and cleared the local session in
    // its transaction. A later selection must survive delayed worker cleanup.
    if (unlinkedDeviceId) return { success: true, skipped: false, workerCleared };
    await db.$transaction(async (tx: any) => {
        if (session.tunnelBinding?.id) {
            await tx.whatsAppSessionAuthPlacement.updateMany({
                where: { bindingId: session.tunnelBinding.id },
                data: {
                    state: "relink_required",
                    recoveryStatus: "relink_required",
                    lastErrorCode: "SESSION_CLEARED",
                    gatewayNodeId: null,
                    ownerInstanceId: null,
                    leaseEpoch: 0,
                    authEpoch: { increment: 1 },
                    currentGeneration: 0,
                    lastKnownGoodGeneration: 0,
                    operationId: null,
                    operationStartedAt: null,
                    operationDeadlineAt: null,
                },
            });
        }
        await tx.whatsAppWebBridgeSession.update({
            where: { id: session.id },
            data: {
                status: "disconnected",
                phone: null,
                qrCode: null,
                lastReadyAt: null,
                isDefaultOutbound: false,
                lastError: null,
            },
        });
    });
    return { success: true, skipped: false, workerCleared };
}

export async function sendWhatsAppWebBridgeMessage(input: {
    beforeSend?: () => Promise<void>;
    locationId: string;
    to: string;
    proofMessageId?: string | null;
    text?: string | null;
    mediaUrl?: string | null;
    mimetype?: string | null;
    fileName?: string | null;
    caption?: string | null;
    linkPreview?: boolean | null;
}) {
    const session = await getReadyWhatsAppWebBridgeSession(input.locationId);
    if (!session) {
        throw new Error("WhatsApp Web Bridge is not connected. Scan the QR code and wait until the session is ready.");
    }

    const chatId = normalizeWhatsAppWebChatId(input.to);
    if (!chatId) throw new Error("Missing WhatsApp recipient for Web Bridge send.");

    await input.beforeSend?.();
    return bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/send`, {
        method: "POST",
        timeoutMs: getWhatsAppWebBridgeSendRequestTimeoutMs({ hasMedia: Boolean(input.mediaUrl) }),
        body: JSON.stringify({
            locationId: input.locationId,
            to: chatId,
            proofMessageId: input.proofMessageId || null,
            text: input.text || "",
            mediaUrl: input.mediaUrl || null,
            mimetype: input.mimetype || null,
            fileName: input.fileName || null,
            caption: input.caption || null,
            linkPreview: input.linkPreview ?? null,
        }),
    });
}

export async function fetchWhatsAppWebBridgeChats(locationId: string) {
    const session = await getReadyWhatsAppWebBridgeSession(locationId);
    if (!session) {
        throw new Error("WhatsApp Web Bridge is not connected. Scan the QR code and wait until the session is ready.");
    }

    return bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/chats`, {
        method: "GET",
        timeoutMs: WHATSAPP_WEB_BRIDGE_CHAT_LIST_TIMEOUT_MS,
    });
}

export async function fetchWhatsAppWebBridgeMessages(input: {
    locationId: string;
    chatId: string;
    limit?: number;
    includeMedia?: boolean;
    targetMessageId?: string | null;
}) {
    const session = await getReadyWhatsAppWebBridgeSession(input.locationId);
    if (!session) {
        throw new Error("WhatsApp Web Bridge is not connected. Scan the QR code and wait until the session is ready.");
    }

    return bridgeFetch(`/sessions/${encodeURIComponent(session.sessionId)}/messages`, {
        method: "POST",
        body: JSON.stringify({
            chatId: input.chatId,
            limit: input.limit || 30,
            includeMedia: Boolean(input.includeMedia),
            targetMessageId: input.targetMessageId || null,
        }),
        timeoutMs: input.includeMedia ? 120_000 : WHATSAPP_WEB_BRIDGE_HISTORY_TIMEOUT_MS,
    });
}
