import { requireOutreachDelivery } from "@/lib/conversations/outreach-guard";
import { randomUUID } from "crypto";
import db from "@/lib/db";
import { enqueueWhatsAppOutboundOutboxJob, initWhatsAppOutboundWorker } from "@/lib/queue/whatsapp-outbound";
import { computeWhatsAppTypingDelay, type WhatsAppTypingDelayResult } from "@/lib/whatsapp/outbound-typing";
import { processWhatsAppOutboundOutboxJob } from "@/lib/whatsapp/outbound-outbox";
import type { WhatsAppOutboundKind, WhatsAppTransport, WhatsAppTemplateComponent } from "@/lib/whatsapp/client";
import { updateConversationLastMessage } from "@/lib/conversations/update";
import { toR2Uri } from "@/lib/whatsapp/media-r2";
import { getWhatsAppLinkPreviewDecision } from "@/lib/whatsapp/link-preview";
import { getWhatsAppManualRetryEligibility } from "@/lib/whatsapp/outbound-manual-retry";

export type { WhatsAppOutboundKind, WhatsAppTransport };

type WhatsAppOutboundAttachmentInput = {
    objectKey: string;
    contentType: string;
    fileName: string;
    size: number;
};

type EnqueueWhatsAppOutboundInput = {
    actorUserId?: string;
    linkedReply?: { sessionId: string; phone: string };
    locationId: string;
    conversationInternalId: string;
    conversationGhlId: string;
    contactId: string;
    body: string;
    kind: WhatsAppOutboundKind;
    source: string;
    clientMessageId?: string | null;
    attachment?: WhatsAppOutboundAttachmentInput;
    caption?: string | null;
    transport?: WhatsAppTransport | null;
    templateName?: string | null;
    templateLanguage?: string | null;
    templateCategory?: string | null;
    templateComponents?: WhatsAppTemplateComponent[] | null;
    pricingIntent?: string | null;
    linkPreviewRequested?: boolean | null;
    retryMessageId?: string | null;
};

export type EnqueueWhatsAppOutboundResult = {
    queued: true;
    messageId: string;
    clientMessageId: string;
    outboxJobId: string;
    scheduledAt: string;
    typing: WhatsAppTypingDelayResult;
    transport: WhatsAppTransport;
    stoSecureDelivery: boolean;
    outboxStatus: string;
    queueAccepted: boolean;
    dispatchMode: "queued" | "inline_fallback_sent" | "inline_fallback_deferred";
    warning?: string;
    errorCode?: "queue_enqueue_failed" | "inline_dispatch_failed";
};

function logWhatsAppSendLifecycle(event: string, payload: Record<string, unknown>) {
    console.info(JSON.stringify({
        scope: "whatsapp_send_lifecycle",
        event,
        at: new Date().toISOString(),
        ...payload,
    }));
}

function normalizeClientMessageId(value?: string | null): string {
    const trimmed = String(value || "").trim();
    if (trimmed) return trimmed;
    return `cmid_${randomUUID()}`;
}

function normalizeBody(value: string): string {
    return String(value || "").trim();
}

function extractUniqueErrorColumns(error: any): string {
    const target = (error as any)?.meta?.target;
    if (Array.isArray(target)) return target.join(",");
    return String(target || "");
}

function normalizeErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    try {
        return JSON.stringify(error);
    } catch {
        return String(error);
    }
}

async function markOutboxQueueDegraded(outboxId: string, message: string) {
    const normalizedOutboxId = String(outboxId || "").trim();
    if (!normalizedOutboxId) return;

    const normalizedMessage = String(message || "").trim();
    if (!normalizedMessage) return;

    const safeMessage = normalizedMessage.slice(0, 2000);
    try {
        await (db as any).whatsAppOutboundOutbox.updateMany({
            where: {
                id: normalizedOutboxId,
                status: { in: ["pending", "failed"] },
            },
            data: {
                lastError: safeMessage,
            },
        });
    } catch (error) {
        console.warn("[WhatsApp Outbox] Failed to persist enqueue degradation metadata:", error);
    }
}

