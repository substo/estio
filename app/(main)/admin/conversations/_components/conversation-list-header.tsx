import Link from "next/link";
import { useCallback, useRef, type ReactNode } from "react";
import { Conversation } from "@/lib/ghl/conversations";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronDown, RefreshCw, Settings, Archive, CheckSquare, CloudDownload, Inbox, Layers, Loader2, Megaphone, MessageSquare, MoreHorizontal, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { resolveConversationListWorkflowView } from "./conversation-list-header-state";

interface ConversationListHeaderProps {
    scope?: "my" | "location";
    canViewAllContacts?: boolean;
    canOpenSettings?: boolean;
    attention?: ReactNode;
    refreshChats?: () => void;
    conversations: Conversation[];
    selectedIds?: Set<string>;
    isSelectionMode: boolean;
    effectiveViewMode: 'chats' | 'deals';
    viewFilter: 'active' | 'archived' | 'trash' | 'tasks';
    searchQuery: string;
    isSearching: boolean;
    isSearchExpanded: boolean;
    setIsSearchExpanded: (expanded: boolean) => void;
    localQuery: string;
    setLocalQuery: (query: string) => void;
    commitSearch: (query: string) => void;
    clearSearch: () => void;
    isMenuOpen: boolean;
    setIsMenuOpen: (open: boolean) => void;
    onSelectAll?: (select: boolean, ids?: string[]) => void;
    onToggleSelectionMode?: (enabled: boolean) => void;
    onBind?: (ids: string[]) => void;
    onArchive?: (ids: string[]) => void;
    onUnarchive?: (ids: string[]) => void;
    onRestore?: (ids: string[]) => void;
    onDelete?: (ids: string[]) => void;
    onViewModeChange?: (mode: 'chats' | 'deals') => void;
    onViewFilterChange?: (filter: 'active' | 'archived' | 'trash' | 'tasks') => void;
    onEmptyTrash?: () => void;
    onNewConversationClick?: () => void;
    onSyncAllClick?: () => void;
    onCampaignsClick?: () => void;
    onSearchChange?: (q: string) => void;
}

