import { useCallback, useEffect, useRef, useState } from "react";
import { getAgentExecutionDetail, getAgentExecutionHistoryPage, getContactInsightsAction, getTraceTreeAction } from "../actions";

interface UseCoordinatorTraceModalOptions {
    conversationId?: string | null;
    contactId?: string | null;
    prefetchHistory: boolean;
    includeTraceTree: boolean;
}

export function useCoordinatorTraceModal({
    conversationId,
    contactId,
    prefetchHistory,
    includeTraceTree,
}: UseCoordinatorTraceModalOptions) {
    const [rawTrace, setRawTrace] = useState<any>(null);
    const [traceTree, setTraceTree] = useState<any>(null);
    const [insights, setInsights] = useState<any[]>([]);
    const [traceModalOpen, setTraceModalOpen] = useState(false);
    const [executionHistory, setExecutionHistory] = useState<any[]>([]);
    const [historyCursor, setHistoryCursor] = useState<string | null>(null);
    const [hasMoreHistory, setHasMoreHistory] = useState(false);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
    const [loadingTraceDetails, setLoadingTraceDetails] = useState(false);
    const [traceDetailsLoaded, setTraceDetailsLoaded] = useState(false);
    const detailRequestSeqRef = useRef(0);
    const rawTraceRef = useRef<any>(null);
    const historyLoadedRef = useRef(false);
    const historyLoadingRef = useRef(false);
    const historyRequestSeqRef = useRef(0);

    useEffect(() => {
        rawTraceRef.current = rawTrace;
    }, [rawTrace]);

    const handleSelectTrace = useCallback((trace: any) => {
        detailRequestSeqRef.current += 1;
        rawTraceRef.current = trace;
        setRawTrace(trace);
        setTraceDetailsLoaded(false);
        setTraceTree(null);
        setInsights([]);
        setLoadingTraceDetails(false);
    }, []);

    const loadTraceDetails = useCallback(async () => {
        const selectedTrace = rawTraceRef.current;
        if (!conversationId || !selectedTrace?.id || loadingTraceDetails) return;

        const requestSeq = ++detailRequestSeqRef.current;
        setLoadingTraceDetails(true);
        try {
            const [detail, tree, recentInsights] = await Promise.all([
                getAgentExecutionDetail(conversationId, selectedTrace.id),
                includeTraceTree && selectedTrace.traceId ? getTraceTreeAction(selectedTrace.traceId) : Promise.resolve(null),
                contactId ? getContactInsightsAction(contactId) : Promise.resolve([]),
            ]);

            if (detailRequestSeqRef.current !== requestSeq || rawTraceRef.current?.id !== selectedTrace.id) return;
            if (detail) setRawTrace(detail);
            setTraceTree(tree);
            setInsights(recentInsights);
            setTraceDetailsLoaded(Boolean(detail || tree || recentInsights.length));
        } catch (e) {
            console.error("Failed to load trace details", e);
        } finally {
            if (detailRequestSeqRef.current === requestSeq) setLoadingTraceDetails(false);
        }
    }, [contactId, conversationId, includeTraceTree, loadingTraceDetails]);

    const refreshExecutionHistory = useCallback((autoSelectLatest = false, options?: { silent?: boolean }) => {
        if (!conversationId || historyLoadingRef.current) return;

        const requestSeq = historyRequestSeqRef.current + 1;
        historyRequestSeqRef.current = requestSeq;
        historyLoadingRef.current = true;
        if (!options?.silent) setLoadingHistory(true);
        getAgentExecutionHistoryPage(conversationId, { limit: 10 }).then(page => {
            if (historyRequestSeqRef.current !== requestSeq) return;
            setExecutionHistory(page.items);
            setHistoryCursor(page.nextCursor);
            setHasMoreHistory(page.hasMore);
            historyLoadedRef.current = true;
            if (autoSelectLatest && !rawTraceRef.current && page.items.length > 0) {
                void handleSelectTrace(page.items[0]);
            }
            setLoadingHistory(false);
        }).catch((e) => {
            if (historyRequestSeqRef.current !== requestSeq) return;
            console.error("Failed to load trace history", e);
            setLoadingHistory(false);
        }).finally(() => {
            if (historyRequestSeqRef.current === requestSeq) {
                historyLoadingRef.current = false;
            }
        });
    }, [conversationId, handleSelectTrace]);

    const loadMoreExecutionHistory = useCallback(async () => {
        if (!conversationId || !historyCursor || loadingMoreHistory) return;

        const requestSeq = historyRequestSeqRef.current;
        setLoadingMoreHistory(true);
        try {
            const page = await getAgentExecutionHistoryPage(conversationId, { cursor: historyCursor, limit: 10 });
            if (historyRequestSeqRef.current !== requestSeq) return;
            setExecutionHistory((current) => [...current, ...page.items]);
            setHistoryCursor(page.nextCursor);
            setHasMoreHistory(page.hasMore);
        } catch (e) {
            console.error("Failed to load more trace history", e);
        } finally {
            if (historyRequestSeqRef.current === requestSeq) setLoadingMoreHistory(false);
        }
    }, [conversationId, historyCursor, loadingMoreHistory]);

    useEffect(() => {
        historyLoadedRef.current = false;
        historyLoadingRef.current = false;
        historyRequestSeqRef.current += 1;
        setExecutionHistory([]);
        setHistoryCursor(null);
        setHasMoreHistory(false);
        setLoadingHistory(false);
        setLoadingMoreHistory(false);
        handleSelectTrace(null);

        const prefetchTimer = prefetchHistory && conversationId
            ? window.setTimeout(() => refreshExecutionHistory(true, { silent: true }), 150)
            : null;

        return () => {
            historyRequestSeqRef.current += 1;
            detailRequestSeqRef.current += 1;
            if (prefetchTimer !== null) window.clearTimeout(prefetchTimer);
        };
    }, [contactId, conversationId, handleSelectTrace, includeTraceTree, prefetchHistory, refreshExecutionHistory]);

    useEffect(() => {
        if (traceModalOpen && !historyLoadedRef.current) {
            refreshExecutionHistory(true);
        }
    }, [contactId, traceModalOpen, includeTraceTree, prefetchHistory, refreshExecutionHistory]);

    return {
        rawTrace,
        setRawTrace,
        traceTree,
        setTraceTree,
        insights,
        traceModalOpen,
        setTraceModalOpen,
        executionHistory,
        hasMoreHistory,
        loadingHistory,
        loadingMoreHistory,
        loadingTraceDetails,
        traceDetailsLoaded,
        handleSelectTrace,
        loadTraceDetails,
        loadMoreExecutionHistory,
        refreshExecutionHistory,
    };
}
