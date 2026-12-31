import type { TextExecutionContext } from "./runtime/text-execution";
import { resolveLocationGoogleAiApiKey } from "@/lib/ai/location-google-key";
import { getBusinessViewIfAny } from "@/lib/business-profile/service";
import db from "@/lib/db";
import { classifyIntent } from "./classifier";
import { analyzeSentiment } from "./sentiment";
import { startTrace, startSpan, endSpan, endTrace } from "./tracing";
import { validateAction } from "./policy";
import { SkillLoader, executeSkill } from "./skills/loader";
import { getContactInsights, retrieveContext } from "./memory";
import { reflectOnDraft } from "./reflexion";
import { shouldRequireHumanApproval } from "./review-gating";
import {
    detectLanguageFromText,
    inferCommunicationEvidenceFromText,
    resolveCommunicationLanguage
} from "./prompts/communication-policy";

interface OrchestratorInput {
    conversationId: string;
    contactId: string;
    message: string;
    conversationHistory: string;
    dealStage?: string;
    forcedSkill?: string | null;
    forcedIntent?: string | null;
    runtimeSource?: string | null;
    textExecution?: TextExecutionContext;
}

export interface OrchestratorResult {
    model?: string;
    traceId: string;
    intent: string;
    sentiment: any;
    skillUsed: string | null;
    actions: any[];
    draftReply: string | null;
    requiresHumanApproval: boolean;
    calendarReviewOnly?: boolean;
    reasoning: string;
    policyResult?: any;
}

function extractLatestInboundMessageFromHistory(conversationHistory: string): string | null {
    const lines = (conversationHistory || "")
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean);

    for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        if (/^user:\s*/i.test(line)) {
            return line.replace(/^user:\s*/i, "").trim() || null;
        }
    }

    return null;
}

/**
 * Main orchestration function.
 * This replaces the current runAgent() as the primary entry point.
 */