export function ConversationListHeader({
    scope, canViewAllContacts, canOpenSettings, attention, refreshChats,
    conversations,
    selectedIds,
    isSelectionMode,
    effectiveViewMode,
    viewFilter,
    searchQuery,
    isSearching,
    isSearchExpanded,
    setIsSearchExpanded,
    localQuery,
    setLocalQuery,
    commitSearch,
    clearSearch,
    isMenuOpen,
    setIsMenuOpen,
    onSelectAll,
    onToggleSelectionMode,
    onBind,
    onArchive,
    onUnarchive,
    onRestore,
    onDelete,
    onViewModeChange,
    onViewFilterChange,
    onEmptyTrash,
    onNewConversationClick,
    onSyncAllClick,
    onCampaignsClick,
    onSearchChange,
}: ConversationListHeaderProps) {
    const searchInputRef = useRef<HTMLInputElement>(null);
    const restoreSearchFocusRef = useRef(false);
    const restoreSearchFocus = useCallback((button: HTMLButtonElement | null) => {
        if (button && restoreSearchFocusRef.current) {
            restoreSearchFocusRef.current = false;
            button.focus();
        }
    }, []);

    const closeSearch = () => {
        restoreSearchFocusRef.current = true;
        setIsSearchExpanded(false);
    };

    const visibleSelectedCount = conversations.filter((conversation) => selectedIds?.has(conversation.id)).length;
    const isAllSelected = conversations.length > 0 && visibleSelectedCount === conversations.length;
    const isPartiallySelected = visibleSelectedCount > 0 && visibleSelectedCount < conversations.length;
    const selectedIdsList = Array.from(selectedIds || []);
    const workflowView = resolveConversationListWorkflowView(effectiveViewMode, viewFilter);
    const showSearch = workflowView === 'chats' && onSearchChange !== undefined;
    const showChatMailboxControls = workflowView === 'chats' && onViewFilterChange;
    const showChatActions = workflowView === 'chats' && onToggleSelectionMode;
    const showActiveInboxActions = workflowView === 'chats' && viewFilter === 'active';
    const showActiveMenu = Boolean(refreshChats || onCampaignsClick || onSyncAllClick || conversations.length);

    if (isSelectionMode && workflowView === 'chats') {
        const visibleConversationIds = conversations.map((conversation) => conversation.id);
        const hasActiveSearch = !!searchQuery.trim();

        return (
            <div className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_50%,var(--form-surface))] p-2 min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                        <Checkbox
                            id="select-all"
                            aria-label="Select all visible conversations"
                            disabled={!onSelectAll || visibleConversationIds.length === 0}
                            checked={isAllSelected || (isPartiallySelected ? "indeterminate" : false)}
                            onCheckedChange={(checked) => onSelectAll?.(checked === true, visibleConversationIds)}
                        />
                        <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-form-accent">
                                {selectedIds?.size || 0} selected
                            </div>
                            {hasActiveSearch && (
                                <div className="truncate text-xs text-[color:color-mix(in_srgb,var(--form-accent)_70%,transparent)]">
                                    Showing {conversations.length} search result{conversations.length === 1 ? "" : "s"}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                        <div className="hidden sm:flex items-center gap-0">
                            {onBind && (
                                <TooltipProvider delayDuration={200}>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8 text-form-accent hover:text-form-accent hover:bg-form-soft"
                                                data-bind-deal-action="true"
                                                aria-label="Bind selected conversations to a deal"
                                                onClick={() => onBind(selectedIdsList)}
                                            >
                                                <Layers className="w-4 h-4" />
                                            </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Bind to New Deal</TooltipContent>
                                    </Tooltip>
                                </TooltipProvider>
                            )}

                            {onArchive && (
                                <TooltipProvider delayDuration={200}>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8 text-form-body hover:text-form-ink hover:bg-form-soft"
                                                aria-label="Archive selected conversations"
                                                onClick={() => onArchive(selectedIdsList)}
                                            >
                                                <Archive className="w-4 h-4" />
                                            </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Archive Selected</TooltipContent>
                                    </Tooltip>
                                </TooltipProvider>
                            )}

                            {viewFilter === 'archived' && onUnarchive && (
                                <TooltipProvider delayDuration={200}>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8 text-form-added-text hover:text-form-added-text hover:bg-form-added-bg"
                                                aria-label="Unarchive selected conversations"
                                                onClick={() => onUnarchive(selectedIdsList)}
                                            >
                                                <RotateCcw className="w-4 h-4" />
                                            </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Unarchive Selected</TooltipContent>
                                    </Tooltip>
                                </TooltipProvider>
                            )}

                            {viewFilter === 'trash' && onRestore && (
                                <TooltipProvider delayDuration={200}>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8 text-form-added-text hover:text-form-added-text hover:bg-form-added-bg"
                                                aria-label="Restore selected conversations"
                                                onClick={() => onRestore(selectedIdsList)}
                                            >
                                                <RotateCcw className="w-4 h-4" />
                                            </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Restore Selected</TooltipContent>
                                    </Tooltip>
                                </TooltipProvider>
                            )}

                            <TooltipProvider delayDuration={200}>
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-8 w-8 text-form-danger hover:text-form-danger hover:bg-form-removed-bg"
                                            aria-label={viewFilter === 'trash' ? "Delete selected conversations forever" : "Move selected conversations to trash"}
                                            onClick={() => onDelete?.(selectedIdsList)}
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Delete Selected</TooltipContent>
                                </Tooltip>
                            </TooltipProvider>
                        </div>

                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 sm:hidden" aria-label="More selected conversation actions">
                                    <MoreHorizontal className="w-4 h-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                                {onBind && (
                                    <DropdownMenuItem onClick={() => onBind(selectedIdsList)} className="gap-2">
                                        <Layers className="w-4 h-4" />
                                        Bind to Deal
                                    </DropdownMenuItem>
                                )}
                                {onArchive && (
                                    <DropdownMenuItem onClick={() => onArchive(selectedIdsList)} className="gap-2">
                                        <Archive className="w-4 h-4" />
                                        Archive Selected
                                    </DropdownMenuItem>
                                )}
                                {viewFilter === 'archived' && onUnarchive && (
                                    <DropdownMenuItem onClick={() => onUnarchive(selectedIdsList)} className="gap-2">
                                        <RotateCcw className="w-4 h-4" />
                                        Unarchive Selected
                                    </DropdownMenuItem>
                                )}
                                {viewFilter === 'trash' && onRestore && (
                                    <DropdownMenuItem onClick={() => onRestore(selectedIdsList)} className="gap-2">
                                        <RotateCcw className="w-4 h-4" />
                                        Restore Selected
                                    </DropdownMenuItem>
                                )}
                                <DropdownMenuItem onClick={() => onDelete?.(selectedIdsList)} className="gap-2 text-form-danger focus:text-form-danger">
                                    <Trash2 className="w-4 h-4" />
                                    Delete Selected
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>

                        <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => {
                            setIsSearchExpanded(Boolean(localQuery.trim()));
                            onToggleSelectionMode?.(false);
                        }}>
                            Cancel
                        </Button>
                    </div>
                </div>

                {showSearch && (
                    <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-2 flex items-center pointer-events-none">
                            {isSearching ? (
                                <Loader2 className="h-3 w-3 animate-spin text-form-accent" />
                            ) : (
                                <Search className="h-3 w-3 text-form-accent" />
                            )}
                        </div>
                        <input
                            type="text"
                            inputMode="search"
                            role="searchbox"
                            aria-label="Search contacts to add"
                            placeholder="Search contacts to add..."
                            className="block w-full pl-7 pr-8 py-1.5 text-base sm:text-xs border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] rounded-md leading-5 bg-form-surface text-form-ink placeholder-form-muted focus:outline-none focus:ring-1 focus:ring-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] focus:border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] transition-colors"
                            value={localQuery}
                            onChange={(e) => setLocalQuery(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.nativeEvent.isComposing) return;
                                if (e.key === 'Enter') {
                                    commitSearch(localQuery);
                                } else if (e.key === 'Escape') {
                                    clearSearch();
                                }
                            }}
                        />
                        <button
                            type="button"
                            className="absolute inset-y-0 right-0 pr-2 flex items-center text-form-muted hover:text-form-body"
                            onClick={() => {
                                if (localQuery || searchQuery) {
                                    clearSearch();
                                }
                            }}
                            aria-label="Clear contact search"
                        >
                            <X className="h-3 w-3" />
                        </button>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className="inbox-tools shrink-0 border-b border-form-line bg-form-surface px-2 py-1.5 min-w-0 flex flex-col gap-1">
            <TooltipProvider delayDuration={200}>
                <div className="flex min-w-0 items-center gap-1.5">
                    {canViewAllContacts ? (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <button type="button" className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-1 text-[13px] font-semibold text-form-ink hover:bg-form-soft focus-visible:outline-form-accent">
                                    {scope === "location" ? "All Contacts" : "My Contacts"}
                                    <ChevronDown className="size-3.5 text-form-muted" />
                                </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" aria-label="Contact scope">
                                {(["my", "location"] as const).map(value => (
                                    <DropdownMenuItem key={value} asChild>
                                        <Link href={`/admin/conversations?scope=${value}&mode=${workflowView}${viewFilter === "archived" || viewFilter === "trash" ? "&view=" + viewFilter : ""}`}
                                            aria-current={scope === value ? "page" : undefined} className="aria-[current=page]:font-semibold">
                                            {value === "my" ? "My Contacts" : "All Contacts"}
                                        </Link>
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    ) : <span className="shrink-0 px-1 text-[13px] font-semibold">My Contacts</span>}
                    {onViewModeChange && (
                    <Tabs
                        value={workflowView}
                        onValueChange={(value: string) => {
                            if (value === 'deals') {
                                onViewModeChange('deals');
                                return;
                            }

                            onViewModeChange('chats');
                            if (value === 'tasks') {
                                onViewFilterChange?.('tasks');
                                return;
                            }

                            if (viewFilter === 'tasks') {
                                onViewFilterChange?.('active');
                            }
                        }}
                        className="ml-auto min-w-0"
                    >
                        <TabsList className="grid h-9 grid-cols-3 gap-0.5 rounded-xl bg-form-soft p-0.5">
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <TabsTrigger value="chats" aria-label="Chats" className="h-8 min-w-0 gap-1 rounded-[10px] px-2 text-xs text-form-muted data-[state=active]:bg-form-surface data-[state=active]:text-form-ink">
                                        <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                                        <span className="inbox-tab-text">Chats</span>
                                    </TabsTrigger>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">Chats</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <TabsTrigger value="deals" aria-label="Deals" className="h-8 min-w-0 gap-1 rounded-[10px] px-2 text-xs text-form-muted data-[state=active]:bg-form-surface data-[state=active]:text-form-ink">
                                        <Layers className="h-3.5 w-3.5 shrink-0" />
                                        <span className="inbox-tab-text">Deals</span>
                                    </TabsTrigger>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">Deals</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <TabsTrigger value="tasks" aria-label="Tasks" className="h-8 min-w-0 gap-1 rounded-[10px] px-2 text-xs text-form-muted data-[state=active]:bg-form-surface data-[state=active]:text-form-ink">
                                        <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                                        <span className="inbox-tab-text">Tasks</span>
                                    </TabsTrigger>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">Tasks</TooltipContent>
                            </Tooltip>
                        </TabsList>
                    </Tabs>
                    )}
                    {canOpenSettings && <Link href="/settings/conversations?from=crm" aria-label="Conversation settings" title="Conversation settings"
                        className="grid size-9 shrink-0 place-items-center rounded-lg text-form-body hover:bg-form-soft focus-visible:outline-form-accent">
                        <Settings className="size-[17px]" aria-hidden />
                    </Link>}
                </div>

                {workflowView === 'chats' && <div className="flex min-w-0 items-center gap-1" role="group" aria-label="Inbox tools">
                    <div className="flex min-w-0 flex-1 items-center gap-0.5">
                        {showSearch && isSearchExpanded ? (
                            <div className="relative min-w-0 flex-1 animate-in fade-in duration-150">
                                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2">
                                    {isSearching ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin text-form-accent" />
                                    ) : (
                                        <Search className="h-3.5 w-3.5 text-form-muted" />
                                    )}
                                </div>
                                <input
                                    type="text"
                                    inputMode="search"
                                    role="searchbox"
                                    placeholder="Search contacts"
                                    autoFocus
                                    ref={searchInputRef}
                                    aria-label="Search contacts"
                                    className="block h-8 w-full rounded-md border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] bg-form-surface py-1 pl-7 pr-8 text-base leading-5 sm:text-xs text-form-ink placeholder-form-muted transition-colors focus:border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)]"
                                    value={localQuery}
                                    onChange={(event) => setLocalQuery(event.target.value)}
                                    onKeyDown={(event) => {
                                        if (event.nativeEvent.isComposing) return;
                                        if (event.key === 'Enter') {
                                            commitSearch(localQuery);
                                        } else if (event.key === 'Escape') {
                                            clearSearch();
                                            closeSearch();
                                        }
                                    }}
                                />
                                <button
                                    type="button"
                                    className="absolute inset-y-0 right-0 inline-flex w-8 items-center justify-center text-form-muted hover:text-form-body"
                                    onClick={() => {
                                        if (localQuery || searchQuery) {
                                            clearSearch();
                                            searchInputRef.current?.focus();
                                        } else {
                                            closeSearch();
                                        }
                                    }}
                                    aria-label={localQuery || searchQuery ? "Clear contact search" : "Close contact search"}
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            </div>
                        ) : showSearch ? (
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 shrink-0 p-0 text-form-body hover:text-form-ink"
                                        ref={restoreSearchFocus}
                                        onClick={() => setIsSearchExpanded(true)}
                                        aria-label="Search contacts"
                                    >
                                        <Search className="h-4 w-4" />
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">Search Contacts</TooltipContent>
                            </Tooltip>
                        ) : null}

                        {showChatMailboxControls && (
                            <div className="flex min-w-0 items-center">
                                <DropdownMenu open={isMenuOpen} onOpenChange={setIsMenuOpen}>
                                    <DropdownMenuTrigger asChild>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className={isSearchExpanded
                                                ? "h-8 w-8 shrink-0 justify-center p-0 text-form-body"
                                                : "h-9 shrink-0 gap-1 px-1.5 text-xs font-medium text-form-body"
                                            }
                                            aria-label={`${viewFilter === 'active' ? 'Inbox' : viewFilter === 'archived' ? 'Archived' : 'Trash'} mailbox`}
                                        >
                                            {viewFilter === 'active' && <Inbox className="h-4 w-4 shrink-0" />}
                                            {viewFilter === 'archived' && <Archive className="h-4 w-4 shrink-0" />}
                                            {viewFilter === 'trash' && <Trash2 className="h-4 w-4 shrink-0" />}
                                            <span className={isSearchExpanded ? "sr-only" : "inbox-mailbox-label"}>
                                                {viewFilter === 'active' && 'Inbox'}
                                                {viewFilter === 'archived' && 'Archived'}
                                                {viewFilter === 'trash' && 'Trash'}
                                            </span>
                                            {!isSearchExpanded && <ChevronDown className="inbox-mailbox-label size-3.5 text-form-muted" />}
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                        align="start"
                                        className="w-32"
                                    >
                                        <DropdownMenuItem onClick={() => { onViewFilterChange('active'); setIsMenuOpen(false); }} className="gap-2">
                                            <Inbox className="w-4 h-4" /> Inbox
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => { onViewFilterChange('archived'); setIsMenuOpen(false); }} className="gap-2">
                                            <Archive className="w-4 h-4" /> Archived
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => { onViewFilterChange('trash'); setIsMenuOpen(false); }} className="gap-2 text-form-danger focus:text-form-danger">
                                            <Trash2 className="w-4 h-4" /> Trash
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                        )}
                        {!isSearchExpanded && attention}
                    </div>

                    {showChatActions && !isSearchExpanded && (
                        <div className="flex items-center gap-1 shrink-0">
                            {viewFilter === 'trash' && onEmptyTrash && conversations.length > 0 && (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-8 text-xs text-form-danger shrink-0 border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] hover:bg-form-removed-bg"
                                            onClick={onEmptyTrash}
                                        >
                                            Empty Trash
                                        </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="bottom">Permanently delete all items in trash</TooltipContent>
                                </Tooltip>
                            )}

                            {showActiveInboxActions && (
                                <>
                                    {onNewConversationClick ? (
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <Button
                                                    variant="default"
                                                    size="icon"
                                                    className="h-8 w-8 shrink-0 rounded-full"
                                                    aria-label="New conversation"
                                                    onClick={onNewConversationClick}
                                                >
                                                    <Plus className="w-4 h-4" />
                                                </Button>
                                            </TooltipTrigger>
                                            <TooltipContent side="bottom">New Conversation</TooltipContent>
                                        </Tooltip>
                                    ) : null}

                                    {showActiveMenu && (
                                        <DropdownMenu>
                                            <DropdownMenuTrigger asChild>
                                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Conversation actions">
                                                    <MoreHorizontal className="w-4 h-4" />
                                                </Button>
                                            </DropdownMenuTrigger>
                                            <DropdownMenuContent align="end" className="w-44">
                                                {refreshChats && <DropdownMenuItem onClick={refreshChats} className="gap-2">
                                                    <RefreshCw className="size-4" /> Refresh chats
                                                </DropdownMenuItem>}
                                                {onCampaignsClick ? <DropdownMenuItem onClick={onCampaignsClick} className="gap-2">
                                                    <Megaphone className="w-4 h-4" />
                                                    Campaigns
                                                </DropdownMenuItem> : null}
                                                {onSyncAllClick ? <DropdownMenuItem onClick={onSyncAllClick} className="gap-2">
                                                    <CloudDownload className="w-4 h-4" />
                                                    Sync WhatsApp
                                                </DropdownMenuItem> : null}
                                                {onBind && conversations.length > 0 && (
                                                    <DropdownMenuItem onClick={() => onToggleSelectionMode(true)} className="gap-2">
                                                        <Layers className="w-4 h-4" />
                                                        Bind to Deal
                                                    </DropdownMenuItem>
                                                )}
                                                <DropdownMenuItem disabled={conversations.length === 0} onClick={() => onToggleSelectionMode(true)} className="gap-2">
                                                    <CheckSquare className="w-4 h-4" />
                                                    Select
                                                </DropdownMenuItem>
                                            </DropdownMenuContent>
                                        </DropdownMenu>
                                    )}

                                </>
                            )}

                            {!showActiveInboxActions && (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-8 w-8"
                                            data-selection-mode-toggle="true"
                                            aria-label="Select conversations"
                                            disabled={conversations.length === 0}
                                            onClick={() => onToggleSelectionMode(true)}
                                        >
                                            <CheckSquare className="w-3.5 h-3.5" />
                                        </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="bottom">Select / Delete</TooltipContent>
                                </Tooltip>
                            )}
                        </div>
                    )}
                </div>}
            </TooltipProvider>

        </div>
    );
}
