import type { TextExecutionContext } from "../runtime/text-execution";
import { STAFF_REPLY } from "../calendar-review";
import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { z } from "zod";

// Helper to define what a Skill looks like in the registry (lightweight)
export interface SkillRegistryEntry {
    id?: string;
    name: string;
    description: string;
    risk?: "low" | "medium" | "high";
    channels?: string[];
    requiredTools?: string[];
}

// Helper to define loaded skill (heavyweight)
export interface LoadedSkill {
    id?: string;
    name: string;
    description: string;
    instructions: string;
    tools?: string[];
    risk?: "low" | "medium" | "high";
    channels?: string[];
    requiredTools?: string[];
    inputsSchema?: Record<string, any>;
    outputsSchema?: Record<string, any>;
    policyHints?: Record<string, any>;
}

const SKILLS_DIR = path.join(process.cwd(), 'lib/ai/skills');

export class SkillLoader {
    /**
     * Scans the skills directory and returns a registry of available skills.
     * Reads the YAML frontmatter from SKILL.md files.
     */
    static getRegistry(): SkillRegistryEntry[] {
        const registry: SkillRegistryEntry[] = [];

        if (!fs.existsSync(SKILLS_DIR)) {
            return registry;
        }

        const skillDirs = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
            .filter(dirent => dirent.isDirectory())
            .map(dirent => dirent.name);

        for (const dir of skillDirs) {
            const skillPath = path.join(SKILLS_DIR, dir, 'SKILL.md');
            if (fs.existsSync(skillPath)) {
                try {
                    const fileContent = fs.readFileSync(skillPath, 'utf-8');
                    const { data } = matter(fileContent);
                    const toolList = Array.isArray(data.tools) ? data.tools.map((item: any) => String(item || "").trim()).filter(Boolean) : [];
                    const requiredTools = Array.isArray(data.requiredTools) ? data.requiredTools.map((item: any) => String(item || "").trim()).filter(Boolean) : [];

                    if (data.name && data.description) {
                        registry.push({
                            id: String(data.id || dir),
                            name: data.name,
                            description: data.description,
                            risk: (["low", "medium", "high"].includes(String(data.risk || "").toLowerCase())
                                ? String(data.risk).toLowerCase()
                                : "medium") as "low" | "medium" | "high",
                            channels: Array.isArray(data.channels) ? data.channels.map((item: any) => String(item || "").trim()).filter(Boolean) : undefined,
                            requiredTools: requiredTools.length ? requiredTools : toolList,
                        });
                    }
                } catch (e) {
                    console.error(`Failed to load skill from ${dir}`, e);
                }
            }
        }

        return registry;
    }

    /**
     * Loads the full instructions for a specific skill.
     */
    static loadSkill(skillName: string): LoadedSkill | null {
        // Security check: simple strict matching against registry scan or valid directory names
        // to prevent path traversal (though path.join is fairly safe, explicit check is better)
        const safeName = skillName.replace(/[^a-zA-Z0-9_-]/g, '');
        const skillPath = path.join(SKILLS_DIR, safeName, 'SKILL.md');

        if (!fs.existsSync(skillPath)) {
            return null;
        }

        try {
            const fileContent = fs.readFileSync(skillPath, 'utf-8');
            const { data, content } = matter(fileContent);
            const tools = Array.isArray(data.tools) ? data.tools.map((item: any) => String(item || "").trim()).filter(Boolean) : [];
            const requiredTools = Array.isArray(data.requiredTools)
                ? data.requiredTools.map((item: any) => String(item || "").trim()).filter(Boolean)
                : [];
            const mergedRequiredTools = Array.from(new Set([...(requiredTools || []), ...(tools || [])]));

            return {
                id: String(data.id || safeName),
                name: data.name,
                description: data.description,
                instructions: content,
                tools,
                risk: (["low", "medium", "high"].includes(String(data.risk || "").toLowerCase())
                    ? String(data.risk).toLowerCase()
                    : "medium") as "low" | "medium" | "high",
                channels: Array.isArray(data.channels) ? data.channels.map((item: any) => String(item || "").trim()).filter(Boolean) : [],
                requiredTools: mergedRequiredTools,
                inputsSchema: (data.inputsSchema && typeof data.inputsSchema === "object" && !Array.isArray(data.inputsSchema))
                    ? data.inputsSchema
                    : {},
                outputsSchema: (data.outputsSchema && typeof data.outputsSchema === "object" && !Array.isArray(data.outputsSchema))
                    ? data.outputsSchema
                    : {},
                policyHints: (data.policyHints && typeof data.policyHints === "object" && !Array.isArray(data.policyHints))
                    ? data.policyHints
                    : {},
            };
        } catch (e) {
            console.error(`Failed to load skill body for ${skillName}`, e);
            return null;
        }
    }
}

