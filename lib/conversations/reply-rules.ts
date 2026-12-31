import { cancellationPolicyQuestion, replyClarification } from "./reply-clarification";
import { outreachDecision, stopsOutreach } from "./outreach";
export { stopsOutreach };

export type ReplyRealm = "estio" | "substo";
export type ReplyRules = {
    setup?: { role: "product" | "agency" | "creator" | "business" | "mixed" | "other"; profileVersion: number };
    enabled: boolean;
    style: string;
    disabledSkills: string[];
    instructions: Record<string, string>;
    followUpDays: number;
};

export const replyTones = [
    { name: "Friendly", style: "Write in a warm, conversational voice. Acknowledge the request and ask one helpful question. Use everyday words." },
    { name: "Professional", style: "Use a courteous, professional tone. Give a clear answer first. Ask for the next detail without assuming agreement." },
    { name: "Brief", style: "Keep replies short and direct. Skip the introduction. Ask only for the most important missing detail." },
] as const;

export const defaultReplyRules: ReplyRules = {
    enabled: true, style: "", disabledSkills: [], instructions: {}, followUpDays: 0,
};

type Skill = { id: string; title: string; summary: string; sample: string; example: string; procedure: string; match: RegExp };

const cancellation: Skill = {
    id: "cancellation", title: "Changes and cancellations", summary: "Handle a cancellation or change without making a commitment.",
    sample: "Could we reschedule my booking?",
    example: "I understand. Which booking would you like to change?",
    procedure: "Acknowledge the request. Confirm only missing details. Never claim a change or refund has happened.",
    match: /\b(cancel(?:l?ing|l?ed|lation)?|reschedule|postpone|change (?:my|our|the) (?:booking|appointment|order))\b/i,
};

const estio: Skill[] = [
    { id: "viewing_management", title: "Arrange a viewing", summary: "Agree on a property and a time window.",
      sample: "Hi, can I book a viewing for Friday?",
      example: "Which time on Friday would work for the viewing?",
      procedure: "Identify the property and requested time. Ask for the missing detail. Treat times as proposals until verified.",
      match: /\b(viewings?|(?:view|see) (?:the |this |a |an )?(?:villa|apartment|property|flat|unit|house|listing)|property tour|tour (?:the|this) (?:home|property)|see (?:the|this) (?:villa|apartment|property))\b/i },
    { id: "property_search", title: "Find suitable properties", summary: "Clarify the search before suggesting listings.",
      sample: "Can you find a two-bedroom apartment with a balcony?",
      example: "Which areas would you consider for a two-bedroom home?",
      procedure: "Preserve budget, location, must-haves and exclusions. Ask for one missing criterion. Suggest only verified listings.",
      match: /\b(?:looking for|find|show me|search for|similar|recommend)\b.{0,80}\b(?:homes?|apartments?|property|properties|houses?|villas?|flats?|listings?)\b/i },
    { id: "closer", title: "Deal paperwork", summary: "Explain the next step for a document or deposit.",
      sample: "Could you explain the reservation agreement?",
      example: "Which part of the agreement would you like the team to check?",
      procedure: "Describe verified steps. Leave legal advice, payment instructions and signing decisions to the team.",
      match: /\b(contract|reservation agreement|deposit|cleaning (?:fee|charge)|signing|signature|paperwork)\b/i },
    { id: "negotiator", title: "Discuss an offer", summary: "Acknowledge an offer and clarify its terms.",
      sample: "I would like to make an offer of €275,000.",
      example: "Does your offer include the furniture?",
      procedure: "Keep the exact terms. Ask about missing conditions. Never accept, reject or invent a counteroffer.",
      match: /\b(?:counter[ -]?offer|make an offer|my offer|offer of|offer \d+|negotiate|negotiable)\b/i },
    { id: "objection_handler", title: "Address a concern", summary: "Understand concerns without pressuring the buyer.",
      sample: "I like the house, but it is over my budget.",
      example: "Would you prefer a lower price or a different area?",
      procedure: "Reflect the specific concern. Respect a refusal. Offer an alternative only if requested.",
      match: /\b(too expensive|over (?:my|our) budget|concerned about|worried about)\b/i },
    { id: "lead_intake_booking", title: "First property enquiry", summary: "Answer an enquiry about a specific listing.",
      sample: "Is this villa still available?",
      example: "Which listing would you like to check?",
      procedure: "Check the listing reference and the customer's exact question. Ask for the link if unclear. Never imply availability without confirmation.",
      match: /\b(?:on the market|still (?:available|for (?:sale|rent))|(?:allow|accept)s? (?:(?:a|one|two|three|my|our|\d+) )?(?:pets?|dogs?|cats?)|pet policy)\b|\b(?:interested in|is|enquiring about)\s+(?:this|the|your)\s+(?:listing|apartment|villa|property|house)\b/i },
    { id: "lead_qualification", title: "Buyer and tenant needs", summary: "Identify the next missing search constraint.",
      sample: "We are looking to rent near the university.",
      example: "When would you like to move in?",
      procedure: "Use stated location, budget, timing and buy or rent intent. Ask for only one missing criterion. Never infer financial eligibility.",
      match: /\b(?:looking to|want to|planning to|need to)\s+(?:buy|rent|lease)\b/i },
    { id: "viewing_feedback", title: "After a viewing", summary: "Understand feedback and clarify the next step.",
      sample: "Thanks for showing us the apartment yesterday.",
      example: "What did you think of the layout?",
      procedure: "Acknowledge the visit. Reflect positive and negative feedback accurately. Do not book a second visit or make an offer.",
      match: /\b(?:after (?:our|the|my) viewing|thanks for showing|viewing feedback|follow up after (?:the |a )?viewing)\b/i },
    { id: "requirements", title: "Change search criteria", summary: "Separate a new requirement from an earlier preference.",
      sample: "Our new budget is €1,400 a month.",
      example: "Should I keep the same areas with the new budget?",
      procedure: "Repeat the changed criterion with exact amounts and exclusions. Ask about any ambiguity. Leave the record update for team approval.",
      match: /\b(?:new budget|change (?:my|our) (?:criteria|budget|requirements)|(?:increase|raise|lower) (?:my|our) budget|no longer considering)\b/i },
    { id: "reconnect", title: "Resume a search", summary: "Check whether a previous search is still relevant.",
      sample: "We would like to resume our property search.",
      example: "Are you still looking in the same area?",
      procedure: "Refer to the last verified search. Ask whether plans changed without pressure. Respect opt-outs and avoid artificial urgency.",
      match: /\b(?:restart|resume|reopen) (?:my |our |the )?(?:property )?search\b|\breconnect with (?:the )?(?:buyer|tenant|lead)\b/i },
];

