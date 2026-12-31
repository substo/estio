import { asksAboutCustomerOptOut } from "./outreach";

type Clarification = { reply: string; next: string; recognized?: string; missing?: string };

// Only reuse bounded references, quantities and calendar terms from the enquiry.
const count = /(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[1-9]\d{0,2})/i;
const pets = new RegExp(String.raw`\b(?:a|${count.source}) (?:dogs?|cats?|pets?)\b`, "gi");
const team = new RegExp(String.raw`\b(?:team of ${count.source}|${count.source} (?:people|users|seats|members))\b`, "gi");
const hours = new RegExp(String.raw`\b(?:[1-9]\d?\.\d{1,2}|${count.source}) hours?\b`, "gi");
const date = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December) (?:[12]\d|3[01]|0?[1-9])(?:st|nd|rd|th)?\b/gi;

function propertyQuestion(id: string, text: string): Clarification | null {
    const references = text.match(/\b(?:flat|unit|apartment|villa|house|listing|property|ref) #?\d{1,9}\b(?![-/])/gi);
    if (references && references.length > 1) return null;
    const property = references?.[0];
    const deposit = id === "closer" && /\bdeposit\b/i.test(text);
    const petPolicy = id === "lead_intake_booking" && /\b(?:pets?|dogs?|cats?)\b/i.test(text);
    const market = id === "lead_intake_booking" && /\b(?:on the market|still (?:available|for (?:sale|rent)))\b/i.test(text);
    if (!deposit && id === "closer" && /\bcleaning (?:fee|charge)\b/i.test(text)) return {
        recognized: "Cleaning fee", missing: "Cleaning and refund terms",
        reply: "We need to check the agreement to see which refund terms apply to the cleaning fee.",
        next: "Review the cleaning fee and refund terms in the agreement.",
    };
    if (!deposit && !petPolicy && !market) return null;
    const recognized = deposit ? "Deposit terms" : petPolicy ? "Pet policy" : "Listing availability";
    if (!property) return {
        recognized, missing: "Listing reference",
        reply: "Could you send the listing link or reference so we can check " +
            (deposit ? "the deposit terms?" : petPolicy ? "the pet policy?" : "availability?"),
        next: "Identify the listing and check " + recognized.toLowerCase() + " with the agent.",
    };
    if (deposit) return {
        recognized: recognized + " · " + property, missing: "Verified deposit terms",
        reply: "We need to check the agreement for " + property + " to confirm the deposit amount and whether it is refundable.",
        next: "Check the amount and refund conditions in the agreement with the agent.",
    };
    if (petPolicy) {
        const animals = text.match(pets);
        const subject = animals?.length === 1 && !/\b(?:not|instead|no longer|or)\b/i.test(text) ? animals[0] : "pets";
        return {
            recognized: property + " · " + subject, missing: "Landlord’s pet policy",
            reply: "For " + property + ", we need to check whether the landlord allows " + subject + ".",
            next: "Verify the landlord’s policy, including any limits on the number or type of pets.",
        };
    }
    return {
        recognized: property, missing: "Current availability",
        reply: "We need to check whether " + property + " is still on the market.",
        next: "Verify the current listing status with the agent.",
    };
}

function quoteQuestion(text: string): Clarification | null {
    if (/^(?:(?:hi|hello)[,! ]+)?(?:(?:what(?:'s| is) (?:the |your )?)?(?:prices?|pricing|cost|rates?)|how much)[?!., ]*$/i.test(text)) {
        return {
            recognized: "Price enquiry", missing: "Product or service",
            reply: "Which product or service would you like a price for?",
            next: "Check the current price for the requested item or service.",
        };
    }
    if (!/\b(?:photograph(?:y|er|ers)|photo shoot|photoshoot)\b/i.test(text)) return null;
    const dates = text.match(date);
    const durations = text.match(hours);
    if ((dates && dates.length > 1) || (durations && durations.length > 1) || /\b(?:instead|not|or)\b/i.test(text)) return null;
    const scope = "photography" + (durations ? " for " + durations[0] : "") + (dates ? " on " + dates[0] : "");
    const timeKnown = /\b\d{1,2}(?::\d{2}| ?[ap]m)\b|\b(?:noon|midnight)\b/i.test(text);
    return {
        recognized: scope, missing: timeKnown ? "Availability and rate" : "Start time",
        reply: timeKnown ? "We need to check availability and rates for " + scope + "."
            : "To quote " + scope + ", what start time should we use?",
        next: "Verify the location, availability and rate before sending the photography quote.",
    };
}

export function cancellationPolicyQuestion(text: string) {
    return /\b(?:cancel|cancelling|canceling|cancellation)\b/i.test(text)
        && /\b(?:subscriptions?|plans?|billing|invoices?)\b/i.test(text)
        && /\b(?:cancellation policy|only asking|what happens if|if (?:i|we) cancel|(?:can|could) (?:i|we) cancel [^.!?]{1,60}without)\b/i.test(text)
        && !/\b(?:please cancel|cancel (?:it|now)|(?:can|could|would) you cancel)\b/i.test(text);
}

function softwareQuestion(text: string): Clarification | null {
    if (asksAboutCustomerOptOut(text)) return {
        recognized: "Customer contact preference", missing: "Where the follow-up runs",
        reply: "Which automation sends the follow-up to that customer? Please leave out their contact details.",
        next: "Verify the customer’s contact preference and the automation with support. Do not change the sender’s preferences.",
    };
    if (cancellationPolicyQuestion(text)) return {
        recognized: "Cancellation policy", missing: "Verified billing terms",
        reply: /\binvoices?\b/i.test(text)
            ? "We need to check whether you can still access invoices after cancelling. Your question does not change your plan."
            : "We need to check which cancellation terms apply to your plan.",
        next: "Check the cancellation policy with billing support. Do not cancel the plan or share invoices.",
    };
    if (/\b(?:(?:charged|billed|debited) twice|double[ -](?:charged|billed)|duplicate (?:payment|charge|billing))\b/i.test(text)) return {
        recognized: "Possible duplicate charge", missing: "Verified billing history",
        reply: "Billing support can check the two charges. Please keep card details private.",
        next: "Verify billing access and check for a duplicate charge. Do not promise a refund.",
    };
    if (/\b(?:transfer|change|recover) (?:the |account |project )?ownership\b|\bonly admin(?:istrator)?\b[^.!?]{0,40}\b(?:left|locked out|resigned)\b/i.test(text)) return {
        recognized: "Ownership transfer", missing: "Verified authority",
        reply: "Support needs to verify who can authorize an ownership transfer. Please keep passwords and sign-in codes private.",
        next: "Check the account recovery process with support. Verify authority before changing access.",
    };
    if (/\bimport(?:ing)?\b/i.test(text) && /\b(?:freez\w*|froze|hangs?|stuck|crash\w*|fail\w*|error)\b/i.test(text)) {
        const task = /\bcontacts?\b/i.test(text) ? "contact import" : "import";
        return {
            recognized: "Import issue", missing: "Reproduction details",
            reply: /\b(?:Chrome|Firefox|Safari|Edge)\b/i.test(text)
                ? "Does the " + task + " stop before or after you select the file?"
                : "Which browser are you using when the " + task + " stops?",
            next: "Try to reproduce the import issue with a test file. Do not request customer records.",
        };
    }
    if (/\b(?:annual(?:ly)?|yearly)\b/i.test(text) && /\b(?:plans?|billing|subscriptions?|pricing)\b/i.test(text)) {
        const sizes = text.match(team);
        const size = sizes?.length === 1 && !/\b(?:instead|not|or|no longer)\b/i.test(text) ? sizes[0] : "";
        const forTeam = size ? " for " + (/^team/i.test(size) ? "a " : "") + size : "";
        return {
            recognized: "Annual billing" + forTeam, missing: "Plan availability and terms",
            reply: "Billing support can check whether an annual plan is available" + forTeam + " and which rates apply.",
            next: "Verify annual plan options, seat limits and pricing with billing support.",
        };
    }
    if (/\b(?:remind\w*|notifications?)\b/i.test(text) && /\b(?:sms|text messages?|whatsapp|e-?mail)\b/i.test(text)) {
        const channel = /\bwhatsapp\b/i.test(text) ? "WhatsApp" : /\be-?mail\b/i.test(text) ? "email" : "SMS";
        const kind = /\bviewings?\b/i.test(text) ? "viewing reminders" : "reminders";
        const recipient = /\btenants?\b/i.test(text) ? " to tenants" : "";
        return {
            recognized: channel + " " + kind, missing: channel + " support and setup",
            reply: "We need to check whether the software can send " + kind + recipient + " by " + channel + ".",
            next: "Check " + channel + " support, reminder triggers and recipient settings with product support.",
        };
    }
    if (/\bexport\w*\b/i.test(text) && /\b(?:spreadsheets?|excel|csv)\b/i.test(text)) {
        const data = /\bbookings?\b/i.test(text) ? (/\bdaily\b/i.test(text) ? "daily bookings" : "bookings") : "the data";
        const standalone = /\bwithout\b.{0,30}\bintegrations?\b/i.test(text);
        return {
            recognized: "Spreadsheet export", missing: "Supported export options",
            reply: "Product support can check whether you can export " + data + " to a spreadsheet" +
                (standalone ? " without an integration." : "."),
            next: "Check built-in export formats and scheduling options with product support.",
        };
    }
    return null;
}

export function replyClarification(realm: "estio" | "substo", role: string | undefined, skillId: string | null, message: string): Clarification | null {
    if (!skillId || role === "other") return null;
    const text = message.trim().replace(/\s+/g, " ");
    if (/[\u0370-\u03ff]/u.test(text)) {
        if (skillId !== "product_help" || (role !== "product" && role !== "mixed")) return null;
        if (/συνδεθ|σ[υύ]νδεση/iu.test(text)) return {
            recognized: "Sign-in issue", missing: "Sign-in error",
            reply: "Τι μήνυμα εμφανίζεται όταν προσπαθείτε να συνδεθείτε; Μην στείλετε κωδικούς ή προσωπικά στοιχεία.",
            next: "Check the sign-in error with support. Never ask for credentials.",
        };
        return { reply: "", next: "Ask a Greek-speaking team member to review the software question." };
    }
    if (role === "product" || role === "mixed") {
        if (skillId === "product_help" && /\b(?:need|send|resend|copy of|retrieve|download|locate)\b[^.!?]{0,48}\binvoices?\b/i.test(text)
            && !/\b(?:cancel|ownership|admin|transfer)\b/i.test(text)) return {
            recognized: "Invoice request", missing: "Billing authority",
            reply: "We need to verify billing access before sharing your invoice.",
            next: "Verify billing access and locate the requested invoice. Leave the subscription unchanged.",
        };
        if (skillId === "cancellation" && /\bcancel (?:my |our |the )?(?:subscription|plan)\b/i.test(text)
            && /\binvoices?\b/i.test(text) && !/\b(?:not|don['’]t|never|instead|no longer|keep|changed my mind)\b/i.test(text)) return {
            recognized: "Subscription cancellation and invoice", missing: "Billing authority and invoice access",
            reply: "We need to verify your billing access before cancelling the subscription or sharing " +
                (/\b(?:last|latest|most recent) invoice\b/i.test(text) ? "your last invoice." : "the requested invoice."),
            next: "Verify billing authority, check cancellation terms and locate the requested invoice for secure delivery.",
        };
        if (skillId === "product_help") return softwareQuestion(text);
        if (role === "product") return null;
    }
    if (realm === "estio") return propertyQuestion(skillId, text);
    return skillId === "quote" ? quoteQuestion(text) : null;
}
