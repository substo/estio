// Shared by the offline rehearsal and server. A new topic or an affirmative
// reply never means renewal. The server applies these signals across history.
export type OutreachChannel = "email" | "sms" | "whatsapp" | "call";

export function outreachChannel(value?: string | null): OutreachChannel | null {
    switch (value?.toLowerCase().replace(/^type_/, "")) {
        case "email": return "email";
        case "sms": case "sms_relay": return "sms";
        case "whatsapp": return "whatsapp";
        case "call": case "phone": return "call";
        default: return null;
    }
}

const channels: Record<OutreachChannel, RegExp> = {
    email: /\b(?:e-?mail(?:s|ing)?|mailing list)\b/,
    sms: /\b(?:sms|text(?:s|ing)?)\b/,
    whatsapp: /\bwhats\s?app(?:s|ing)?\b/,
    call: /\b(?:phone calls?|call(?:s|ing)?|phoning|phone)\b/,
};

const declineQuote = /\b(?:not interested in|no longer interested in|don'?t want|do not want|don'?t need|do not need|no) (?:a |the |your |another )?(?:price )?(?:quot(?:e|ation)s?|estimates?)\b/;
const stopVerb = /\b(?:(?:i )?(?:do not|don'?t|no longer) want (?:to receive )?|(?:stop|never|do not|don'?t|no more|no further|quit|cease) (?:ever )?(?:receiving |send(?:ing)? (?:me )?)?)(?:any (?:more )?|the |all |your )?(?:marketing |promotional )?/g;
// Match only the attributed words in a support question. Keep any request
// from the sender (even in the same sentence) available to the normal parser.
const reportedStop = /\bfor (?:a|my|our) (?:contact|customer|client|lead) who (?:said|wrote|replied)[:,]? ["'](?:please )?stop (?:emailing|texting|calling|contacting) me[.!]?["']|\b(?:my|our|a) (?:contact|customer|client|lead) asked (?:us|me) to stop (?:emailing|texting|calling|contacting) them\b/g;

function withoutReportedStop(text: string) {
    if (!/\bhow (?:do|can|should) (?:i|we)\b/.test(text) ||
        !/\b(?:follow[- ]?ups?|reminders?|automation|app|software|settings|opt[- ]?outs?)\b/.test(text)) return text;
    return text.replace(reportedStop, "reported customer preference");
}

export function asksAboutCustomerOptOut(message: string) {
    const text = normalize(message);
    return withoutReportedStop(text) !== text;
}

const remove = /\b(?:remove me|take me off|opt me out|i (?:want to |would like to )?opt out|unsubscribe (?:me|my account|our account))\b|^(?:please )?(?:unsubscribe(?: (?:my|our) account)?|opt out)\b/;

function normalize(message: string) {
    return message.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
        .replace(/<[^>]{1,512}>/g, " ").replace(/&nbsp;/g, " ")
        .replace(/[^\S\n]+/g, " ").trim();
}

export function outreachDecision(message: string) {
    const text = withoutReportedStop(normalize(message));
    const stopped = new Set<OutreachChannel>();
    let broad = false;
    let review = false;
    let quoteDeclined = false;
    for (const clause of text.split(/[.!?;\n]+|,?\s+(?:but|however|instead)\s+/)) {
        const part = clause.trim();
        if (!part) continue;
        if (declineQuote.test(part)) quoteDeclined = true;
        else if (/\b(?:not interested|no longer interested)\b/.test(part)) review = true;

        if (/^(?:please[ ,]+)?stop(?:[ ,]+(?:please|thanks|thank you))?$/.test(part)
            || /\b(?:leave me alone|stop all (?:contact|communication|outreach))\b/.test(part)) broad = true;

        // Only associate named channels with the request itself. A separate
        // support issue ("my email is broken") must not narrow a general stop.
        function restrict(target: string) {
            // Keep lists together, but stop before a new instruction such as
            // "call tomorrow" or "email me instead".
            const names = target.split(/\b(?:i|my|please|can you|you can|feel free|and help)\b/)[0]
                .split(/,(?!\s*(?:(?:and|or)\s+)?(?:e-?mails?|e-?mailing|sms|texts?|texting|whats\s?app|calls?|calling|phone|phoning)\b)/)[0]
                .split(/(?:,|\band\b)\s*(?:call|phone|e-?mail|text|whats\s?app)\s+(?:me|us|today|tomorrow|instead|later)\b/)[0];
            if (/\ball (?:marketing |promotional )?(?:communications?|messages?|outreach|channels?|contact|lists?)\b/.test(names)) {
                broad = true;
                return;
            }
            const named = (Object.keys(channels) as OutreachChannel[]).filter(key => channels[key].test(names));
            if (!named.length) broad = true;
            for (const channel of named) stopped.add(channel);
        }
        for (const command of part.matchAll(stopVerb)) {
            const target = part.slice(command.index! + command[0].length).trim();
            if (/^(?:contact(?:ing)?|messag(?:e|es|ing)|reach(?:ing)? out|communication(?:s)?|outreach)\b/.test(target)) {
                if (/\b(?:via|by|on|through|over)\b/.test(target)) restrict(target);
                else broad = true;
            } else if (/^(?:e-?mail(?:s|ing)?|call(?:s|ing)?|text(?:s|ing)?|sms|whats\s?app(?:s|ing)?|phone|phoning)\b/.test(target)) {
                restrict(target);
            } else if (/send/.test(command[0]) && !declineQuote.test(part)) {
                review = true;
            }
        }
        if (/\b(?:remove|take) (?:my|this) e-?mail(?: address)? (?:off|from)\b/.test(part)) stopped.add("email");
        const number = /\b(?:remove|take|unsubscribe) (?:my|our|this) (?:(?:mobile|phone|cell) )?number (?:off|from)\b/.exec(part);
        if (number) restrict(part.slice(number.index + number[0].length));
        // Scope the opt-out to its object. Polite prefixes and first-person
        // subjects are boundaries for a later request, not the channel name.
        const removal = remove.exec(part);
        if (removal) restrict(part.slice(removal.index + removal[0].length));
    }
    return { channels: [...stopped], broad, quoteDeclined, review };
}

export function stopsOutreach(message: string): boolean {
    const decision = outreachDecision(message);
    return decision.broad || decision.review || decision.channels.length > 0;
}
