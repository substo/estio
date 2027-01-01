import { LIVE_TRANSLATION } from "@/lib/ai/model-policy";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import db from "@/lib/db";
import { quickAssistCatalog } from "@/lib/viewings/sessions/quick-assist-catalog";
import { resolveViewingSessionRequestContext } from "@/lib/viewings/sessions/auth";

export const runtime = "nodejs";

const bodySchema = z.object({
    kind: z.enum(["answer", "transcribe", "translate"]),
    model: z.string().min(1).max(120),
});

const translationModels = new Set<string>(Object.values(LIVE_TRANSLATION));

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const sessionId = (await params).id;
    const context = await resolveViewingSessionRequestContext({ request: req, sessionId, allowClientToken: false, allowAgentToken: true });
    if (!context || context.role === "client") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid model selection." }, { status: 400 });
    const session = await db.viewingSession.findFirst({ where: { id: sessionId, locationId: context.locationId, deletedAt: null }, select: { id: true } });
    if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    const model = parsed.data.model === "automatic" ? null : parsed.data.model;
    if (model) {
        const { kind } = parsed.data;
        const available = kind === "translate"
            ? translationModels.has(model)
            : (await quickAssistCatalog(context)).modelOptions[kind === "answer" ? "assistant" : "transcribe"].some(option => option.value === model);
        if (!available) return NextResponse.json({ error: "This model is unavailable. Select another model in Advanced." }, { status: 400 });
    }
    const data = parsed.data.kind === "answer" ? { assistAnswerModel: model }
        : parsed.data.kind === "transcribe" ? { assistTranscribeModel: model } : { liveModel: model };
    await db.viewingSession.update({ where: { id: sessionId, locationId: context.locationId, deletedAt: null }, data });
    return NextResponse.json({ ok: true });
}
