import { useConversationAttention, type AttentionScope } from "./conversation-list-attention";
import { useCrmRealm } from "../../_components/crm-realm";
import { Conversation } from "@/lib/ghl/conversations";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { Layers, Loader2, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WhatsAppStatus } from './whatsapp-status';
import { GlobalTaskList } from './global-task-list';
import { useConversationListControls } from './use-conversation-list-controls';
import { resolveConversationListWorkflowView } from './conversation-list-header-state';
import { ConversationListHeader } from './conversation-list-header';
import { ConversationListItem } from './conversation-list-item';

interface ConversationListProps extends AttentionScope {
    canViewAllContacts?: boolean;
    canOpenSettings?: boolean;
    conversations: Conversation[];
    selectedId: string | null;
    onSelect: (id: string) => void;
    onSelectAttention?: (conversation: Conversation) => void;
    onHoverConversation?: (id: string) => void;
    onOpenPropertyCampaign?: (campaignId: string, candidateId: string) => void;
    hasMore?: boolean;
    isLoadingMore?: boolean;
    onLoadMore?: () => void;
    // Selection Mode Props
    isSelectionMode?: boolean;
    onToggleSelectionMode?: (enabled: boolean) => void;
    selectedIds?: Set<string>;
    onToggleSelect?: (id: string, checked: boolean) => void;
    onSelectAll?: (select: boolean, ids?: string[]) => void;
    onDelete?: (ids: string[]) => void;

    // Deals Mode Props
    viewMode?: 'chats' | 'deals';
    onViewModeChange?: (mode: 'chats' | 'deals') => void;
    // View Filter Props
    viewFilter?: 'active' | 'archived' | 'trash' | 'tasks';
    onViewFilterChange?: (filter: 'active' | 'archived' | 'trash' | 'tasks') => void;
    deals?: any[];
    onSelectDeal?: (id: string) => void;
    onHoverDeal?: (id: string) => void;
    onImportClick?: () => void;
    onBind?: (ids: string[]) => void;
    onArchive?: (ids: string[]) => void;
    onUnarchive?: (ids: string[]) => void;
    onNewConversationClick?: () => void;
    onSyncAllClick?: () => void;
    onCampaignsClick?: () => void;
    onRestore?: (ids: string[]) => void;
    onEmptyTrash?: () => void;
    selectedTaskId?: string | null;
    onSelectTask?: (taskId: string | null, conversationId?: string | null) => void;
    searchQuery?: string;
    onSearchChange?: (q: string) => void;
    isSearching?: boolean;
    disablePreviewCard?: boolean;
}

