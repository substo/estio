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