async function tryResolveExistingByClientMessageId(input: {
    clientMessageId: string;
    locationId: string;
    conversationId: string;
    contactId: string;
}): Promise<EnqueueWhatsAppOutboundResult | null> {
    if (!input.clientMessageId) return null;

    const existing = await (db as any).message.findFirst({
        where: {
            clientMessageId: input.clientMessageId,
            conversationId: input.conversationId,
        },
        include: {
            outboundWhatsAppOutbox: {
                select: {
                    id: true,
                    status: true,
                    scheduledAt: true,
                    payload: true,
                    transport: true,
                    locationId: true,
                    contactId: true,
                },
            },
        },
    });

    if (
        !existing?.id
        || !existing?.outboundWhatsAppOutbox?.id
        || existing.outboundWhatsAppOutbox.locationId !== input.locationId
        || existing.outboundWhatsAppOutbox.contactId !== input.contactId
    ) return null;

    return {
        queued: true,
        messageId: String(existing.id),
        clientMessageId: input.clientMessageId,
        outboxJobId: String(existing.outboundWhatsAppOutbox.id),
        scheduledAt: new Date(existing.outboundWhatsAppOutbox.scheduledAt || new Date()).toISOString(),
        typing: {
            delayMs: Number((existing.outboundWhatsAppOutbox.payload || {})?.initialTypingDelayMs || 0),
            reason: "length_based",
            snapshot: (existing.outboundWhatsAppOutbox.payload || {})?.typingPolicySnapshot || {},
        },
        transport: (existing.outboundWhatsAppOutbox.transport || "cloud_api") as WhatsAppTransport,
        stoSecureDelivery: Boolean((existing.outboundWhatsAppOutbox.payload || {})?.stoSecureDelivery),
        outboxStatus: String(existing.outboundWhatsAppOutbox.status || "pending"),
        queueAccepted: true,
        dispatchMode: "queued",
    };
}

