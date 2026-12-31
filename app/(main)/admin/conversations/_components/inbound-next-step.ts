import { changesBooking, stopsOutreach, defaultReplyRules, chooseReplySkill, type ReplyRules } from "@/lib/conversations/reply-rules";
import { outreachDecision } from "@/lib/conversations/outreach";
import type { Conversation, Message } from "@/lib/ghl/conversations";

type Thread = Pick<Conversation, "id" | "contactId" | "providerContactId" | "legacyContactId" | "status">;
type Source = Pick<Message, "id" | "conversationId" | "contactId" | "direction" | "body" | "type" | "dateAdded">;

const customerChannel = /^(TYPE_)?(SMS(_RELAY)?|WHATSAPP|EMAIL|WEBCHAT|LIVE_CHAT)$/i;

export function inboundSource(thread: Thread, messages: readonly Source[]) {
    if (!thread.id || !thread.contactId || thread.status === "closed") return null;
    // Do not infer the next action from a stale or ambiguously ordered snapshot.
    let latest: Source | undefined;
    let time = -Infinity;
    let tied = false;
    for (const message of messages) {
        const date = Date.parse(message.dateAdded);
        if (!Number.isFinite(date)) return null;
        if (date === time) tied = true;
        if (date > time) {
            latest = message;
            time = date;
            tied = false;
        }
    }
    if (!latest?.id || tied || latest.direction !== "inbound" || latest.conversationId !== thread.id) return null;
    // Local contacts without a provider ID have an empty ID in message-loading.ts.
    if (latest.contactId && ![thread.contactId, thread.providerContactId, thread.legacyContactId].includes(latest.contactId)) return null;
    if (!customerChannel.test(latest.type)) return null;
    return latest.body?.trim() ? latest : null;
}

export function taskProposal(body: string) {
    const text = body.trim();
    const action = stopsOutreach(text) ? "Review stop request" : changesBooking(text) ? "Review change" : "Follow up";
    return { title: (action + ": " + text.replace(/\s+/g, " ")).slice(0, 200), description: text };
}

type VisibleMessage = Source & Partial<Pick<Message, "status" | "sendState" | "outboxState">>;

function isSent(message: VisibleMessage) {
    const states = [message.status, message.sendState, message.outboxState?.status]
        .filter((state): state is string => Boolean(state));
    return states.length > 0 && states.every(state => /^(sent|delivered|read|completed)$/i.test(state));
}

export function conversationBrief(thread: Thread, messages: readonly VisibleMessage[], realm: "estio" | "substo", rules: ReplyRules = defaultReplyRules) {
    const latest = inboundSource(thread, messages);
    if (!latest) return null;
    const request = latest.body.trim();
    if (stopsOutreach(request)) return {
        request, proposal: null, earlier: undefined,
        missing: "Check what the contact wants to stop.",
        next: "Review any planned contact or booking before taking action.",
    };
    const skill = chooseReplySkill(realm, rules, request);
    if (outreachDecision(request).quoteDeclined) return {
        request, proposal: null, earlier: undefined, missing: "Check the separate support request.",
        next: "Offer help with the issue. Do not send a quote.",
    };
    const proposal = realm !== "estio" || !skill ? null
        : skill.id === "viewing_management" ? "viewing" as const
        : !rules.disabledSkills.includes("requirements") &&
            ["property_search", "lead_qualification", "requirements"].includes(skill.id) ? "requirements" as const : null;
    const appointment = proposal === "viewing" || /\b(call|meeting|appointment|book|schedule|available|availability)\b/i.test(request);
    const pricing = /\b(price|cost|quote|pricing|estimate|how much)\b/i.test(request);
    const change = changesBooking(request);
    const missing = change ? "Check the original arrangement and what needs to change." : appointment
        ? proposal ? "Check the property, preferred time and access." : "Check the date, time zone and availability."
        : proposal ? "Check the area, budget and must-have features."
        : pricing ? "Check the scope, quantity and current price."
        : "Check which details still need an answer.";
    const next = change ? "Verify the change before confirming anything." : appointment ? "Verify availability before offering a time."
        : proposal ? "Compare the request with the saved requirements."
        : pricing ? "Verify the price before sending a quote."
        : "Answer the request or ask a follow-up question.";

    // Quote the exchange for staff review. A phrase match cannot establish an active agreement.
    const contacts = [thread.contactId, thread.providerContactId, thread.legacyContactId];
    const agreementLanguage = /\b(agreed|confirmed|i’ll|we’ll|i'll|we'll|i will|we will|cancelled|canceled|reschedule|instead)\b/i;
    let earlier: VisibleMessage | undefined;
    let time = -Infinity;
    for (const message of messages) {
        if (!message.id || message.id === latest.id || message.conversationId !== thread.id) continue;
        if (message.contactId && !contacts.includes(message.contactId)) continue;
        if (!customerChannel.test(message.type) || !agreementLanguage.test(message.body)) continue;
        if (message.direction !== "inbound" && !(message.direction === "outbound" && isSent(message))) continue;
        const date = Date.parse(message.dateAdded);
        if (date < time) continue;
        earlier = date === time ? undefined : message;
        time = date;
    }
    if (skill?.id === "product_help") return { request, proposal: null, earlier, missing: "Check the requested software feature.", next: "Check with product support." };
    if (!rules.enabled || (!skill && (rules.setup?.role === "other" || rules.disabledSkills.length))) {
        return { request, proposal: null, earlier, missing: "Review the request.", next: "Choose the next step manually." };
    }
    return { request, proposal, missing, next, earlier };
}