export async function orchestrate(input: OrchestratorInput): Promise<OrchestratorResult> {
    const trace = await startTrace(input.conversationId, "orchestrator");
    const contactData = await db.contact.findFirst({
        where: {
            OR: [{ id: input.contactId }, { ghlContactId: input.contactId }]
        },
        include: { location: true }
    });
    const locationId = contactData?.locationId;

    // ── STEP 1: Classify Intent ──
    const classifySpan = await startSpan(trace, "Classify Intent", "thought");
    const classification = await classifyIntent(input.message, input.conversationHistory, locationId, input.textExecution);
    await endSpan(classifySpan.spanId, classifySpan.startTime, "success", {
        output: `Intent: ${classification.intent} (Risk: ${classification.risk})`
    });

    // ── STEP 2: Analyze Sentiment ──
    const sentimentSpan = await startSpan(trace, "Analyze Sentiment", "thought");
    const sentiment = await analyzeSentiment(input.message, locationId, input.textExecution);
    await endSpan(sentimentSpan.spanId, sentimentSpan.startTime, "success", {
        output: `Sentiment: ${sentiment.emotion}, Readiness: ${sentiment.buyerReadiness}`
    });

    // ── STEP 3: Retrieve Relevant Memory ──
    // Interactive text routing must not trigger an unrelated global-key
    // embedding request. Reuse saved contact knowledge without a provider call.
    const memories = input.textExecution?.executionMode === "interactive"
        ? (await getContactInsights(input.contactId)).slice(0, 5)
        : await retrieveContext(input.contactId, input.message, 5);

    // ── STEP 4: Route to Skill ──
    let skillResult: any = null;
    const latestInboundText = extractLatestInboundMessageFromHistory(input.conversationHistory) || input.message;
    const languageResolution = resolveCommunicationLanguage({
        latestInboundText,
        contactPreferredLanguage: contactData?.preferredLang ?? null,
        threadText: input.conversationHistory,
        fallbackLanguage: "en",
    });
    const communicationEvidence = inferCommunicationEvidenceFromText(`${input.conversationHistory}\n${input.message}`);

    const resolvedIntent = input.forcedIntent || classification.intent;
    const resolvedSkill = input.forcedSkill || classification.suggestedSkill;

    console.log(`[ORCHESTRATOR] Classification: intent=${classification.intent}, skill=${classification.suggestedSkill}, risk=${classification.risk}, resolvedIntent=${resolvedIntent}, resolvedSkill=${resolvedSkill}`);

    if (resolvedSkill) {
        const skillSpan = await startSpan(trace, `Execute Skill: ${resolvedSkill}`, "tool");
        const skill = SkillLoader.loadSkill(resolvedSkill);
        console.log(`[ORCHESTRATOR] Skill loaded: ${skill ? skill.name : 'NULL - SKILL NOT FOUND'}`);
        if (skill) console.log(`[ORCHESTRATOR] Skill tools: ${skill.tools?.join(', ') || 'none'}`);

        if (skill) {
            // Fetch the agent identity.
            // Use assigned agent first; if missing, fall back to first user on the location.
            let agentName = "Agent";
            let agentUserId = contactData?.leadAssignedToAgent ?? contactData?.assignedUserId ?? undefined;
            let agent: { id: string; firstName: string | null; lastName: string | null; name: string | null } | null = null;

            if (agentUserId) {
                agent = await db.user.findUnique({
                    where: { id: agentUserId },
                    select: { id: true, firstName: true, lastName: true, name: true }
                });
            }

            if (!agent && contactData?.locationId) {
                agent = await db.user.findFirst({
                    where: {
                        locations: {
                            some: { id: contactData.locationId }
                        }
                    },
                    orderBy: { createdAt: "asc" },
                    select: { id: true, firstName: true, lastName: true, name: true }
                });
            }

            if (agent) {
                agentUserId = agent.id;
                agentName = agent.firstName
                    ? `${agent.firstName}${agent.lastName ? ' ' + agent.lastName : ''}`
                    : agent.name || "Agent";
            }

            const business = contactData?.locationId ? await getBusinessViewIfAny(contactData.locationId) : null;
            skillResult = await executeSkill(skill, {
                ...input,
                locationId: contactData?.locationId,
                intent: resolvedIntent,
                sentiment,
                memories,
                apiKey: (contactData?.locationId ? await resolveLocationGoogleAiApiKey(contactData.locationId) : null) ?? undefined,
                agentName,
                businessName: contactData?.location?.name ?? undefined,
                websiteDomain: contactData?.location?.domain ?? undefined,
                brandVoice: business?.brandVoice ?? undefined,
                agentUserId,
                contactPreferredLanguage: contactData?.preferredLang ?? null,
                latestInboundText,
                expectedReplyLanguage: languageResolution.expectedLanguage,
                latestInboundLanguage: languageResolution.latestInboundLanguage,
                threadDefaultLanguage: languageResolution.threadDefaultLanguage,
            });

            console.log(`[ORCHESTRATOR] Skill result:`, JSON.stringify({
                modelUsed: skillResult?.modelUsed,
                thoughtSummary: skillResult?.thoughtSummary?.substring(0, 100),
                draftReply: skillResult?.draftReply?.substring(0, 200) || 'NULL/EMPTY',
                toolCalls: skillResult?.toolCalls?.length || 0,
                error: skillResult?.error || 'none',
                cost: skillResult?.cost,
                promptTokens: skillResult?.promptTokens,
                completionTokens: skillResult?.completionTokens
            }));

            await endSpan(skillSpan.spanId, skillSpan.startTime, skillResult.error ? "error" : "success", {
                output: skillResult.draftReply,
                // errorMessage: skillResult.error, // Need to update endSpan signature or metadata usage
                // For now passing as generic metadata
                // Note: existing endSpan signature: (spanId, startTime, status, metadata)
                // metadata is { output?, errorMessage? }
            });
        } else {
            await endSpan(skillSpan.spanId, skillSpan.startTime, "error", { errorMessage: "Skill not found" });
        }
    }

    // ── STEP 5: Policy Check ──
    const policySpan = await startSpan(trace, "Policy Check", "planning");
    const draftLanguage = detectLanguageFromText(skillResult?.draftReply ?? null);
    const policyResult = await validateAction({
        intent: resolvedIntent,
        risk: classification.risk,
        actions: skillResult?.toolCalls ?? [],
        draftReply: skillResult?.draftReply ?? null,
        dealStage: input.dealStage,
        expectedLanguage: languageResolution.expectedLanguage,
        latestInboundLanguage: languageResolution.latestInboundLanguage,
        draftLanguage,
        hasConfirmedReservation: communicationEvidence.hasConfirmedReservation,
        hasConfirmedDeposit: communicationEvidence.hasConfirmedDeposit,
        hasCompetingOfferEvidence: communicationEvidence.hasCompetingOfferEvidence,
        authoritySource: communicationEvidence.authoritySource,
    });

    await endSpan(policySpan.spanId, policySpan.startTime, policyResult.approved ? "success" : "error", {
        output: policyResult.reason
    });

    // ── STEP 6: Reflexion (for high-risk only) ──
    const calendarReviewOnly = skillResult?.calendarReviewOnly === true;
    if (!calendarReviewOnly && classification.risk === "high" && skillResult?.draftReply) {
        const reflexionSpan = await startSpan(trace, "Reflexion (Critic)", "thought");
        skillResult.draftReply = await reflectOnDraft(
            skillResult.draftReply,
            input.conversationHistory,
            resolvedIntent,
            {
                expectedLanguage: languageResolution.expectedLanguage,
                latestInboundMessage: latestInboundText,
                locationId,
                ...input.textExecution,
            }
        );
        await endSpan(reflexionSpan.spanId, reflexionSpan.startTime, "success", {
            output: "Draft refined by critic"
        });
    }

    // End Root Trace
    const finalDraft = skillResult?.draftReply || null;
    console.log(`[ORCHESTRATOR] Final draft being saved to trace: ${finalDraft ? finalDraft.substring(0, 200) : 'NULL'}`);
    console.log(`[ORCHESTRATOR] skillResult exists: ${!!skillResult}, skillResult.draftReply type: ${typeof skillResult?.draftReply}, value: ${JSON.stringify(skillResult?.draftReply)?.substring(0, 200)}`);

    const promptTokens = skillResult?.promptTokens ?? 0;
    const completionTokens = skillResult?.completionTokens ?? 0;
    const totalTokens = promptTokens + completionTokens;
    const traceThoughtSteps = Array.isArray(skillResult?.thoughtSteps) ? [...skillResult.thoughtSteps] : [];
    if (skillResult?.llmCall) {
        traceThoughtSteps.push({
            step: traceThoughtSteps.length + 1,
            description: "LLM call debug payload",
            details: skillResult.llmCall
        });
    }

    // Persist root trace with usage/model/thought details so UI shows accurate data.
    await endTrace(
        trace.traceId,
        skillResult?.error ? "error" : "success",
        finalDraft,
        calendarReviewOnly
            ? skillResult.toolCalls.map(({ name }: { name: string }) => ({ name, result: { status: "unknown", message: "Check with the agent again." } }))
            : skillResult?.toolCalls || [],
        skillResult?.cost || 0,
        {
            prompt: promptTokens,
            completion: completionTokens,
            total: totalTokens
        },
        {
            model: skillResult?.modelUsed,
            thoughtSummary: skillResult?.thoughtSummary ?? `Intent: ${classification.intent}`,
            thoughtSteps: traceThoughtSteps.length > 0 ? traceThoughtSteps : undefined
        }
    );

    // Policy checks and trace persistence can outlast the provider evidence.
    // The returned actions are the only live review surface. Never replay an expired candidate.
    if (calendarReviewOnly) {
        for (const call of skillResult.toolCalls) {
            if ((call.name === "check_availability" || call.name === "propose_slots") &&
                !(Date.parse(call.result?.evidence?.expiresAt) > Date.now())) {
                call.result = { status: "unknown", freeSlots: [], slots: [], evidence: null,
                    message: "Availability unverified. Check with the agent." };
            }
        }
    }

    return {
        traceId: trace.traceId,
        intent: resolvedIntent,
        sentiment,
        skillUsed: resolvedSkill,
        model: skillResult?.modelUsed,
        actions: skillResult?.toolCalls ?? [],
        draftReply: skillResult?.draftReply ?? null,
        calendarReviewOnly,
        requiresHumanApproval: calendarReviewOnly || shouldRequireHumanApproval(classification.risk, policyResult),
        reasoning: skillResult?.thoughtSummary ?? "No specialist skill needed.",
        policyResult
    };
}
