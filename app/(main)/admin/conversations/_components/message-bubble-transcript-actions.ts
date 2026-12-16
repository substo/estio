export type TranscriptStatus = "pending" | "processing" | "completed" | "failed" | string | null | undefined;

export type TranscriptActionLabelInput = {
    activeAttachmentId?: string | null;
    attachmentId?: string;
    mode?: "start" | "regenerate" | "retry";
    status?: TranscriptStatus;
};

export type ExtractionActionLabelInput = {
    activeAttachmentId?: string | null;
    attachmentId?: string;
    hasExtraction?: boolean;
    retry?: boolean;
};

export type ExtractionSummary = {
    prospects: string;
    requirements: string;
    budget: string;
    locations: string;
    objections: string;
    nextActions: string;
};

export type AudioAttachmentDisplayInput = {
    fileName?: string | null;
    mimeType?: string | null;
};

export function isPendingStatus(status: TranscriptStatus): boolean {
    return status === "pending" || status === "processing";
}

export function getTranscriptStatusTone(status: TranscriptStatus, isOutboundBubble: boolean): string | false {
    if (status === "completed") {
        return isOutboundBubble ? "bg-[color:color-mix(in_srgb,var(--form-added)_25%,var(--form-surface))] text-form-added-text" : "bg-form-added-bg text-form-added-text";
    }
    if (status === "failed") {
        return isOutboundBubble ? "bg-[color:color-mix(in_srgb,var(--form-danger)_25%,var(--form-surface))] text-form-danger" : "bg-form-removed-bg text-form-danger";
    }
    if (isPendingStatus(status)) {
        return isOutboundBubble ? "bg-[color:color-mix(in_srgb,var(--form-notice)_25%,var(--form-surface))] text-form-notice" : "bg-form-notice-bg text-form-notice";
    }
    return false;
}

export function getExtractionStatusTone(status: TranscriptStatus, isOutboundBubble: boolean): string | false {
    return getTranscriptStatusTone(status, isOutboundBubble);
}

export function getTranscriptPreviewText(text: string | null | undefined, expanded: boolean, maxLength = 280): string {
    const value = String(text || "");
    if (expanded || value.length <= maxLength) return value;
    return `${value.slice(0, maxLength)}...`;
}

export function shouldShowTranscriptToggle(text: string | null | undefined, maxLength = 280): boolean {
    return String(text || "").length > maxLength;
}

export function getTranscriptActionLabel({
    activeAttachmentId,
    attachmentId,
    mode,
    status,
}: TranscriptActionLabelInput): string {
    const resolvedMode = mode || (status === "failed" ? "retry" : "regenerate");
    const isActive = !!attachmentId && activeAttachmentId === attachmentId;

    if (resolvedMode === "start") return isActive ? "Starting..." : "Transcribe now";
    if (resolvedMode === "retry") return isActive ? "Retrying..." : "Retry transcript";
    return isActive ? "Regenerating..." : "Regenerate transcript";
}

export function getAudioAttachmentTitle(index: number): string {
    return index === 0 ? "Voice message" : `Voice message ${index + 1}`;
}

export function getAudioAttachmentDescription(attachment: AudioAttachmentDisplayInput): string {
    const fileName = String(attachment.fileName || "").trim();
    const lowerFileName = fileName.toLowerCase();
    const hasHumanFileName = !!fileName
        && !lowerFileName.endsWith(".bin")
        && !lowerFileName.startsWith("false_")
        && !lowerFileName.startsWith("true_");

    if (hasHumanFileName) return fileName;

    const mimeType = String(attachment.mimeType || "").split(";")[0].trim().toLowerCase();
    if (mimeType) return mimeType.replace(/^audio\//, "").toUpperCase();

    return "WhatsApp voice note";
}

export function getTranscriptStatusLabel(status: TranscriptStatus): string {
    if (status === "completed") return "Transcribed";
    if (status === "failed") return "Transcription failed";
    if (isPendingStatus(status)) return "Transcribing";
    return "Transcript status unknown";
}

export function getExtractionActionLabel({
    activeAttachmentId,
    attachmentId,
    hasExtraction = false,
    retry = false,
}: ExtractionActionLabelInput): string {
    const isActive = !!attachmentId && activeAttachmentId === attachmentId;

    if (retry) return isActive ? "Retrying..." : "Retry extraction";
    if (isActive) return hasExtraction ? "Regenerating notes..." : "Extracting...";
    return hasExtraction ? "Regenerate notes" : "Extract viewing notes";
}

export function formatExtractionList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value
        .map((item) => String(item || "").trim())
        .filter((item) => !!item);
}

export function formatExtractionSummary(payload: unknown): ExtractionSummary {
    const value = (payload || {}) as {
        prospects?: unknown;
        requirements?: unknown;
        budget?: unknown;
        locations?: unknown;
        objections?: unknown;
        nextActions?: unknown;
    };

    return {
        prospects: formatExtractionList(value.prospects).join("; ") || "None",
        requirements: formatExtractionList(value.requirements).join("; ") || "None",
        budget: String(value.budget || "").trim() || "Not specified",
        locations: formatExtractionList(value.locations).join("; ") || "None",
        objections: formatExtractionList(value.objections).join("; ") || "None",
        nextActions: formatExtractionList(value.nextActions).join("; ") || "None",
    };
}
