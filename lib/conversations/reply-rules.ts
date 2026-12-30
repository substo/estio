export type ReplyRealm = "estio" | "substo";
export type ReplyRules = {
    enabled: boolean;
    style: string;
    disabledSkills: string[];
    instructions: Record<string, string>;
    followUpDays: number;
};

export const defaultReplyRules: ReplyRules = {
    enabled: true, style: "", disabledSkills: [], instructions: {}, followUpDays: 0,
};

type Skill = { id: string; title: string; summary: string; example: string; procedure: string; match: RegExp };

const cancellation: Skill = {
    id: "cancellation", title: "Changes and cancellations", summary: "Handle a cancellation or change without making a commitment.",
    example: "I understand. Which booking would you like to change?",
    procedure: "Acknowledge the request. Confirm only missing details. Never claim a change or refund has happened.",
    match: /\b(cancel(?:ling|lation)?|reschedule|postpone|change (?:my|our|the) (?:booking|appointment|order))\b/i,
};

const estio: Skill[] = [
    { id: "viewing_management", title: "Arrange a viewing", summary: "Agree on a property and a time window.",
      example: "Which time on Friday would work for the viewing?",
      procedure: "Identify the property and requested time. Ask for the missing detail. Treat times as proposals until verified.",
      match: /\b(viewings?|property tour|tour (?:the|this) (?:home|property)|see (?:the|this) (?:villa|apartment|property))\b/i },
    { id: "property_search", title: "Find suitable properties", summary: "Clarify the search before suggesting listings.",
      example: "Which areas would you consider for a two-bedroom home?",
      procedure: "Preserve budget, location, must-haves and exclusions. Ask for one missing criterion. Suggest only verified listings.",
      match: /\b(?:looking for|find|show me|search for|similar|recommend)\b.{0,80}\b(?:homes?|apartments?|property|properties|houses?|villas?|flats?|listings?)\b/i },
    { id: "closer", title: "Deal paperwork", summary: "Explain the next step for a document or deposit.",
      example: "Which part of the agreement would you like the team to check?",
      procedure: "Describe verified steps. Leave legal advice, payment instructions and signing decisions to the team.",
      match: /\b(contract|reservation agreement|deposit|signing|signature|paperwork)\b/i },
    { id: "negotiator", title: "Discuss an offer", summary: "Acknowledge an offer and clarify its terms.",
      example: "Does your offer include the furniture?",
      procedure: "Keep the exact terms. Ask about missing conditions. Never accept, reject or invent a counteroffer.",
      match: /\b(?:counter[ -]?offer|make an offer|my offer|offer of|offer \d+|negotiate|negotiable)\b/i },
    { id: "objection_handler", title: "Address a concern", summary: "Understand concerns without pressuring the buyer.",
      example: "Would you prefer a lower price or a different area?",
      procedure: "Reflect the specific concern. Respect a refusal. Offer an alternative only if requested.",
      match: /\b(too expensive|over (?:my|our) budget|concerned about|worried about)\b/i },
];

const substo: Skill[] = [
    { id: "appointment", title: "Arrange a call", summary: "Clarify timing and the purpose of a meeting.",
      example: "What time on Friday would suit you for a call?",
      procedure: "Clarify the purpose and time zone when needed. Suggest a time window without claiming a confirmed booking.",
      match: /\b(call me|book (?:an? )?appointment|(?:schedule|book|arrange|have|set up)\b.{0,30}\b(?:call|meeting|demo|session))\b/i },
    { id: "partnership", title: "Creator partnerships", summary: "Clarify the brief before agreeing to a collaboration.",
      example: "What deliverables and usage rights do you have in mind?",
      procedure: "Identify the audience, deliverables, rights and deadline. Ask for the most important missing detail. Do not agree to terms.",
      match: /\b(collab(?:oration)?|partnership|sponsor(?:ship|ed)?|media kit|brand deal)\b/i },
    { id: "support", title: "Customer support", summary: "Find the next safe troubleshooting step.",
      example: "What message do you see when you try to sign in?",
      procedure: "Acknowledge the issue. Ask for one non-sensitive detail or give a verified next step. Never request credentials.",
      match: /\b(not working|cannot log in|can't log in|can't access|broken|error|refund|missing order|haven't received)\b/i },
    { id: "quote", title: "Pricing and quotes", summary: "Establish the scope before giving a price.",
      example: "How many people should the quote cover?",
      procedure: "Use only confirmed prices and terms. Ask one question about scope if needed. Do not promise discounts.",
      match: /\b(how much|pricing|price list|quote|estimate|your rates|cost of)\b/i },
];

export function replySkills(realm: ReplyRealm) {
    return [...(realm === "estio" ? estio : substo), cancellation];
}

export function chooseReplySkill(realm: ReplyRealm, rules: ReplyRules, latestMessage: string, request = "") {
    if (!rules.enabled || /\b(?:unsubscribe|stop contacting|do not contact|do not call|remove me|no longer interested)\b/i.test(latestMessage)) return null;
    const skills = replySkills(realm);
    for (const text of [request, latestMessage]) {
        if (!text.trim()) continue;
        if (/\b(don't|do not|avoid|never|unsubscribe|stop contacting|no longer interested)\b/i.test(text)) return null;
        const match = cancellation.match.test(text) ? cancellation : skills.find(skill => skill.match.test(text));
        if (match) return rules.disabledSkills.includes(match.id) ? null : match;
    }
    return null;
}
