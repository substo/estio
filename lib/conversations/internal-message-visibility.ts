export const AI_PROPERTY_EVIDENCE_MESSAGE_SOURCE = "ai_property_evidence";

const INTERNAL_TIMELINE_MESSAGE_SOURCES = [
    AI_PROPERTY_EVIDENCE_MESSAGE_SOURCE,
] as const;

export function getInternalTimelineMessageSources(): string[] {
    return [...INTERNAL_TIMELINE_MESSAGE_SOURCES];
}

export function buildVisibleMessageSourceWhere() {
    return {
        OR: [
            { source: null },
            { source: { notIn: getInternalTimelineMessageSources() } },
        ],
    };
}

// A staff note or an undelivered message is not customer correspondence.
export function draftMessageWhere() {
    return {
        ...buildVisibleMessageSourceWhere(),
        direction: { in: ["inbound", "outbound"] },
        status: { notIn: ["failed", "draft", "undelivered", "scheduled", "queued", "pending", "sending", "error", "cancelled", "canceled"] },
        type: { notIn: ["NOTE", "TYPE_NOTE", "TYPE_ACTIVITY", "TYPE_CALL"] },
    };
}
