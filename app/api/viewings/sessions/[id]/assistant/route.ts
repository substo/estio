import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { z } from "zod";
import db from "@/lib/db";
import { quickAssistCatalog } from "@/lib/viewings/sessions/quick-assist-catalog";
import { callLLMWithMetadata } from "@/lib/ai/llm";
import { callChatGptSubscriptionWithMetadata } from "@/lib/ai/chatgpt-subscription";
import { securelyRecordAiUsage } from "@/lib/ai/usage-metering";
import { resolveViewingSessionRequestContext } from "@/lib/viewings/sessions/auth";

import { selectQuickAssistModel } from "@/lib/viewings/sessions/quick-assist-models";
import { estimateQuickAssistCost, googleUsageCounts } from "@/lib/viewings/sessions/quick-assist-cost";
import { buildLiveAssistantPrompt } from "@/lib/viewings/sessions/assistant-prompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ prompt: z.string().trim().min(1).max(4000), model: z.string().max(120).default("automatic") });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const context = await resolveViewingSessionRequestContext({
        request: req,
        sessionId: id,
        allowClientToken: false,
        allowAgentToken: true,
    });
    if (!context || context.role === "client") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Enter a question for the assistant." }, { status: 400 });
    const session = await db.viewingSession.findUnique({
        where: { id: context.sessionId },
        select: {
            locationId: true,
            sessionKind: true,
            assistAnswerModel: true,
            agentLanguage: true,
            contact: { select: { name: true } },
            primaryProperty: { select: { title: true, reference: true } },
            messages: { orderBy: { createdAt: "desc" }, take: 12, select: { speaker: true, originalText: true } },
        },
    });
    if (!session || session.locationId !== context.locationId || session.sessionKind !== "quick_translate") return NextResponse.json({ error: "Select Ask AI first." }, { status: 409 });
    const { modelOptions, googleKey: apiKey, userId } = await quickAssistCatalog(context);
    const codexContext = { executionMode: "interactive" as const, locationId: session.locationId, userId };
    if (!modelOptions.assistant.length) return NextResponse.json({ error: "No assistant models available. Check Settings → Connections." }, { status: 503 });
    let selected;
    try {
        // Older clients may omit the model. Honor their saved choice even after a catalog refresh.
        const requested = parsed.data.model === "automatic" ? session.assistAnswerModel || "automatic" : parsed.data.model;
        selected = selectQuickAssistModel(modelOptions.assistant, requested);
    } catch {
        return NextResponse.json({ error: "This model is unavailable. Select another model in Advanced." }, { status: 409 });
    }
    try {
        const recent = session.messages.reverse().map((message) => `${message.speaker}: ${message.originalText}`).join("\n");
        const prompt = buildLiveAssistantPrompt({
            language: session.agentLanguage || "en", contact: session.contact?.name || "not attached",
            property: session.primaryProperty?.title || "not attached", reference: session.primaryProperty?.reference || "no reference",
            recentConversation: recent, request: parsed.data.prompt,
        });
        const result = selected.provider === "Google" && apiKey
            ? await new GoogleGenerativeAI(apiKey).getGenerativeModel({ model: selected.model }).generateContent(prompt)
            : null;
        const openAiResult = selected.provider === "OpenAI API"
            ? await callLLMWithMetadata(selected.value, prompt, undefined, { locationId: session.locationId, executionMode: "background", modelSelection: "explicit", allowedKinds: ["openai_key"] })
            : null;
        const codexResult = selected.provider === "ChatGPT/Codex"
            ? await callChatGptSubscriptionWithMetadata(selected.value, prompt, undefined, { executionContext: codexContext })
            : null;
        const answer = (result?.response.text() || openAiResult?.text || codexResult?.text || "").trim();
        if (!answer) throw new Error("Assistant returned an empty answer.");
        const usage = result?.response.usageMetadata;
        const counts = result ? googleUsageCounts(usage) : { inputTokens: Number(openAiResult?.usage.promptTokens || codexResult?.usage.promptTokens || 0), outputTokens: Number(openAiResult?.usage.completionTokens || codexResult?.usage.completionTokens || 0), cachedInputTokens: Number(openAiResult?.usage.cachedContentTokens || 0), usageAvailable: Number(openAiResult?.usage.totalTokens || codexResult?.usage.totalTokens || 0) > 0 };
        const usedModel = codexResult?.model || openAiResult?.model || selected.model;
        const cost = estimateQuickAssistCost({ ...counts, model: codexResult ? `chatgpt_subscription:${usedModel.replace(/^chatgpt_subscription:/, "")}` : usedModel });
        await securelyRecordAiUsage({
            locationId: session.locationId,
            resourceType: "viewing_session",
            resourceId: context.sessionId,
            featureArea: "viewing_session_assistant",
            action: "viewing_session_assistant_answer",
            provider: result ? "google_gemini" : openAiResult ? "openai" : "chatgpt_subscription",
            model: usedModel,
            inputTokens: counts.inputTokens,
            outputTokens: counts.outputTokens,
            estimatedCostUsd: cost.amount,
            fundingScope: codexResult?.fundingScope,
            userId,
            executionMode: "interactive",
            metadata: { sessionId: context.sessionId, costStatus: cost.status, calculation: cost.calculation, pricingSource: cost.rate?.sourceUrl, pricingVerifiedAt: cost.rate?.verifiedAt, mode: "Assistant" },
        });
        return NextResponse.json({ answer, model: usedModel, provider: selected.provider, cost });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Assistant failed." }, { status: 502 });
    }
}