export async function enqueueWhatsAppOutbound(input: EnqueueWhatsAppOutboundInput): Promise<EnqueueWhatsAppOutboundResult> {
    const actionStartedAtMs = Date.now();
    const locationId = String(input.locationId || "").trim();
    const conversationInternalId = String(input.conversationInternalId || "").trim();
    const conversationGhlId = String(input.conversationGhlId || "").trim();
    const contactId = String(input.contactId || "").trim();
    const source = String(input.source || "app_user").trim() || "app_user";
    const kind = input.kind;
    const templateName = String(input.templateName || "").trim();
    const templateLanguage = String(input.templateLanguage || "").trim();
    const normalizedBody = normalizeBody(input.body) || (kind === "template" && templateName ? `[Template: ${templateName}]` : "");
    const transport = input.transport || "cloud_api";
    const clientMessageId = normalizeClientMessageId(input.clientMessageId);
    const linkPreviewRequested = kind === "text"
        ? input.linkPreviewRequested ?? getWhatsAppLinkPreviewDecision(normalizedBody).shouldRequestPreview
        : false;
    const retryMessageId = String(input.retryMessageId || "").trim();
    logWhatsAppSendLifecycle("enqueue_started", {
        clientMessageId,
        locationId,
        conversationId: conversationInternalId,
        kind,
        transport,
    });

    if (!locationId || !conversationInternalId || !conversationGhlId || !contactId) {
        throw new Error("Missing required WhatsApp enqueue identifiers.");
    }
    if (!normalizedBody) {
        throw new Error("Cannot queue an empty WhatsApp message.");
    }

    const stoSecureDelivery = transport === "web_bridge" && Boolean(
        await (db as any).whatsAppWebBridgeSession.findUnique({
            where: { locationId },
            select: { egressMode: true },
        }).then((session: any) => session?.egressMode === "device_tunnel").catch(() => false)
    );

    const existingByClientMessageId = await tryResolveExistingByClientMessageId({
        clientMessageId,
        locationId,
        conversationId: conversationInternalId,
        contactId,
    });
    if (existingByClientMessageId) return existingByClientMessageId;

    await requireOutreachDelivery({
        locationId, conversationId: conversationInternalId, contactId, channel: "whatsapp",
        actorUserId: source === "viewing_reminder" ? undefined : input.actorUserId ?? null,
        ...(transport === "web_bridge" && input.linkedReply && {
            substoLinkedSessionId: input.linkedReply.sessionId, expectedPhone: input.linkedReply.phone,
        }),
        automated: source !== "app_user" || kind !== "text", body: normalizedBody,
    });
    const attachment = input.attachment;
    if (kind === "template") {
        if (!templateName || !templateLanguage) {
            throw new Error("Template name and language are required for WhatsApp template sends.");
        }
    } else if (kind !== "text") {
        if (!attachment?.objectKey || !attachment?.contentType || !attachment?.fileName) {
            throw new Error("Missing media attachment metadata for WhatsApp outbound enqueue.");
        }
    }

    const messageCreatedAt = new Date();

    let txResult: {
        messageId: string;
        outboxId: string;
        scheduledAt: Date;
        typing: WhatsAppTypingDelayResult;
    };

    try {
        const dbCreateStartedAtMs = Date.now();
        txResult = await db.$transaction(async (tx) => {
            const lastInbound = await tx.message.findFirst({
                where: {
                    conversationId: conversationInternalId,
                    direction: "inbound",
                },
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                select: { createdAt: true },
            });

            const typing = computeWhatsAppTypingDelay({
                body: normalizedBody,
                messageCreatedAt,
                lastInboundMessageAt: lastInbound?.createdAt || null,
                isRetryAttempt: Boolean(retryMessageId),
            });

            const scheduledAt = new Date(messageCreatedAt.getTime() + Math.max(typing.delayMs, 0));
            const idempotencyKey = `wa_outbox:${locationId}:${conversationInternalId}:${clientMessageId}`;

            if (retryMessageId) {
                const retryCandidate = await (tx as any).message.findFirst({
                    where: {
                        id: retryMessageId,
                        conversationId: conversationInternalId,
                        direction: "outbound",
                    },
                    select: {
                        id: true,
                        body: true,
                        status: true,
                        outboundWhatsAppOutbox: {
                            select: {
                                id: true,
                                locationId: true,
                                conversationId: true,
                                contactId: true,
                                transport: true,
                                kind: true,
                                status: true,
                                lockedAt: true,
                                payload: true,
                            },
                        },
                    },
                });
                const retryOutbox = retryCandidate?.outboundWhatsAppOutbox;
                const eligibility = getWhatsAppManualRetryEligibility({
                    scopeMatches: Boolean(
                        retryCandidate
                        && retryOutbox
                        && retryOutbox.locationId === locationId
                        && retryOutbox.conversationId === conversationInternalId
                        && retryOutbox.contactId === contactId
                        && retryOutbox.transport === transport
                    ),
                    kind: retryOutbox?.kind,
                    bodyMatches: normalizeBody(retryCandidate?.body || "") === normalizedBody,
                    messageStatus: retryCandidate?.status,
                    outboxStatus: retryOutbox?.status,
                    outboxLocked: Boolean(retryOutbox?.lockedAt),
                });
                if (!eligibility.eligible || !retryCandidate || !retryOutbox) {
                    throw new Error(`WHATSAPP_MANUAL_RETRY_REJECTED:${eligibility.code}`);
                }

                await (tx as any).message.update({
                    where: { id: retryCandidate.id },
                    data: {
                        status: "sending",
                        source,
                        clientMessageId,
                        wamId: null,
                        updatedAt: messageCreatedAt,
                    },
                });
                const existingPayload = retryOutbox.payload
                    && typeof retryOutbox.payload === "object"
                    && !Array.isArray(retryOutbox.payload)
                    ? retryOutbox.payload
                    : {};
                await (tx as any).whatsAppOutboundOutbox.update({
                    where: { id: retryOutbox.id },
                    data: {
                        status: "pending",
                        scheduledAt,
                        lockedAt: null,
                        lockedBy: null,
                        processedAt: null,
                        lastError: null,
                        rateLimitReason: null,
                        rateLimitNextEligibleAt: null,
                        idempotencyKey,
                        payload: {
                            ...existingPayload,
                            actorUserId: input.actorUserId,
                            text: normalizedBody,
                            messageCreatedAt: messageCreatedAt.toISOString(),
                            typingPolicySnapshot: typing.snapshot,
                            typingDelayReason: typing.reason,
                            initialTypingDelayMs: typing.delayMs,
                            clientMessageId,
                            conversationGhlId,
                            linkPreviewRequested,
                            stoSecureDelivery,
                        },
                    },
                });

                return {
                    messageId: String(retryCandidate.id),
                    outboxId: String(retryOutbox.id),
                    scheduledAt,
                    typing,
                };
            }

            const message = await (tx as any).message.create({
                data: {
                    conversationId: conversationInternalId,
                    body: normalizedBody,
                    type: "TYPE_WHATSAPP",
                    direction: "outbound",
                    status: "sending",
                    source,
                    clientMessageId,
                    createdAt: messageCreatedAt,
                    updatedAt: messageCreatedAt,
                    ...(attachment ? {
                        attachments: {
                            create: [
                                {
                                    fileName: attachment.fileName,
                                    contentType: attachment.contentType,
                                    size: Number(attachment.size || 0),
                                    url: toR2Uri(attachment.objectKey),
                                },
                            ],
                        },
                    } : {}),
                },
                select: { id: true },
            });

            const outbox = await (tx as any).whatsAppOutboundOutbox.create({
                data: {
                    messageId: message.id,
                    conversationId: conversationInternalId,
                    contactId,
                    locationId,
                    transport,
                    kind,
                    scheduledAt,
                    idempotencyKey,
                    payload: {
                        actorUserId: input.actorUserId,
                        linkedReply: input.linkedReply,
                        text: kind === "text" ? normalizedBody : undefined,
                        caption: input.caption ? String(input.caption) : undefined,
                        objectKey: attachment?.objectKey,
                        contentType: attachment?.contentType,
                        fileName: attachment?.fileName,
                        mediaSize: attachment?.size,
                        messageCreatedAt: messageCreatedAt.toISOString(),
                        typingPolicySnapshot: typing.snapshot,
                        typingDelayReason: typing.reason,
                        initialTypingDelayMs: typing.delayMs,
                        clientMessageId,
                        conversationGhlId,
                        templateName: templateName || undefined,
                        templateLanguage: templateLanguage || undefined,
                        templateCategory: input.templateCategory ? String(input.templateCategory) : undefined,
                        templateComponents: input.templateComponents || undefined,
                        pricingIntent: input.pricingIntent ? String(input.pricingIntent) : undefined,
                        linkPreviewRequested: kind === "text" ? linkPreviewRequested : undefined,
                        stoSecureDelivery,
                    },
                },
                select: {
                    id: true,
                    scheduledAt: true,
                },
            });

            return {
                messageId: String(message.id),
                outboxId: String(outbox.id),
                scheduledAt: new Date(outbox.scheduledAt),
                typing,
            };
        });
        logWhatsAppSendLifecycle("db_message_outbox_created", {
            clientMessageId,
            messageId: txResult.messageId,
            outboxJobId: txResult.outboxId,
            db_create_ms: Date.now() - dbCreateStartedAtMs,
            typingDelayMs: txResult.typing.delayMs,
            typingDelayReason: txResult.typing.reason,
            scheduledAt: txResult.scheduledAt.toISOString(),
        });
        await updateConversationLastMessage({
            conversationId: conversationInternalId,
            messageBody: normalizedBody,
            messageType: "TYPE_WHATSAPP",
            messageDate: messageCreatedAt,
            direction: "outbound",
        }).catch((error) => {
            console.error("[WhatsApp Outbox] Failed to update queued conversation summary:", error);
        });
    } catch (error: any) {
        const uniqueTarget = extractUniqueErrorColumns(error);
        if ((error as any)?.code === "P2002" && uniqueTarget.includes("clientMessageId")) {
            const existing = await tryResolveExistingByClientMessageId({
                clientMessageId,
                locationId,
                conversationId: conversationInternalId,
                contactId,
            });
            if (existing) return existing;
        }
        throw error;
    }

    const enqueueDelayMs = Math.max(txResult.scheduledAt.getTime() - Date.now(), 0);
    let queueAccepted = false;
    let dispatchMode: EnqueueWhatsAppOutboundResult["dispatchMode"] = "queued";
    let warning: string | undefined;
    let errorCode: EnqueueWhatsAppOutboundResult["errorCode"] | undefined;
    let queueDegradedMessage: string | null = null;

    try {
        await initWhatsAppOutboundWorker();
    } catch (workerError) {
        console.warn("[WhatsApp Outbox] Worker init failed during enqueue; cron sweeper will recover:", workerError);
    }

    try {
        const queueEnqueueStartedAtMs = Date.now();
        const queueRes = await enqueueWhatsAppOutboundOutboxJob({
            outboxId: txResult.outboxId,
            delayMs: enqueueDelayMs,
        });
        queueAccepted = !!queueRes.accepted;
        logWhatsAppSendLifecycle(queueAccepted ? "queue_enqueue_accepted" : "queue_enqueue_rejected", {
            clientMessageId,
            messageId: txResult.messageId,
            outboxJobId: txResult.outboxId,
            queue_enqueue_ms: Date.now() - queueEnqueueStartedAtMs,
            scheduled_wait_ms: enqueueDelayMs,
            queueJobId: (queueRes as any)?.jobId || null,
            reason: (queueRes as any)?.reason || null,
        });
        if (!queueAccepted) {
            queueDegradedMessage = `Queue rejected enqueue request (${String((queueRes as any)?.reason || "unknown_reason")}).`;
        }
    } catch (queueError) {
        console.warn("[WhatsApp Outbox] Queue add failed during enqueue; cron sweeper will recover:", queueError);
        logWhatsAppSendLifecycle("queue_enqueue_failed", {
            clientMessageId,
            messageId: txResult.messageId,
            outboxJobId: txResult.outboxId,
            scheduled_wait_ms: enqueueDelayMs,
            error: normalizeErrorMessage(queueError),
        });
        queueDegradedMessage = normalizeErrorMessage(queueError);
    }

    if (!queueAccepted) {
        dispatchMode = "inline_fallback_deferred";
        errorCode = "queue_enqueue_failed";

        const queueErrorDetail = queueDegradedMessage || "Queue did not accept outbound enqueue.";
        await markOutboxQueueDegraded(
            txResult.outboxId,
            `[enqueue_degraded] Queue enqueue failed: ${queueErrorDetail}`
        );

        try {
            logWhatsAppSendLifecycle("inline_fallback_started", {
                clientMessageId,
                messageId: txResult.messageId,
                outboxJobId: txResult.outboxId,
            });
            const inlineResult = await processWhatsAppOutboundOutboxJob({
                outboxId: txResult.outboxId,
                workerId: `wa_outbound_inline_${randomUUID()}`,
            });

            if (inlineResult.outcome === "success") {
                dispatchMode = "inline_fallback_sent";
                warning = "Queue enqueue degraded; bypassed typing delay and dispatched immediately via inline fallback.";
                logWhatsAppSendLifecycle("inline_fallback_completed", {
                    clientMessageId,
                    messageId: txResult.messageId,
                    outboxJobId: txResult.outboxId,
                    outcome: inlineResult.outcome,
                });
            } else {
                dispatchMode = "inline_fallback_deferred";
                warning = "Queue enqueue degraded; inline fallback did not complete send. Durable retry remains active.";
                if (inlineResult.outcome === "dead") {
                    errorCode = "inline_dispatch_failed";
                }

                if (inlineResult.error) {
                    await markOutboxQueueDegraded(
                        txResult.outboxId,
                        `[enqueue_degraded] Inline fallback outcome=${inlineResult.outcome}: ${inlineResult.error}`
                    );
                }
            }
        } catch (inlineError) {
            errorCode = "inline_dispatch_failed";
            warning = "Queue enqueue degraded; inline fallback errored. Durable retry remains active.";
            await markOutboxQueueDegraded(
                txResult.outboxId,
                `[enqueue_degraded] Inline fallback error: ${normalizeErrorMessage(inlineError)}`
            );
        }
    }

    logWhatsAppSendLifecycle("enqueue_completed", {
        clientMessageId,
        messageId: txResult.messageId,
        outboxJobId: txResult.outboxId,
        action_total_ms: Date.now() - actionStartedAtMs,
        typingDelayMs: txResult.typing.delayMs,
        scheduled_wait_ms: enqueueDelayMs,
        queueAccepted,
        dispatchMode,
    });

    return {
        queued: true,
        messageId: txResult.messageId,
        clientMessageId,
        outboxJobId: txResult.outboxId,
        scheduledAt: txResult.scheduledAt.toISOString(),
        typing: txResult.typing,
        transport,
        stoSecureDelivery,
        outboxStatus: dispatchMode === "inline_fallback_sent"
            ? (transport === "web_bridge" ? "dispatch_accepted" : "completed")
            : (!queueAccepted ? "failed" : "pending"),
        queueAccepted,
        dispatchMode,
        ...(warning ? { warning } : {}),
        ...(errorCode ? { errorCode } : {}),
    };
}
