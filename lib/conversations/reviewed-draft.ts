import { outreachHoldReason } from "./outreach-guard";
import { randomUUID } from "node:crypto";
import type { Location } from "@prisma/client";
import db from "@/lib/db";
import { normalizeDraftOutputLength } from "@/lib/ai/draft-output-length";
import { readReplyRules, resolveReplyGuidance } from "./reply-guidance";
import { refreshGhlAccessToken } from "@/lib/location";
import { ensureLocalContactSynced } from "@/lib/crm/contact-sync";
import { generateDraft } from "@/lib/ai/coordinator";
import { generateDirectBusinessDraft, authorizeComposerDraft, generateSubstoComposerDraft, type DraftOptions } from "@/lib/conversations/composer-draft";
import { getPendingPasteLeadPropertyImports } from "@/lib/queue/paste-lead-property-import";

// Keep HTTP preflight errors available before opening the response stream.
export async function prepareReviewedDraft(
    locationBase: Location, conversationId: string, contactId: string,
    instruction?: string, model?: string, options: DraftOptions = {},
    destination: "composer" | "suggestion" = "composer",
) {
    const target = await authorizeComposerDraft(locationBase, conversationId, contactId, options);
    if (!target) return { error: "Unauthorized", status: 403 } as const;
    const verifyOutreach = () => outreachHoldReason({
        locationId: target.locationId, contactId: target.contactId, conversationId: target.conversationId,
        channel: options.channel, automated: destination === "suggestion",
    });
    const restriction = await verifyOutreach();
    if (restriction) return { error: restriction, status: 403 } as const;
    const substo = target.realm === "substo";
    const mode = options.mode ?? "chat";
    const baseDraft = options.baseDraft || undefined;
    const guidance = await resolveReplyGuidance({
        locationId: locationBase.id, realm: target.realm, conversationId: target.conversationId, contactId: target.contactId,
        instruction, baseDraft, mode,
    });
    const direct = guidance.direct === true;
    const agency = !substo && !direct;
    let location = locationBase;
    if (agency && locationBase.ghlRefreshToken) {
        try {
            location = await refreshGhlAccessToken(locationBase);
        } catch (error) {
            console.warn("[Reviewed Draft] Failed to refresh token; using existing location token", error);
        }
    }
    if (agency && location.ghlAccessToken && !location.ghlLocationId) {
        return { error: "Misconfigured: Location has no GHL Location ID", status: 400 } as const;
    }

    if (agency && options.ignorePendingPropertyImport !== true) {
        const pendingImports = await getPendingPasteLeadPropertyImports({
            locationId: location.id,
            conversationId: target.conversationId,
        });
        if (pendingImports.length > 0) {
            return { blocked: {
                draft: null, blockedReason: "property_import_pending",
                reasoning: "The contact's property is still importing in the background.",
                pendingPropertyReferences: pendingImports.map((item) => item.publicReference),
            } } as const;
        }
    }

    if (agency && location.ghlAccessToken && target.ghlContactId) {
        await ensureLocalContactSynced(target.ghlContactId, location.id, location.ghlAccessToken);
    }
    let agentName: string | undefined;
    if (agency) {
        const agent = await db.user.findUnique({
            where: { id: target.userId },
            select: { name: true, firstName: true, lastName: true, email: true },
        });
        if (agent) agentName = agent.name || [agent.firstName, agent.lastName].filter(Boolean).join(" ") || agent.email || undefined;
    }

    const checkAccess = async () => {
        if ((await readReplyRules(target.locationId)).version !== guidance.version) {
            throw new Error("Reply settings changed. Review the latest settings and draft again.");
        }
        // A deal link, assignment or external reference can change during generation.
        const current = await authorizeComposerDraft(locationBase, conversationId, contactId, options);
        if (!current || current.userId !== target.userId || current.conversationId !== target.conversationId ||
            current.contactId !== target.contactId) throw new Error("Unauthorized");
        const hold = await verifyOutreach();
        if (hold) throw new Error(hold);
        if (current.lastMessageAt.getTime() !== target.lastMessageAt.getTime()) {
            throw new Error("The conversation changed. Review the latest message and draft again.");
        }
    };

    const run = async (stream = false) => {
        const replyHistory = { skillName: guidance.selectedSkillId, summary: guidance.summary };
        const explicitModel = model?.trim() || undefined;
        const result = direct ? await generateDirectBusinessDraft(target, guidance.instruction, explicitModel, options, guidance.teamGuidance, replyHistory, checkAccess)
            : substo
            ? await generateSubstoComposerDraft(target, guidance.instruction, explicitModel, options, guidance.teamGuidance, replyHistory, checkAccess)
            : await generateDraft({
                conversationId: target.conversationId, contactId: target.contactId,
                locationId: location.id, accessToken: location.ghlAccessToken || "",
                agentName, businessName: location.name || undefined, requiresCalendarReview: guidance.requiresCalendarReview,
                instruction: guidance.instruction, replyHistory, teamGuidance: guidance.teamGuidance, baseDraft, model: explicitModel,
                mode, dealId: options.dealId, draftLanguage: options.draftLanguage,
                channel: options.channel, outputLength: normalizeDraftOutputLength(options.outputLength),
                // Preserve the coordinator's accepted-stream retry guard. Discard raw deltas.
                stream, onToken: stream ? () => undefined : undefined,
                latencyMode: stream ? "fast" : "full", executionMode: "interactive",
            });

        await checkAccess();
        if ("unavailable" in result && result.unavailable) {
            throw new Error("No AI connection can draft this reply. Check the connections in AI settings.");
        }
        if (result.truncated) throw new Error("The AI reply was incomplete. Try a shorter reply.");
        if (!result.draft?.trim()) throw new Error("AI returned an empty draft.");
        // The quick action reloads the review queue. Composer drafts stay in the editor.
        if (destination === "suggestion") {
            const pending = await db.aiSuggestedResponse.create({
                data: {
                    locationId: target.locationId, conversationId: target.conversationId,
                    contactId: target.contactId, dealId: options.dealId || null,
                    body: result.draft, status: "pending", source: "manual",
                    idempotencyKey: `reviewed-draft:${result.agentExecutionId ?? randomUUID()}`,
                    metadata: {
                        model: result.model || null, replyRulesVersion: guidance.version, guidanceSummary: guidance.summary,
                        calendarReviewOnly: guidance.requiresCalendarReview || guidance.selectedSkillId === "viewing_management",
                        skillId: guidance.selectedSkillId, routeReason: guidance.routeReason,
                        requiresHumanApproval: true, agentExecutionId: result.agentExecutionId,
                    },
                },
                select: { id: true },
            });
            try {
                await checkAccess();
            } catch (error) {
                await db.aiSuggestedResponse.updateMany({
                    where: { id: pending.id, locationId: target.locationId, status: "pending" },
                    data: { status: "expired" },
                });
                throw error;
            }
        }
        return {
            ...result, requiresHumanApproval: true as const,
            // Only a freshly reviewed composer can carry the requested place and time.
            // Stored suggestions and trace replay keep the generic staff check.
            draft: destination === "composer" && "viewingDraft" in guidance && guidance.viewingDraft
                ? guidance.viewingDraft : result.draft,
            selectedSkillId: guidance.selectedSkillId, routeReason: guidance.routeReason,
        };
    };
    return { run };
}

export async function generateReviewedDraft(...args: Parameters<typeof prepareReviewedDraft>) {
    const prepared = await prepareReviewedDraft(...args);
    if (prepared.error !== undefined) throw new Error(prepared.error);
    if (prepared.blocked) return prepared.blocked;
    return prepared.run();
}
