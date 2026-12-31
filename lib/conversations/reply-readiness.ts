import { loadCrmRoutePlan } from "@/lib/ai/crm-route-loader";
import { loadPersonalChatGptConnection } from "@/lib/ai/connections-store";
import { isChatGptSubscriptionTransportEnabled } from "@/lib/ai/chatgpt-subscription";

export async function replyReadiness(locationId: string, userId: string) {
    try {
        const plan = await loadCrmRoutePlan({ locationId, operation: "crm_text", interactive: true, requesterDbUserId: userId });
        for (const step of plan.steps) {
            if ((step.personal || step.kind === "chatgpt_subscription") && !isChatGptSubscriptionTransportEnabled()) continue;
            if (step.personal && !await loadPersonalChatGptConnection(userId)) continue;
            return {
                state: "verify" as const, label: step.label,
                reason: step.label + (step.paid ? " uses a paid connection. Spending limits apply." : " uses a subscription. Remaining usage is unverified.") +
                    (plan.steps.some(s => s.paid) && !step.paid ? " A paid fallback may apply." : ""),
            };
        }
        return { state: "unavailable" as const, label: "No connection", reason: plan.stopReason || "Connect an AI service for inbox drafts. A paired Mac alone cannot draft customer replies." };
    } catch {
        return { state: "verify" as const, label: "Check connection", reason: "We could not check the current AI settings. No usage was started." };
    }
}