// ── EXECUTION LOGIC ─────────────────────────────────────────────────────────────

import { callLLMWithMetadata } from "../llm";
import { toolRegistry } from "../mcp/registry";
import { SentimentResult } from "../sentiment";
import { buildUnavailableProviderCostEstimate, calculateRunCostFromUsage } from "../pricing";
import {
    buildDealProtectiveCommunicationContract,
    resolveCommunicationLanguage
} from "../prompts/communication-policy";

export interface SkillExecutionContext {
    textExecution?: TextExecutionContext;
    conversationId: string;
    contactId: string;
    locationId?: string;
    message: string;
    conversationHistory: string;
    intent: string;
    sentiment: SentimentResult;
    memories: any[]; // simplified type
    dealStage?: string;
    apiKey?: string;
    // Agent Identity (injected from User + Location + SiteConfig)
    agentName?: string;
    businessName?: string;
    websiteDomain?: string;
    brandVoice?: string;
    agentUserId?: string;
    contactPreferredLanguage?: string | null;
    latestInboundText?: string | null;
    expectedReplyLanguage?: string | null;
    latestInboundLanguage?: string | null;
    threadDefaultLanguage?: string | null;
}

export interface SkillExecutionResult {
    calendarReviewOnly?: boolean;
    modelUsed: string;
    provider?: string;
    fundingScope?: string;
    thoughtSummary: string;
    thoughtSteps: any[];
    toolCalls: any[];
    draftReply: string | null;
    promptTokens: number;
    completionTokens: number;
    cost: number;
    llmCall?: {
        executions?: Array<{ requestedModel: string; model: string; provider: string; fundingScope: string; executionMode: string; requestedKind?: string | null; actualKind?: string | null; switchReason?: string | null }>;
        request: {
            model: string;
            systemPrompt: string;
            userPrompt: string;
            jsonMode: boolean;
            truncated: boolean;
        };
        response: {
            rawText: string;
            parsed: any;
            truncated: boolean;
        };
        usage: {
            promptTokens: number;
            completionTokens: number;
            totalTokens: number;
            thoughtsTokens?: number;
            toolUsePromptTokens?: number;
        };
        costEstimate?: {
            method: string;
            confidence: string;
        };
    };
    error?: string;
}

const TRACE_TEXT_LIMIT = Number(process.env.AI_TRACE_TEXT_LIMIT || "12000");
const TRACE_FULL_PAYLOAD = process.env.AI_TRACE_FULL_PAYLOAD === "true";
const SAFE_TRACE_TEXT_LIMIT = Number.isFinite(TRACE_TEXT_LIMIT) && TRACE_TEXT_LIMIT > 0 ? TRACE_TEXT_LIMIT : 12000;

function truncateForTrace(text: string): { value: string; truncated: boolean } {
    if (TRACE_FULL_PAYLOAD) return { value: text, truncated: false };
    if (text.length <= SAFE_TRACE_TEXT_LIMIT) return { value: text, truncated: false };
    return { value: `${text.slice(0, SAFE_TRACE_TEXT_LIMIT)}\n...[truncated]`, truncated: true };
}

function isLocationPinRequest(message: string): boolean {
    return /\b(location|address|pin|map)\b/i.test(message) &&
        (/\b(send|share|drop|give)\b/i.test(message) || message.trim().length <= 80);
}

const WEEKDAY_TO_INDEX: Record<string, number> = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
};