const substo: Skill[] = [
    { id: "appointment", title: "Arrange a call", summary: "Clarify timing and the purpose of a meeting.",
      sample: "Hi, can we schedule a call for Friday?",
      example: "What time on Friday would suit you for a call?",
      procedure: "Clarify the purpose and time zone when needed. Suggest a time window without claiming a confirmed booking.",
      match: /\b(call me|fit (?:me|us) in|(?:an? |any |open |available )slots?|book (?:an? )?appointment|(?:schedule|book|arrange|have|set up)\b.{0,30}\b(?:call|meeting|demo|session))\b/i },
    { id: "partnership", title: "Creator partnerships", summary: "Clarify the brief before agreeing to a collaboration.",
      sample: "Are you open to a paid collaboration for our new collection?",
      example: "What content do you have in mind for the collaboration?",
      procedure: "Acknowledge known deliverables and the usage period. Ask about at most one missing detail in one short question. Prioritize deliverables, then usage period, then whether usage includes paid ads. Never request a list of details or agree to terms.",
      match: /\b(collab(?:oration)?|partnership|sponsor(?:ship|ed)?|media kit|brand deal)\b/i },
    { id: "support", title: "Customer support", summary: "Find the next safe troubleshooting step.",
      sample: "I cannot log in to my account.",
      example: "What message do you see when you try to sign in?",
      procedure: "Acknowledge the issue. Ask for one non-sensitive detail or give a verified next step. Never request credentials.",
      match: /\b(not working|cannot log in|can't log in|can't access|broken|error|refund|missing order|haven't received)\b/i },
    { id: "quote", title: "Pricing and quotes", summary: "Establish the scope before giving a price.",
      sample: "Could you send a quote for a workshop?",
      example: "How many people should the quote cover?",
      procedure: "Use only confirmed prices and terms. Ask one question about scope if needed. Do not promise discounts.",
      match: /\b(how much|pricing|price list|quote|estimate|your rates|cost of)\b|^(?:hi[,! ]+)?(?:prices?|cost|rates?)[?!. ]*$/i },
    { id: "enquiry", title: "New business enquiry", summary: "Clarify the goal before recommending a service.",
      sample: "We would like to hire you for a website redesign.",
      example: "What outcome would make this project a success?",
      procedure: "Identify the desired result, scope and timing. Ask one question about a missing constraint. Do not invent capabilities.",
      match: /\b(?:work with you|hire you|taking (?:on )?new clients|help (?:me|us) with (?:my |our )?project)\b/i },
    { id: "service_fit", title: "Recommend a service", summary: "Match needs to confirmed services.",
      sample: "Which service would you recommend for a new business?",
      example: "Would you prefer a one-off session or ongoing support?",
      procedure: "Compare only confirmed services against the stated need. If the service details are missing, ask for clarification instead of inventing a package.",
      match: /\b(?:which|what|recommend|choose)\b.{0,40}\b(?:packages?|plans?|services?)\b/i },
    { id: "proposal", title: "Follow up on a proposal", summary: "Clarify outstanding decisions without pressuring the customer.",
      sample: "Can we follow up on the proposal you sent?",
      example: "Is there anything in the proposal you would like to go through together?",
      procedure: "Refer to the proposal only if available. Ask about open questions. Never assume agreement or offer an unapproved discount.",
      match: /\b(?:sent (?:you )?(?:a |the )?proposal|follow up (?:on|about) (?:my |the |our )?(?:proposal|quote)|proposal feedback)\b/i },
    { id: "delivery", title: "Project delivery", summary: "Check agreed deliverables, owners and deadlines.",
      sample: "Could I get a project update before Friday?",
      example: "Which milestone would you like an update on?",
      procedure: "Distinguish confirmed milestones from estimates. Identify one missing detail. Never claim completion or agree to a new deadline.",
      match: /\b(?:project (?:update|deadline|status)|delivery date|when will (?:it|this) be ready|milestones?|final files)\b/i },
    { id: "concern", title: "Customer concerns", summary: "Acknowledge a concern and agree on a useful next step.",
      sample: "This is over our budget. Can we reduce the scope?",
      example: "Which part of the scope would you like to revisit?",
      procedure: "Acknowledge the concern without pressure. Clarify trade-offs without changing terms or promising concessions.",
      match: /\b(?:too expensive|over (?:my|our) budget|worried about|concerned about)\b/i },
];

export function replySkills(realm: ReplyRealm) {
    const product: Skill = {
        id: "product_help", title: "Software questions", summary: "Help people use your software.",
        sample: realm === "estio" ? "Can Estio help my agents arrange viewings?" : "Can I turn a reference into an original script on my Mac?",
        example: realm === "estio" ? "Which part of coordination would you like help with?" : "Have you saved the reference on your Mac yet?",
        procedure: "Clarify the workflow or setup step. Check capabilities with the team. Never promise a feature or perform the requested operation.",
        match: /\b(estio|substo|(?:the|your) (?:app|software|system|platform)|automate|software|my mac|sign in|log in|dashboard|subscription|manage leads|for my team)\b/i,
    };
    return [...(realm === "estio" ? estio : substo), cancellation, product];
}

// Preserve the separate support request while all customer-facing work stays on hold.
export function heldIssue(message: string) {
    return /\b(?:track(?:ing)?|parcel|shipment|missing order)\b/i.test(message)
        ? "Check order tracking internally."
        : /\b(?:invoice|billing|payment)\b/i.test(message)
        ? "Review the billing issue internally."
        : /\b(?:account|broken|log in|sign in|password|error)\b/i.test(message)
        ? "Review the account issue with support."
        : null;
}

export function changesBooking(message: string) {
    return cancellation.match.test(message);
}

export function usesProductRole(realm: ReplyRealm, rules: ReplyRules, text: string) {
    return rules.setup?.role === "product" || (rules.setup?.role === "mixed" && replySkills(realm).at(-1)!.match.test(text));
}

export function chooseReplySkill(realm: ReplyRealm, rules: ReplyRules, latestMessage: string, request = "") {
    if (!rules.enabled || stopsOutreach(latestMessage)) return null;
    const skills = replySkills(realm);
    const product = skills.pop()!;
    if (outreachDecision(latestMessage).quoteDeclined) {
        const support = /\b(?:account|fix|broken|help|error|log in|issue)\b/i.test(latestMessage);
        const id = usesProductRole(realm, rules, latestMessage) ? "product_help" : "support";
        return support && !rules.disabledSkills.includes(id) ? replySkills(realm).find(s => s.id === id) ?? null : null;
    }
    const software = usesProductRole(realm, rules, latestMessage || request);
    if (changesBooking(latestMessage) && !(software && cancellationPolicyQuestion(latestMessage))) {
        return rules.disabledSkills.includes(cancellation.id) ? null : cancellation;
    }
    if (software) {
        return !rules.disabledSkills.includes(product.id) && (latestMessage || request).trim() ? product : null;
    }
    if (rules.setup?.role === "other") return null;
    for (const text of [request, latestMessage]) {
        if (!text.trim()) continue;
        if (/\b(don't|do not|avoid|never|unsubscribe|stop contacting|no longer interested)\b/i.test(text)) return null;
        const contextual = skills.find(skill => ["viewing_feedback", "proposal", "requirements"].includes(skill.id) && skill.match.test(text));
        const special = realm === "estio" && /να δω το (?:διαμέρισμα|σπίτι)|\bview (?:it|the villa|this property)\b/iu.test(text)
            ? "viewing_management" : realm === "substo" && /\b(?:videos?|reels?)\b/i.test(text) && /\b(?:usage|rights|ads)\b/i.test(text) ? "partnership" : null;
        const match = cancellation.match.test(text) ? cancellation : special ? skills.find(s => s.id === special) : contextual ?? skills.find(skill => skill.match.test(text));
        if (match) return rules.disabledSkills.includes(match.id) ? null : match;
    }
    return null;
}

type EnquiryPart = {
    body: string | null; type: string; emailThreadId: string | null; direction: string;
    conversationId: string; createdAt: Date;
};

const continuationWindowMs = 24 * 60 * 60 * 1000;
const rateQuestion = /^(?:and )?(?:what(?:'s| is| are) (?:your|the) rates?|how much(?: would (?:this|that) cost)?|(?:your )?rates?)[?.! ]*$/i;
const creatorFact = /^(?:(?:one|two|three|\d{1,3}) (?:videos?|reels?)|\d{1,3}[ -]days? (?:of )?(?:usage(?: rights)?|rights)|organic only|paid ads?)$/i;
const propertyReference = /^(?:villa|property|listing|apartment|house|ref) #?\d{1,9}[.!]?$/i;

const listing = /\b(?:villa|property|listing|apartment|flat|unit|house|ref) #?\d{1,9}\b(?![-/])/gi;
const days = /\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|tomorrow|today)\b/gi;
const times = /\b(?:noon|midnight|(?:[01]?\d|2[0-3])(?::[0-5]\d\s*(?:am|pm)?|\s*(?:am|pm)))\b/gi;
const correction = /^(?:(?:sorry|actually)[, ]+)?(?:correction[:,]?|make (?:that|it)|i meant|change (?:it|that) to|could we do|can we do)\s+(.+?)(?:,? (?:instead|please))?[?.! ]*$/i;
const refundFollowUp = /^(?:(?:also|and)[, ]+)?(?:is (?:it|that|the deposit) refundable|(?:do|will|can) (?:i|we) get (?:it|that|the deposit) back(?: when (?:i|we) (?:leave|move out))?)[?.! ]*$/i;
const invoiceFollowUp = /^(?:(?:also|and)[, ]+)?(?:i (?:still )?need|(?:can|could|would) you (?:please )?(?:send|resend)(?: me)?) (?:a copy of )?(?:my|our|the) (?:last |latest |most recent )?invoice(?: as well| too)?[?.! ]*$/i;
const durationQuote = /^(?:(?:can|could|would) you (?:please )?(?:send (?:me |us )?a )?)?(?:quote|estimate) for (?:one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2}) hours?[?.! ]*$/i;

// Only a single, unambiguous change can supersede an earlier viewing request.
// Carry the listing and omitted day, never a superseded time or free-form notes.
function revisedViewing(previous: string, text: string) {
    const change = correction.exec(text)?.[1];
    if (!change || (!change.match(days) && !change.match(times)) || change.replace(days, "").replace(times, "").replace(/\b(on|at)\b/gi, "").trim()) return null;
    const refs = previous.match(listing);
    const day = change.match(days) ?? previous.match(days);
    const time = change.match(times);
    if (refs?.length !== 1 || day?.length !== 1 || (time && time.length !== 1) ||
        /\b(?:not|except|instead|cancel|ignore|or|call|meeting|also|appointment)\b/i.test(previous)) return null;
    return "Viewing " + refs[0] + " on " + day[0] + (time ? " at " + time[0] : "");
}

export function mayContinueEnquiry(realm: ReplyRealm, rules: ReplyRules, text: string) {
    if (!rules.enabled || rules.setup?.role === "other") return false;
    return realm === "estio"
        ? correction.test(text) || refundFollowUp.test(text) || chooseReplySkill(realm, rules, text)?.id === "viewing_management"
        : rules.setup?.role === "creator" || invoiceFollowUp.test(text) || durationQuote.test(text);
}

// Only a narrow continuation can inherit facts. A different task, a staff
// reply, another email thread, or an ambiguous order ends the exchange.
export function replyEnquiry(realm: ReplyRealm, rules: ReplyRules, newestFirst: readonly EnquiryPart[]) {
    const [latest] = newestFirst;
    const text = latest?.body?.trim() ?? "";
    if (!text || latest.direction !== "inbound" || !rules.enabled ||
        (/email/i.test(latest.type) && !latest.emailThreadId)) return text;
    const viewing = realm === "estio" && chooseReplySkill(realm, rules, text)?.id === "viewing_management";
    const rates = realm === "substo" && rules.setup?.role === "creator" && rateQuestion.test(text);
    if (!mayContinueEnquiry(realm, rules, text) || stopsOutreach(text)) return text;
    const parts = [text];
    for (const [index, row] of newestFirst.slice(1, 3).entries()) {
        const prior = row.body?.trim();
        if (!prior || row.direction !== "inbound" || row.type !== latest.type ||
            row.conversationId !== latest.conversationId || row.emailThreadId !== latest.emailThreadId ||
            row.createdAt >= newestFirst[index].createdAt || latest.createdAt.getTime() - row.createdAt.getTime() > continuationWindowMs) break;
        if (stopsOutreach(prior) || outreachDecision(prior).quoteDeclined) break;
        if (!viewing && !rates) {
            const previous = chooseReplySkill(realm, rules, prior)?.id;
            if (previous === "viewing_management" && realm === "estio") return revisedViewing(prior, text) ?? text;
            // Accept only a dependent question, never a new service or a reversal.
            if (previous === "closer" && /\bdeposit\b/i.test(prior) && refundFollowUp.test(text))
                return prior + "\n" + text;
            if (previous === "cancellation" && invoiceFollowUp.test(text) &&
                /^(?:please )?cancel (?:my|our|the) (?:plan|subscription)[.! ]*$/i.test(prior))
                return prior + "\n" + text;
            if (realm === "substo" && durationQuote.test(text) && /\b(?:photograph(?:y|er|ers)|photo shoot|photoshoot)\b/i.test(prior))
                return prior + "\n" + text;
            break;
        }
        if (viewing) {
            if (propertyReference.test(prior)) parts.unshift(prior);
            break;
        }
        if (!prior.replace(/[.!]$/, "").split(/,\s*|\s+and\s+/i).every(fact => creatorFact.test(fact))) break;
        parts.unshift(prior);
    }
    const combined = parts.join("\n");
    return rates && chooseReplySkill(realm, { ...rules, disabledSkills: [] }, combined)?.id !== "partnership" ? text : combined;
}

type Starter = { reply: string; next: string; recognized?: string; missing?: string; hasViewingRequest?: boolean };

/** A limited, offline clarification. Never interpolate arbitrary message text. */
export function replyStarter(realm: ReplyRealm, rules: ReplyRules, sample: string): Starter {
    const manual = { reply: "", next: "Review the enquiry and write your reply." };
    if (stopsOutreach(sample)) return { reply: "", next: "Review the stop request before contacting this person." };
    const skill = chooseReplySkill(realm, rules, sample);
    if (rules.enabled && /^do you (?:have information in|speak) greek\?$/i.test(sample.trim())) {
        return { recognized: "Language request", missing: "Topic", reply: "Which topic would you like information about in Greek?", next: "Check which materials are available in Greek." };
    }
    if (!skill && rules.enabled && rules.setup?.role !== "other" && !rules.disabledSkills.length) {
        const choices = sample.match(days);
        if (choices?.length === 2 && /\bor\b/i.test(sample) && !/\b(?:not|except|never|cancel)\b/i.test(sample)) {
            return { reply: "Which works better for you, " + choices[0] + " or " + choices[1] + "?",
                missing: "Preferred day", next: "Clarify the preferred day before checking availability." };
        }
        const vague = /^(?:(?:can|could|would) (?:you|we) (?:do|arrange|manage) (?:that|it|this)|is (?:that|it|this) (?:possible|an option))[?.! ]*$/i.test(sample.trim());
        const day = sample.match(days)?.[0];
        const time = sample.match(times)?.[0];
        const timing = sample.trim().replace(days, "#").replace(times, "@");
        const onlyTime = /^(?:(?:can|could|would) (?:you|we) (?:do|arrange|manage) (?:on )?(?:next )?#(?: at @)?|(?:would|does) (?:next )?#(?: at @)? work(?: for you)?)[?.! ]*$/i.test(timing);
        if (vague || (onlyTime && day)) return {
            reply: day ? "What would you like to arrange for " + day + (time ? " at " + time : "") + "?" : "Could you clarify what you’d like us to do?",
            missing: "What the customer needs", next: "Check the earlier exchange before offering a time or service.",
        };
    }
    if (!skill) return manual;
    if (outreachDecision(sample).quoteDeclined) return { ...manual, next: "Review the support request separately. Do not send a quote." };
    const clarification = sample.trim() === skill.sample ? null
        : replyClarification(realm, rules.setup?.role, skill.id, sample);
    if (clarification) return clarification;
    if (skill.id === "product_help") {
        if (!skill.match.test(sample) && !/\b(setup|sign up|error|account|script|workflow|password|viewings?|login|reference)\b/i.test(sample)) return manual;
        const reference = /\b(?:reference|script)\b/i.test(sample);
        const saved = /\b(?:saved|imported|uploaded)\b/i.test(sample);
        return {
            recognized: "Software question", next: "Check the workflow with product support.",
            reply: realm === "substo" && reference
                ? saved ? "Which step are you on with the saved reference?" : "Have you saved the reference on your Mac yet?"
                : /\bviewings?\b/i.test(sample) ? "Which part of arranging viewings would you like your team to manage in the software?"
                : "Which step would you like help with in the app?",
        };
    }
    if (skill.id === "partnership") {
        const videos = sample.match(/\b(?:one|two|three|\d{1,3}) (?:videos?|reels?)\b/i)?.[0];
        const rights = sample.match(/\b\d{1,3}[ -]days?\b/i)?.[0];
        const known = [videos, rights].filter(Boolean).join(", ");
        if (!known && sample.trim() !== skill.sample) return manual;
        const paid = /\b(?:paid ads?|paid media|advertising|organic only)\b/i.test(sample);
        const question = !videos ? "What content do you have in mind?"
            : !rights ? "How long would you like to use the content?"
            : !paid ? "Would the usage include paid ads?" : "Could we review the terms before quoting?";
        return { recognized: known || "Partnership enquiry", next: "Review usage rights and the quote with the team.",
            missing: !videos ? "Deliverables" : !rights ? "Usage period" : !paid ? "Whether usage includes paid ads" : "Team approval",
            reply: known ? "Thanks for the brief on " + known + ". " + question
                : skill.example };
    }
    if (skill.id === "appointment" || skill.id === "viewing_management") {
        const viewing = skill.id === "viewing_management";
        const next = viewing ? "Check access and availability with the agent." : "Check the time zone and availability.";
        if (/να δω το/iu.test(sample)) return { reply: "Θα χρειαστεί να επιβεβαιώσουμε τη διαθεσιμότητα με τον υπεύθυνο.", next };
        if (/\b(?:not|except|instead|cancel|ignore)\b/i.test(sample)) return manual;
        const properties = viewing ? sample.match(listing) : null;
        const requestedDays = sample.match(days);
        const requestedTimes = sample.match(times);
        if ([properties, requestedDays, requestedTimes].some(matches => matches && matches.length > 1)) return manual;
        const property = properties?.[0], day = requestedDays?.[0], time = requestedTimes?.[0];
        const when = [day, time].filter(Boolean).join(" at ");
        const recognized = [property, when].filter(Boolean).join(" · ");
        const missing = !day ? "Preferred day" : !time ? "Preferred time" : viewing && !property ? "Property reference" : "Availability";
        const reply = !day ? "Which day would suit you" + (time ? " at " + time : "") + "?"
            : !time ? "What time on " + day + " would suit you" + (property ? " for " + property : "") + "?"
            : viewing && !property ? "Which property would you like to see " + when + "?"
            : viewing ? "Thanks for suggesting " + when + " for " + property + ". I’ll check availability and access with the agent before confirming."
            : "Thanks for suggesting " + when + ". We need to check availability first.";
        return { reply, recognized, next, missing, hasViewingRequest: Boolean(viewing && property && day && time) };
    }
    return sample.trim() === skill.sample ? { reply: skill.example, next: skill.procedure } : manual;
}
