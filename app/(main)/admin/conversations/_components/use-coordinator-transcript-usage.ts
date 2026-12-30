import { useEffect, useState } from "react";
import { getConversationTranscriptUsage } from "../actions";

const EMPTY_TRANSCRIPT_USAGE = {
    totalTokens: 0,
    totalCost: 0,
    transcriptCount: 0,
    extractionCount: 0,
};

export function useCoordinatorTranscriptUsage(conversationId?: string | null) {
    const [usage, setUsage] = useState<{
        conversationId: string;
        value: typeof EMPTY_TRANSCRIPT_USAGE;
    } | null>(null);

    useEffect(() => {
        if (!conversationId) return;

        let cancelled = false;
        const fetchTimer = setTimeout(() => {
            if (cancelled) return;
            getConversationTranscriptUsage(conversationId)
                .then((res) => {
                    if (!cancelled) setUsage({ conversationId, value: res });
                })
                .catch(() => { });
        }, 150);

        return () => {
            cancelled = true;
            clearTimeout(fetchTimer);
        };
    }, [conversationId]);

    return usage && usage.conversationId === conversationId ? usage.value : EMPTY_TRANSCRIPT_USAGE;
}
