// Staff must recheck the current request. A persisted suggestion or trace cannot
// establish calendar availability, even if its original check was successful.
export const STAFF_REPLY = "I’ll check with the agent about availability and property access before confirming a time.";

type SavedReview = {
    source?: string | null;
    skillName?: string | null;
    taskTitle?: string | null;
    selectedSkillId?: string | null;
    intent?: string | null;
    metadata?: unknown;
    toolCalls?: unknown;
    body?: string | null;
    draftReply?: string | null;
    calendarReviewOnly?: boolean;
};

export function isSavedCalendarReview(row: SavedReview) {
    const metadata = row.metadata as Record<string, unknown> | null;
    const labels = [row.skillName, row.taskTitle, row.source, row.selectedSkillId, row.intent,
        metadata?.skillId, metadata?.skillUsed, metadata?.intent];
    const draft = row.body || row.draftReply || "";
    if (row.calendarReviewOnly || metadata?.calendarReviewOnly === true ||
        labels.some(label => typeof label === "string" &&
            /viewing_management|coordinating-viewings|SCHEDULE_VIEWING|AVAILABILITY_QUESTION/i.test(label))) return true;
    if (row.toolCalls && /"(?:check_availability|propose_slots|create_viewing|confirm_viewing|freeSlots|busySlots)"/.test(
        typeof row.toolCalls === "string" ? row.toolCalls : JSON.stringify(row.toolCalls))) return true;
    // Old lead-intake suggestions did not copy the executed tool names into metadata.
    return draft === STAFF_REPLY || (metadata?.calendarReviewOnly !== false &&
        labels.some(label => typeof label === "string" && /lead_intake_booking|lead-intake-and-booking/i.test(label)));
}

export function savedDraft(row: SavedReview, body: string) {
    return isSavedCalendarReview({ ...row, body }) ? STAFF_REPLY : body;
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
export function requestedViewingTime(text: string): { day: "today" | "tomorrow" | number; hour24: number; minute: number } | null {
    const days = text.toLowerCase().match(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g);
    const times = text.match(/\b\d{1,2}(?::\d{2}\s*(?:am|pm)?|\s*(?:am|pm))\b/gi);
    if (days?.length !== 1 || times?.length !== 1 ||
        /\b(next|last|instead of|utc|gmt|bst|eet|cet|pst|est|\d{4})\b|\d[/-]\d/i.test(text)) return null;
    const clock = extractProposedClockTime(times[0]);
    const day = days[0];
    if (!clock) return null;
    return { day: day === "today" || day === "tomorrow" ? day : WEEKDAY_TO_INDEX[day], ...clock };
}