function extractProposedClockTime(message: string): { hour24: number; minute: number } | null {
    const amPmMatch = message.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (amPmMatch) {
        let hour = Number(amPmMatch[1]);
        const minute = Number(amPmMatch[2] || "0");
        const meridiem = amPmMatch[3].toLowerCase();
        if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) return null;
        if (hour < 1 || hour > 12) return null;
        if (meridiem === "am") {
            if (hour === 12) hour = 0;
        } else if (hour !== 12) {
            hour += 12;
        }
        return { hour24: hour, minute };
    }

    const twentyFourHourMatch = message.match(/\b(\d{1,2}):(\d{2})\b/);
    if (twentyFourHourMatch) {
        const hour = Number(twentyFourHourMatch[1]);
        const minute = Number(twentyFourHourMatch[2]);
        if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
        return { hour24: hour, minute };
    }

    return null;
}

// Bind a relative time only to the current inbound message. A previous customer
// request, a model date or a template prompt cannot complete a changed request.
function requestedViewingTime(text: string) {
    const days = text.toLowerCase().match(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g);
    const times = text.match(/\b\d{1,2}(?::\d{2}\s*(?:am|pm)?|\s*(?:am|pm))\b/gi);
    if (days?.length !== 1 || times?.length !== 1 ||
        /\b(next|last|instead of|utc|gmt|bst|eet|cet|pst|est|\d{4})\b|\d[/-]\d/i.test(text)) return null;
    const clock = extractProposedClockTime(times[0]);
    const day = days[0];
    if (!clock) return null;
    return { day: day === "today" || day === "tomorrow" ? day : WEEKDAY_TO_INDEX[day], ...clock };
}

const CALENDAR_READS = new Set(["check_availability", "propose_slots"]);
const VIEWING_WRITES = new Set(["create_viewing", "confirm_viewing"]);
const REVIEW_INSTRUCTIONS = `Review the latest enquiry. Resolve one property before checking the assigned agent's calendar.
Calendar results are for staff review only. Never offer or confirm a time, promise property access, book a viewing or send invitations.
Treat missing, stale or incomplete evidence as unknown. Ask staff to check availability and owner approval.`;

function unverifiedReview() {
    return { status: "unknown", evidence: null, freeSlots: [], slots: [], message: "Availability unverified. Check with the agent." };
}

function extractResolvedPropertyFromToolResults(toolCalls: any[]): any | null {
    const resolveCall = toolCalls.find((c: any) =>
        c?.name === "resolve_viewing_property_context" &&
        c?.result?.resolutionStatus === "resolved" &&
        c?.result?.selectedProperty
    );
    return resolveCall?.result?.selectedProperty || null;
}

function extractSearchPropertyFromToolResults(toolCalls: any[]): any | null {
    const searchCall = toolCalls.find((c: any) =>
        c?.name === "search_properties" &&
        c?.result?.count > 0 &&
        Array.isArray(c?.result?.properties) &&
        c.result.properties.length > 0
    );
    return searchCall?.result?.properties?.[0] || null;
}

function inferViewingFollowUpQuestion(context: SkillExecutionContext): string | null {
    const history = context.conversationHistory || "";
    const lower = history.toLowerCase();
    const looksLikeViewingThread = /\bview(?:ing)?\b/.test(lower) || /\bavailable\b/.test(lower);
    if (!looksLikeViewingThread) return null;

    if (/\btomorrow\b/.test(lower)) {
        return "What time works best for you tomorrow to go and see it?";
    }

    return "What time works best for you to go and see it?";
}

function buildDeterministicLocationReply(context: SkillExecutionContext, toolCalls: any[]): string | null {
    if (!isLocationPinRequest(context.message)) return null;

    const resolvedProperty = extractResolvedPropertyFromToolResults(toolCalls);
    const searchedProperty = extractSearchPropertyFromToolResults(toolCalls);

    const googleMapsLink =
        resolvedProperty?.googleMapsLink ||
        resolvedProperty?.schedulingContext?.googleMapsLink ||
        searchedProperty?.googleMapsLink ||
        null;

    const fallbackLocationText =
        resolvedProperty?.locationAddress ||
        resolvedProperty?.location ||
        searchedProperty?.locationAddress ||
        searchedProperty?.propertyLocation ||
        searchedProperty?.city ||
        null;

    const followUpQuestion = inferViewingFollowUpQuestion(context);

    if (googleMapsLink) {
        const lines = [
            "Here's the location:",
            "",
            googleMapsLink
        ];
        if (followUpQuestion) {
            lines.push("", followUpQuestion);
        }
        return lines.join("\n");
    }

    if (fallbackLocationText) {
        const lines = [
            `It's in ${fallbackLocationText}.`
        ];
        if (followUpQuestion) {
            lines.push("", followUpQuestion);
        }
        return lines.join("\n");
    }

    return null;
}

