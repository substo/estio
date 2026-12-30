import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getLocationContext } from "@/lib/auth/location-context";
import { summarizeSelectionToCrmLog } from "@/app/(main)/admin/conversations/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SummarizeStreamBody = {
    conversationId?: string;
    selectedText?: string;
    model?: string;
};

const MAX_SELECTION_TEXT_LENGTH = 12000;

function sanitize(value: unknown): string {
    if (typeof value !== "string") return "";
    return value.replace(/\u00a0/g, " ").trim();
}

export async function POST(req: NextRequest) {
    const location = await getLocationContext();
    if (!location) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { userId: clerkUserId } = await auth();
    if (!clerkUserId) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null) as SummarizeStreamBody | null;
    const conversationId = sanitize(body?.conversationId);
    const selectedText = sanitize(body?.selectedText);
    const modelOverride = sanitize(body?.model);

    if (!conversationId) {
        return NextResponse.json({ success: false, error: "conversationId is required" }, { status: 400 });
    }

    const trimmedText = selectedText.length > MAX_SELECTION_TEXT_LENGTH
        ? selectedText.slice(0, MAX_SELECTION_TEXT_LENGTH)
        : selectedText;

    if (!trimmedText || trimmedText.length < 5) {
        return NextResponse.json({ success: false, error: "Selected text is too short" }, { status: 400 });
    }

    // A summary is a write. Publish its text only after the action confirms the saved entry.
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
        async start(controller) {
            const push = (event: Record<string, unknown>) => {
                if (!req.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
            };
            try {
                if (req.signal.aborted) return;
                push({ type: "started", ts: new Date().toISOString() });
                const result = await summarizeSelectionToCrmLog(conversationId, trimmedText, modelOverride || undefined);
                if (!result.success || !result.entry) {
                    push({ type: "error", message: "Could not save this summary." });
                    return;
                }
                push({ type: "chunk", delta: result.summary });
                push({ type: "summary_ready", summary: result.summary });
                push({ type: "complete", entry: result.entry, summary: result.summary, skipped: result.skipped });
            } catch {
                push({ type: "error", message: "Could not confirm the save." });
            } finally {
                if (!req.signal.aborted) controller.close();
            }
        },
    });

    return new NextResponse(stream, {
        headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store, no-transform",
            "X-Content-Type-Options": "nosniff",
        },
    });
}