export function ConversationList({
    conversations: allConversations,
    locationId, accountId, scope, canViewAllContacts, canOpenSettings,
    selectedId,
    onSelect, onSelectAttention,
    onHoverConversation,
    onOpenPropertyCampaign,
    hasMore: more = false,
    isLoadingMore: loading = false,
    onLoadMore: loadMore,
    isSelectionMode = false,
    onToggleSelectionMode,
    selectedIds,
    onToggleSelect,
    onSelectAll,
    onDelete,
    viewMode,
    onViewModeChange,
    viewFilter = 'active',
    onViewFilterChange,
    deals,
    onSelectDeal,
    onHoverDeal,
    onBind,
    onArchive,
    onUnarchive,
    onRestore,
    onEmptyTrash,
    onNewConversationClick,
    onSyncAllClick,
    onCampaignsClick,
    selectedTaskId = null,
    onSelectTask,
    searchQuery = "",
    onSearchChange,
    isSearching = false,
    disablePreviewCard = false
}: ConversationListProps) {
    const isEstio = useCrmRealm() === "estio";
    const effectiveViewMode = viewMode || 'chats';
    const workflowView = resolveConversationListWorkflowView(effectiveViewMode, viewFilter);
    const status = isEstio ? <WhatsAppStatus /> : null;
    const hasSearch = Boolean(searchQuery.trim());
    const attention = useConversationAttention(
        { locationId, accountId, scope },
        workflowView === "chats" && viewFilter === "active" && !hasSearch && !!locationId && !!accountId && !!scope,
        isSelectionMode,
    );
    const conversations = attention.active ? attention.rows.map(row => row.conversation) : allConversations;
    const hasMore = attention.active ? attention.hasMore : more;
    const isLoadingMore = attention.active ? attention.busy : loading;
    const onLoadMore = attention.active ? attention.loadMore : loadMore;
    const showPagination = !hasSearch && (hasMore || isLoadingMore);
    const {
        isMenuOpen,
        setIsMenuOpen,
        isSearchExpanded,
        setIsSearchExpanded,
        localQuery,
        setLocalQuery,
        commitSearch,
        clearSearch,
        listScrollRef,
        loadMoreSentinelRef,
    } = useConversationListControls({
        conversations,
        searchQuery,
        onSearchChange,
        workflowView,
        hasMore,
        isLoadingMore,
        onLoadMore: attention.active ? undefined : onLoadMore,
    });

    const header = (
        <ConversationListHeader
            scope={scope}
            canViewAllContacts={canViewAllContacts}
            canOpenSettings={canOpenSettings}
            attention={attention.control}
            refreshChats={attention.active ? attention.retry : undefined}
            conversations={conversations}
            selectedIds={selectedIds}
            isSelectionMode={isSelectionMode}
            effectiveViewMode={effectiveViewMode}
            viewFilter={viewFilter}
            searchQuery={searchQuery}
            isSearching={isSearching}
            isSearchExpanded={isSearchExpanded}
            setIsSearchExpanded={setIsSearchExpanded}
            localQuery={localQuery}
            setLocalQuery={setLocalQuery}
            commitSearch={commitSearch}
            clearSearch={clearSearch}
            isMenuOpen={isMenuOpen}
            setIsMenuOpen={setIsMenuOpen}
            onSelectAll={onSelectAll}
            onToggleSelectionMode={onToggleSelectionMode}
            onBind={onBind}
            onArchive={onArchive}
            onUnarchive={onUnarchive}
            onRestore={onRestore}
            onDelete={onDelete}
            onViewModeChange={onViewModeChange}
            onViewFilterChange={onViewFilterChange}
            onEmptyTrash={onEmptyTrash}
            onNewConversationClick={onNewConversationClick}
            onSyncAllClick={isEstio ? onSyncAllClick : undefined}
            onCampaignsClick={isEstio ? onCampaignsClick : undefined}
            onSearchChange={onSearchChange}
        />
    );

    if (workflowView === 'deals') {
        // RENDER DEALS LIST
        return (
            <div className="h-full min-h-0 flex flex-col border-r min-w-0 w-full max-w-full overflow-x-hidden">

                {/* Unified Header */}
                {header}


                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden sm:pr-1 [scrollbar-gutter:stable] min-w-0">
                    {!deals?.length && (
                        <div className="grid gap-1 p-6 text-center">
                            <p className="fm-h3">No deals yet</p>
                            {onBind && <p className="fm-meta">Select conversations in Chats to link them to a deal.</p>}
                        </div>
                    )}
                    {deals?.map(d => (
                        <button
                            type="button"
                            key={d.id}
                            data-deal-id={d.id}
                            className={cn(
                                "block w-full border-b bg-form-soft p-2 text-left transition-colors hover:bg-form-soft focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-form-accent",
                                selectedId === d.id ? "bg-form-soft border-l-4 border-l-form-accent" : "border-l-4 border-l-transparent"
                            )}
                            aria-pressed={selectedId === d.id}
                            onClick={() => onSelectDeal?.(d.id)}
                            onMouseEnter={() => onHoverDeal?.(d.id)}
                        >
                            <div className="flex justify-between items-start">
                                <h4 className="font-semibold text-sm truncate text-form-accent">{d.title}</h4>
                                <span className={`text-xs px-1.5 py-0.5 rounded-full ${d.stage === 'ACTIVE' ? 'bg-form-added-bg text-form-added-text' : 'bg-form-soft text-form-body'}`}>
                                    {d.stage}
                                </span>
                            </div>
                            <div className="flex items-center text-xs text-form-muted mt-1">
                                <Layers className="w-3 h-3 mr-1 opacity-50" />
                                <span>{d.conversationIds?.length || 0} participants</span>
                                <span className="mx-1">•</span>
                                <span>{formatDistanceToNow(new Date(d.lastActivityAt || d.updatedAt), { addSuffix: true })}</span>
                            </div>
                        </button>
                    ))}
                </div>
                {status}
            </div>
        );
    }



    if (workflowView === 'tasks') {
        return (
            <div className="h-full min-h-0 flex flex-col border-r min-w-0 w-full max-w-full overflow-x-hidden">
                {header}
                <GlobalTaskList
                    scope={scope}
                    selectedConversationId={selectedId}
                    onSelectConversation={onSelect}
                    selectedTaskId={selectedTaskId}
                    onSelectTask={onSelectTask}
                />
                {status}
            </div>
        );
    }

    return (
        <div className="h-full min-h-0 flex flex-col border-r min-w-0 w-full max-w-full overflow-x-hidden">

            {/* Unified Header with Mode Toggle + Action Buttons */}
            {header}

            {attention.active && !showPagination && !conversations.length && (
                <div className="grid gap-1 p-6 text-center" role="status">
                    {attention.failed ? <>
                        <p className="fm-h3">Could not load chats</p>
                        <Button variant="ghost" onClick={attention.retry}>Try again</Button>
                    </> : <>
                        <p className="fm-h3">No chats in this view</p>
                        <p className="fm-meta">{attention.empty}</p>
                    </>}
                </div>
            )}
            {!attention.active && conversations.length === 0 && !showPagination && (
                <div className="flex flex-col items-center gap-1 px-5 py-9 text-center motion-safe:animate-in motion-safe:fade-in" role="status">
                    <div className="mb-2 grid size-12 place-items-center rounded-2xl bg-form-soft text-form-muted">
                        <MessagesSquare className="size-6" strokeWidth={1.6} aria-hidden />
                    </div>
                    <p className="text-sm font-semibold text-form-ink">{isSearching ? "Searching contacts…" : hasSearch ? "No matching conversations" : viewFilter === 'archived' ? "No archived conversations" : viewFilter === 'trash' ? "Trash is empty" : "No conversations yet"}</p>
                    {!isSearching && <p className="fm-meta">{hasSearch ? "Try a different name, phone number or word." : viewFilter === 'archived' ? "Archived conversations appear here." : viewFilter === 'trash' ? "Deleted conversations wait here before they are removed." : onNewConversationClick ? "Choose a contact to start a chat." : "New messages appear here when a contact writes to you."}</p>}
                    {!hasSearch && !isSearching && viewFilter === "active" && onNewConversationClick &&
                        <Button variant="outline" size="sm" className="mt-3" onClick={onNewConversationClick}>Start a chat</Button>}
                </div>
            )}

            <div
                ref={listScrollRef}
                role="listbox"
                aria-label="Conversations"
                aria-busy={isLoadingMore || isSearching}
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden sm:pr-1 [scrollbar-gutter:stable] min-w-0"
            >
                {conversations.map((c, index) => {
                    const isChecked = selectedIds?.has(c.id) || false;

                    return (
                        <div key={c.id}>
                            <ConversationListItem
                                conversation={c}
                                attentionReason={attention.active
                                    ? (attention.rows[index].waitingReminder ? "Last sent" : attention.reason) + " " + formatDistanceToNow(attention.rows[index].reasonAt, { addSuffix: true })
                                    : undefined}
                                selectedId={selectedId}
                                isSelectionMode={isSelectionMode}
                                isChecked={isChecked}
                                disablePreviewCard={disablePreviewCard}
                                onSelect={attention.active && onSelectAttention ? () => onSelectAttention(c) : onSelect}
                                onToggleSelect={onToggleSelect}
                                onHoverConversation={onHoverConversation}
                                onOpenPropertyCampaign={isEstio ? onOpenPropertyCampaign : undefined}
                            />
                        </div>
                    );
                })}

                {showPagination && (
                    <div className="px-3 py-3 border-t bg-form-surface">
                        <div ref={loadMoreSentinelRef} className="h-1 w-full" aria-hidden="true" />
                        <div className="mt-2 flex items-center justify-center">
                            {isLoadingMore ? (
                                <div role="status" aria-live="polite" className="inline-flex items-center gap-2 text-xs text-form-muted">
                                    <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                                    Loading more conversations...
                                </div>
                            ) : hasMore ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 text-xs text-form-body"
                                    onClick={() => onLoadMore?.()}
                                >
                                    Load more
                                </Button>
                            ) : null}
                        </div>
                    </div>
                )}
            </div>
            {status}
        </div>
    );
}