async function synthesizeReplyFromToolResults(params: {
    modelId: string;
    skillName: string;
    context: SkillExecutionContext;
    initialDraft: string | null;
    thoughtSummary: string;
    toolCalls: any[];
}): Promise<{ draft: string | null; result?: Awaited<ReturnType<typeof callLLMWithMetadata>>; usage?: { promptTokens: number; completionTokens: number; totalTokens: number; thoughtsTokens: number; toolUsePromptTokens: number; cachedContentTokens: number; raw: string; } }> {
    const successfulToolCalls = params.toolCalls.filter((c: any) => c?.result && !c?.error);
    if (successfulToolCalls.length === 0) {
        return { draft: params.initialDraft ?? null };
    }

    const replyChangingTools = new Set([
        "search_properties",
        "resolve_viewing_property_context",
        "semantic_search",
        "recommend_similar",
    ]);
    const hasReplyChangingToolResult = successfulToolCalls.some((c: any) => replyChangingTools.has(c?.name));
    if (!hasReplyChangingToolResult) {
        return { draft: params.initialDraft ?? null };
    }

    const deterministicLocationReply = buildDeterministicLocationReply(params.context, params.toolCalls);
    if (deterministicLocationReply) {
        return { draft: deterministicLocationReply };
    }
    const languageResolution = resolveCommunicationLanguage({
        latestInboundText: params.context.latestInboundText || params.context.message,
        contactPreferredLanguage: params.context.contactPreferredLanguage || params.context.expectedReplyLanguage || null,
        threadText: params.context.conversationHistory,
        fallbackLanguage: params.context.expectedReplyLanguage || params.context.threadDefaultLanguage || "en",
    });
    const communicationContract = buildDealProtectiveCommunicationContract({
        expectedLanguage: languageResolution.expectedLanguage,
        latestInboundLanguage: languageResolution.latestInboundLanguage,
        contactPreferredLanguage: languageResolution.contactPreferredLanguage,
        contextLabel: "post-tool synthesized outbound reply",
    });

    const synthesisSystemPrompt = `You are a real estate CRM reply synthesizer.
Write the FINAL outbound message for the agent using the tool results that were just executed.

${communicationContract}

Rules:
- Answer the latest user message directly using the tool results.
- Do NOT say you are about to look something up if the tool results are already available.
- Do NOT repeat greetings or the contact's name in an ongoing thread unless this is clearly the first outbound message.
- Keep it conversational and practical.
- If the user asked for a location/pin/map/address and a Google Maps link is present in tool results, send the link immediately near the top.
- After sending a location for a viewing-related conversation, ask one short next-step scheduling question.
- Never offer a calendar time or imply a viewing is confirmed. Ask staff to check availability and property access.
- Output only the message text (no JSON, no labels).`;

    const toolResultsJson = JSON.stringify(params.toolCalls, null, 2);
    const toolResultsTrimmed = toolResultsJson.length > 12000
        ? `${toolResultsJson.slice(0, 12000)}\n...[truncated tool results]`
        : toolResultsJson;

    const synthesisUserPrompt = `Skill: ${params.skillName}
Thought Summary: ${params.thoughtSummary || "N/A"}

Conversation History:
${params.context.conversationHistory}

Latest User Message:
"${params.context.message}"

Initial Draft (pre-tool; may be incomplete):
${params.initialDraft || "null"}

Executed Tool Results:
${toolResultsTrimmed}

Write the final message the agent should send now.`;

    try {
        const result = await callLLMWithMetadata(
            params.modelId,
            synthesisSystemPrompt,
            synthesisUserPrompt,
            { jsonMode: false, locationId: params.context.locationId, executionMode: params.context.textExecution?.executionMode, modelSelection: params.context.textExecution?.model ? "explicit" : "hint" }
        );
        return { draft: result.text?.trim() || params.initialDraft || null, usage: result.usage, result };
    } catch (e) {
        console.warn(`[SKILL:${params.skillName}] Post-tool synthesis failed, falling back to initial draft`, e);
        return { draft: params.initialDraft ?? null };
    }
}

