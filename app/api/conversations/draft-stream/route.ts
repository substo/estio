import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/db";
import { getLocationContext } from "@/lib/auth/location-context";
import { refreshGhlAccessToken } from "@/lib/location";
import { ensureLocalContactSynced } from "@/lib/crm/contact-sync";
import { generateDraft } from "@/lib/ai/coordinator";
import { authorizeComposerDraft, generateSubstoComposerDraft } from "@/lib/conversations/composer-draft";
import { getPendingPasteLeadPropertyImports } from "@/lib/queue/paste-lead-property-import";
import {
    normalizeDraftOutputLength,
    type DraftOutputLength,
} from "@/lib/ai/draft-output-length";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DraftStreamBody = {
    conversationId?: string;
    contactId?: string;
    instruction?: string;
    baseDraft?: string;
    model?: string;
    options?: {
        mode?: "chat" | "deal";
        dealId?: string;
        draftLanguage?: string | null;
        channel?: "SMS" | "Email" | "WhatsApp" | "SMS_RELAY" | null;
        outputLength?: DraftOutputLength;
        ignorePendingPropertyImport?: boolean;
    };
};

function sanitizeString(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed || undefined;
}

function logDraftStreamTiming(event: string, fields: Record<string, unknown> = {}) {
    console.info("[AI Draft Timing]", JSON.stringify({
        event,
        ts: new Date().toISOString(),
        ...fields,
    }));
}

export async function POST(req: NextRequest) {
    const requestStartedAt = Date.now();
    logDraftStreamTiming("route_stream_request_start");

    const authStartedAt = Date.now();
    const locationBase = await getLocationContext();
    if (!locationBase) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    logDraftStreamTiming("route_stream_auth_end", {
        elapsedMs: Date.now() - authStartedAt,
    });

    const body = await req.json().catch(() => null) as DraftStreamBody | null;
    const conversationId = sanitizeString(body?.conversationId);
    const contactId = sanitizeString(body?.contactId);
    const instruction = sanitizeString(body?.instruction);
    const baseDraft = sanitizeString(body?.baseDraft);
    const model = sanitizeString(body?.model);
    const mode = body?.options?.mode === "deal" ? "deal" : "chat";
    const dealId = sanitizeString(body?.options?.dealId);
    const draftLanguage = sanitizeString(body?.options?.draftLanguage) ?? null;
    const channel = body?.options?.channel === "Email"
        || body?.options?.channel === "WhatsApp"
        || body?.options?.channel === "SMS"
        || body?.options?.channel === "SMS_RELAY"
        ? body.options.channel
        : null;
    const ignorePendingPropertyImport = body?.options?.ignorePendingPropertyImport === true;
    const outputLength = normalizeDraftOutputLength(body?.options?.outputLength);

    if (!conversationId || !contactId) {
        return NextResponse.json({ success: false, error: "conversationId and contactId are required" }, { status: 400 });
    }

    const options = { mode, dealId, draftLanguage, channel, outputLength, baseDraft } as const;
    const target = await authorizeComposerDraft(locationBase, conversationId, contactId, options);
    if (!target) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 403 });
    const substo = target.realm === "substo";

    let location = locationBase;
    const tokenRefreshStartedAt = Date.now();
    if (!substo && locationBase.ghlRefreshToken) {
        try {
            location = await refreshGhlAccessToken(locationBase);
        } catch (error) {
            console.warn("[AI Draft Stream] Failed to refresh token; using existing location token", error);
        }
    }
    logDraftStreamTiming("route_stream_token_refresh_end", {
        elapsedMs: Date.now() - tokenRefreshStartedAt,
        hasToken: !!location.ghlAccessToken,
    });

    if (!substo && location.ghlAccessToken && !location.ghlLocationId) {
        return NextResponse.json({ success: false, error: "Misconfigured: Location has no GHL Location ID" }, { status: 400 });
    }

    if (!substo && !ignorePendingPropertyImport) {
        const pendingImports = await getPendingPasteLeadPropertyImports({
            locationId: location.id,
            conversationId: target.conversationId,
        });
        if (pendingImports.length > 0) {
            return NextResponse.json({
                success: false,
                code: "PROPERTY_IMPORT_PENDING",
                message: "The contact's property is still importing in the background.",
                pendingPropertyReferences: pendingImports.map((item) => item.publicReference),
            }, { status: 409 });
        }
    }

    if (!substo && location.ghlAccessToken && target.ghlContactId) {
        await ensureLocalContactSynced(target.ghlContactId, location.id, location.ghlAccessToken);
    }
    let agentName: string | undefined;
    if (!substo) {
        const agent = await db.user.findUnique({
            where: { id: target.userId },
            select: { name: true, firstName: true, lastName: true, email: true },
        });
        if (agent) agentName = agent.name || [agent.firstName, agent.lastName].filter(Boolean).join(" ") || agent.email || undefined;
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
        async start(controller) {
            const generationStartedAt = Date.now();
            let firstChunkMs: number | null = null;
            let streamWritable = true;
            const push = (payload: Record<string, unknown>) => {
                if (!streamWritable) return false;
                try {
                    controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
                    return true;
                } catch {
                    streamWritable = false;
                    return false;
                }
            };

            try {
                push({
                    type: "started",
                    conversationId,
                    ts: new Date().toISOString(),
                });

                const result = substo
                    ? await generateSubstoComposerDraft(target, instruction, model, options)
                    : await generateDraft({
                        conversationId: target.conversationId,
                        contactId: target.contactId,
                        locationId: location.id,
                        accessToken: location.ghlAccessToken || "",
                        agentName,
                        businessName: location.name || undefined,
                        instruction,
                        baseDraft,
                        model,
                        mode,
                        dealId,
                        draftLanguage,
                        channel,
                        outputLength,
                        stream: true,
                        latencyMode: "fast",
                        executionMode: "interactive",
                        onToken: (chunk) => {
                            if (!chunk) return;
                            if (firstChunkMs === null) {
                                firstChunkMs = Date.now() - generationStartedAt;
                                logDraftStreamTiming("route_stream_first_chunk", {
                                    conversationId,
                                    firstChunkMs,
                                    requestElapsedMs: Date.now() - requestStartedAt,
                                });
                            }
                            push({ type: "chunk", text: chunk });
                        },
                    });

                if (substo) push({ type: "chunk", text: result.draft });
                logDraftStreamTiming("route_stream_complete", {
                    conversationId,
                    elapsedMs: Date.now() - generationStartedAt,
                    requestElapsedMs: Date.now() - requestStartedAt,
                    firstChunkMs,
                    hasDraft: !!result?.draft,
                    truncated: result?.truncated === true,
                    generateDraftTelemetry: result?.telemetry?.stageMs || null,
                });
                push({
                    type: "complete",
                    result,
                });
            } catch (error: any) {
                logDraftStreamTiming("route_stream_failure", {
                    conversationId,
                    elapsedMs: Date.now() - generationStartedAt,
                    requestElapsedMs: Date.now() - requestStartedAt,
                    firstChunkMs,
                    reason: error?.message || String(error),
                });
                console.error("[AI Draft Stream] Error:", error);
                push({
                    type: "error",
                    message: error?.message || "Failed to generate draft",
                });
            } finally {
                if (streamWritable) {
                    try {
                        controller.close();
                    } catch {
                        streamWritable = false;
                    }
                }
            }
        },
    });

    return new NextResponse(stream, {
        headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            "Transfer-Encoding": "chunked",
            "X-Content-Type-Options": "nosniff",
        },
    });
}