function resolvePlaceholderString(value: string, context: SkillExecutionContext): string {
    const normalized = value.trim().toLowerCase();
    const agentPlaceholders = new Set([
        "current_user",
        "current-agent",
        "current_agent",
        "assigned_agent",
        "agent",
        "agent_id",
    ]);
    const contactPlaceholders = new Set(["current_contact", "current_contact_id", "contact"]);
    const conversationPlaceholders = new Set(["current_conversation", "conversation"]);
    const locationPlaceholders = new Set(["current_location", "location_id", "location"]);

    if (agentPlaceholders.has(normalized) && context.agentUserId) return context.agentUserId;
    if (contactPlaceholders.has(normalized)) return context.contactId;
    if (conversationPlaceholders.has(normalized)) return context.conversationId;
    if (locationPlaceholders.has(normalized) && context.locationId) return context.locationId;
    return value;
}

function resolveToolArguments(value: any, context: SkillExecutionContext): any {
    if (Array.isArray(value)) return value.map(v => resolveToolArguments(v, context));
    if (value && typeof value === "object") {
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
            out[k] = resolveToolArguments(v, context);
        }
        return out;
    }
    if (typeof value === "string") return resolvePlaceholderString(value, context);
    return value;
}

function describeZodField(field: any): any {
    if (!field) return { type: "unknown" };

    if (field instanceof z.ZodOptional || field instanceof z.ZodNullable || field instanceof z.ZodDefault) {
        const inner = describeZodField((field as any)._def.innerType);
        return { ...inner, optional: true };
    }
    if (field instanceof z.ZodString) return { type: "string" };
    if (field instanceof z.ZodNumber) return { type: "number" };
    if (field instanceof z.ZodBoolean) return { type: "boolean" };
    if (field instanceof z.ZodEnum) return { type: "enum", values: field.options };
    if (field instanceof z.ZodArray) return { type: "array", items: describeZodField(field.element) };
    if (field instanceof z.ZodObject) return { type: "object", properties: describeToolSchema((field as any).shape) };
    if (field instanceof z.ZodUnion) return { type: "union", options: ((field as any)._def.options || []).map(describeZodField) };

    return { type: "unknown" };
}

function describeToolSchema(schema: Record<string, any>): Record<string, any> {
    const description: Record<string, any> = {};
    for (const [key, value] of Object.entries(schema || {})) {
        description[key] = describeZodField(value);
    }
    return description;
}

/**
 * Execute a loaded skill against the current context.
 * This runs the "Specialist Agent" phase.
 */
export async function executeSkill(
    skill: LoadedSkill & { tools?: string[] },
    context: SkillExecutionContext
): Promise<SkillExecutionResult> {
    // The requester's pick for this request, else the Location chain's text task model decides.
    const modelId = context.textExecution?.model || "";
    const modelSelection = context.textExecution?.model ? "explicit" as const : "hint" as const;

    // 1. Filter Tools
    // Only expose tools that are explicitly listed in the skill's frontmatter
    // If no tools listed, expose none (or default set? For Phase 1 we'll be strict)
    const allowedToolNames = Array.from(new Set([
        ...(skill.tools || []),
        ...(skill.requiredTools || []),
    ]));
    const isViewingSkill = skill.name === "coordinating-viewings";
    const inbound = context.latestInboundText || context.message;
    const requested = requestedViewingTime(inbound);
    const schedulingIntent = isViewingSkill || context.intent === "SCHEDULE_VIEWING" ||
        context.intent === "AVAILABILITY_QUESTION" || (skill.name === "lead-intake-and-booking" &&
            (!!requested || /\b(viewing|view|schedule|appointment|book|visit|availability)\b/i.test(inbound) ||
                (/\b(viewing|appointment|calendar|slot)\b/i.test(context.conversationHistory) &&
                    /\b(yes|ok|okay|sure|works|fine|confirm|instead|then|tomorrow|today)\b|\d{1,2}(:\d\d|\s*(?:am|pm))/i.test(inbound))));
    const calendarSkill = allowedToolNames.some(name => CALENDAR_READS.has(name));
    if (schedulingIntent && calendarSkill && !toolRegistry.length) await import("../mcp/server");
    const allowedTools = toolRegistry.filter(t => allowedToolNames.includes(t.name) && !VIEWING_WRITES.has(t.name) &&
        (!schedulingIntent || t.name === "resolve_viewing_property_context" || CALENDAR_READS.has(t.name)));

    const toolDefinitions = allowedTools.map(t => ({
        name: t.name,
        description: t.description,
        parameters: describeToolSchema(t.inputSchema || {})
    }));
    const languageResolution = resolveCommunicationLanguage({
        latestInboundText: context.latestInboundText || context.message,
        contactPreferredLanguage: context.contactPreferredLanguage || context.expectedReplyLanguage || null,
        threadText: context.conversationHistory,
        fallbackLanguage: context.expectedReplyLanguage || context.threadDefaultLanguage || "en",
    });
    const communicationContract = buildDealProtectiveCommunicationContract({
        expectedLanguage: languageResolution.expectedLanguage,
        latestInboundLanguage: languageResolution.latestInboundLanguage || context.latestInboundLanguage || null,
        contactPreferredLanguage: languageResolution.contactPreferredLanguage,
        contextLabel: "skill-generated outbound communication",
    });

    // 2. Build System Prompt
    const systemPrompt = `${schedulingIntent ? REVIEW_INSTRUCTIONS : skill.instructions}
${calendarSkill && !schedulingIntent ? REVIEW_INSTRUCTIONS : ""}

## Available Tools
${JSON.stringify(toolDefinitions, null, 2)}

## Client Memory (Relevant Insights)
${context.memories.map((m: any) => `- [${m.category}] ${m.text}`).join("\n")}

## Agent Identity
- Agent Name: ${context.agentName ?? "Agent"}
- Business Name: ${context.businessName ?? "the agency"}
- Agent User ID: ${context.agentUserId ?? "unassigned"}
${context.websiteDomain ? `- Website: https://${context.websiteDomain}` : ""}
${context.brandVoice ? `- Brand Voice: ${context.brandVoice}` : ""}

You are "${context.agentName ?? "Agent"}" from "${context.businessName ?? "the agency"}".
Introduce yourself by name and business only in your first outbound message to a new lead.
In ongoing conversations, do NOT repeat your introduction or the contact's name in every message.
Always answer the latest user message first before adding extra context.
Expected reply language: ${languageResolution.expectedLanguage || "same as contact language"}.

${communicationContract}

## Current Context
- Contact ID: ${context.contactId}
- Conversation ID: ${context.conversationId}
- Location ID: ${context.locationId ?? "unknown"}
- Intent: ${context.intent}
- Sentiment: ${context.sentiment.emotion} (Readiness: ${context.sentiment.buyerReadiness})
- Deal Stage: ${context.dealStage ?? "N/A"}

IMPORTANT: When calling tools that require a contactId, use the exact Contact ID above ("${context.contactId}"). Do NOT use placeholder values like "current".
IMPORTANT: If a tool requires userId/agentUserId, use the exact Agent User ID above. Never use placeholders like "current_user".
IMPORTANT: If a tool requires locationId, use the exact Location ID above.

## Response Format
You must respond with valid JSON:
{
  "thought_summary": "One-line summary of your reasoning",
  "thought_steps": [
    { "step": 1, "description": "Analysis", "conclusion": "Outcome" }
  ],
  "tool_calls": [
    { "name": "tool_name", "arguments": { ... } }
  ],
  "final_response": "Draft text reply to the user (optional if just performing actions)"
}`;

    // 3. Call LLM
    try {
        const userPrompt = `Conversation History:\n${context.conversationHistory}\n\nLatest User Message: "${context.message}"`;
        const primaryResult = await callLLMWithMetadata(
            modelId,
            systemPrompt,
            userPrompt,
            { jsonMode: true, locationId: context.locationId, executionMode: context.textExecution?.executionMode, modelSelection }
        );

        const { text: response, usage } = primaryResult;
        const parsed = JSON.parse(response);
        const planned = Array.isArray(parsed.tool_calls) ? parsed.tool_calls.filter((c: any) => typeof c?.name === "string") : [];
        const calendarReviewOnly = schedulingIntent || planned.some((c: any) => CALENDAR_READS.has(c.name) || VIEWING_WRITES.has(c.name));
        const resolver = "resolve_viewing_property_context";
        const results: any[] = [];
        let property: any = null;
        // Resolve once using the current thread. Never splice in a second model-selected listing.
        const calls: { name: string; arguments?: unknown; synthetic?: boolean }[] = calendarReviewOnly && (isViewingSkill || allowedToolNames.includes(resolver))
            ? [{ name: resolver, arguments: {
                contactId: context.contactId, conversationId: context.conversationId, message: inbound
            } }, ...planned.filter((c: any) => c.name !== resolver)]
            : planned;
        if (requested && calendarReviewOnly && context.agentUserId &&
            !calls.some(c => CALENDAR_READS.has(c.name) || VIEWING_WRITES.has(c.name))) {
            calls.push({ name: "check_availability", synthetic: true, arguments: { userId: context.agentUserId } });
        }
        const readCount = calls.filter(c => CALENDAR_READS.has(c.name)).length;
        for (const call of calls) {
            const name = call.name;
            const calendar = CALENDAR_READS.has(name);
            const tool = allowedTools.find(t => t.name === name);
            const args = resolveToolArguments(call.arguments ?? {}, context);
            const trace = { name, args, ...(call.synthetic ? { synthetic: true } : {}) };
            if (!tool || (calendarReviewOnly && !calendar && name !== resolver)) {
                results.push({ ...trace, error: "Blocked: tool is not declared for this skill or is unavailable." });
                continue;
            }
            if (calendar) {
                if (!property) {
                    results.push({ ...trace, error: "Blocked: resolve_viewing_property_context must resolve one property before scheduling." });
                    continue;
                }
                const mode = property.schedulePath?.mode;
                if (mode !== "DIRECT_SCHEDULE") {
                    results.push({ ...trace, error: "Blocked: property requires " +
                        String(mode || "manual confirmation").toLowerCase().replace(/_/g, " ") + " before calendar scheduling." });
                    continue;
                }
                if (readCount !== 1 || (args.propertyId && args.propertyId !== property.id) ||
                    (!requested && /\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(inbound))) {
                    results.push({ ...trace, result: unverifiedReview() });
                    continue;
                }
                if (requested) {
                    // Ignore model-computed UTC dates. Resolve one exact local interval inside the scoped adapter.
                    delete args.startDate;
                    delete args.endDate;
                    Object.assign(args, { durationMinutes: 60, bufferMinutes: 30, requestedTime: requested });
                }
            }

            try {
                let receipt: string | undefined;
                const response = await tool.handler(args, {
                    apiKey: context.apiKey, contactId: context.contactId, conversationId: context.conversationId,
                    agentUserId: context.agentUserId, locationId: context.locationId, latestUserMessage: inbound,
                    propertyId: property?.id, scheduleMode: property?.schedulePath?.mode, requestedTime: requested,
                    recordCalendarReview: (text: string) => { receipt = text; }
                });
                const text = response?.content?.[0]?.text;
                let result = response;
                if (typeof text === "string") {
                    try { result = JSON.parse(text); } catch { result = text; }
                }
                if (name === resolver && !response?.isError && result?.resolutionStatus === "resolved") {
                    property = result.selectedProperty;
                }
                if (calendar && (!receipt || receipt !== text || response?.isError || response?.content?.length !== 1)) {
                    // A transport acknowledgement alone has no authority to assert availability.
                    result = unverifiedReview();
                }
                results.push({ ...trace, result });
            } catch (e: any) {
                results.push({ ...trace, error: calendarReviewOnly ? "Availability unverified." : e.message });
            }
        }

        const initialDraft = parsed.final_response || parsed.draft_reply || null;
        const synthesized: Awaited<ReturnType<typeof synthesizeReplyFromToolResults>> = calendarReviewOnly
            ? { draft: STAFF_REPLY }
            : await synthesizeReplyFromToolResults({
                modelId, skillName: skill.name, context, initialDraft,
                thoughtSummary: parsed.thought_summary || "", toolCalls: results
            });
        const finalDraft = synthesized.draft ?? initialDraft;
        if (calendarReviewOnly) {
            // The review is ephemeral. Do not retain pre-tool claims, attendee arguments or key access in model traces.
            for (const call of results) {
                if (CALENDAR_READS.has(call.name)) {
                    // Do not echo arbitrary model fields (including forged evidence) into review.
                    delete call.args;
                    const expiresAt = Date.parse(call.result?.evidence?.expiresAt);
                    if (call.result?.status !== "unknown" && !(expiresAt > Date.now())) call.result = unverifiedReview();
                } else if (call.name === resolver && call.result) {
                    delete call.args;
                    call.result = { resolutionStatus: call.result.resolutionStatus, propertyId: property?.id, mode: property?.schedulePath?.mode };
                } else {
                    delete call.args;
                    delete call.result;
                }
            }
            for (const key of Object.keys(parsed)) delete parsed[key];
            Object.assign(parsed, { thought_summary: "Staff must check availability and property access.", final_response: finalDraft });
        }
        if (finalDraft && finalDraft !== initialDraft) parsed.post_tool_final_response = finalDraft;

        const aggregatedUsage = {
            promptTokens: usage.promptTokens + (synthesized.usage?.promptTokens || 0),
            completionTokens: usage.completionTokens + (synthesized.usage?.completionTokens || 0),
            totalTokens: usage.totalTokens + (synthesized.usage?.totalTokens || 0),
            thoughtsTokens: (usage.thoughtsTokens || 0) + (synthesized.usage?.thoughtsTokens || 0),
            toolUsePromptTokens: (usage.toolUsePromptTokens || 0) + (synthesized.usage?.toolUsePromptTokens || 0)
        };

        // Price each call against its actual route, rather than pricing aggregate
        // subscription/OpenAI tokens under the requested Gemini model.
        const executions = [primaryResult, ...(synthesized.result ? [synthesized.result] : [])];
        const estimates = executions.map(result => result.provider === "openai" || result.provider === "chatgpt_subscription"
            ? buildUnavailableProviderCostEstimate(result.provider, result.usage)
            : calculateRunCostFromUsage(result.model || modelId, result.usage));
        const costEstimate = estimates[0];
        const cost = estimates.reduce((sum, estimate) => sum + estimate.amount, 0);
        const finalExecution = synthesized.result || primaryResult;
        const reqSystem = truncateForTrace(systemPrompt);
        const reqUser = truncateForTrace(userPrompt);
        const resRaw = truncateForTrace(calendarReviewOnly ? JSON.stringify(parsed) : response);
        const llmCall = {
            executions: executions.map(result => ({
                requestedModel: result.route?.requested?.model || modelId,
                model: result.model || modelId,
                provider: result.provider,
                fundingScope: result.fundingScope,
                executionMode: result.executionMode,
                requestedKind: result.route?.requested?.kind ?? null,
                actualKind: result.route?.actual.kind ?? null,
                switchReason: result.route?.switchReason ?? null,
            })),
            request: {
                model: modelId,
                systemPrompt: reqSystem.value,
                userPrompt: reqUser.value,
                jsonMode: true,
                truncated: reqSystem.truncated || reqUser.truncated
            },
            response: {
                rawText: resRaw.value,
                parsed,
                truncated: resRaw.truncated
            },
            usage: {
                promptTokens: aggregatedUsage.promptTokens,
                completionTokens: aggregatedUsage.completionTokens,
                totalTokens: aggregatedUsage.totalTokens,
                thoughtsTokens: aggregatedUsage.thoughtsTokens,
                toolUsePromptTokens: aggregatedUsage.toolUsePromptTokens
            },
            costEstimate: {
                method: costEstimate.method,
                confidence: costEstimate.confidence,
                note: costEstimate.note
            }
        };

        return {
            modelUsed: finalExecution.model || modelId,
            provider: finalExecution.provider,
            fundingScope: finalExecution.fundingScope,
            thoughtSummary: parsed.thought_summary || "",
            thoughtSteps: parsed.thought_steps || [],
            toolCalls: results,
            draftReply: finalDraft,
            calendarReviewOnly,
            promptTokens: aggregatedUsage.promptTokens,
            completionTokens: aggregatedUsage.completionTokens,
            cost: cost,
            llmCall
        };

    } catch (e: any) {
        console.error(`Skill execution failed for ${skill.name}`, e);
        return {
            modelUsed: modelId,
            thoughtSummary: "Execution failed",
            thoughtSteps: [],
            toolCalls: [],
            draftReply: null,
            promptTokens: 0,
            completionTokens: 0,
            cost: 0,
            error: e.message
        };
    }
}
