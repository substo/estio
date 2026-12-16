'use client';

import { useCallback, useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { MessageCirclePlus, Loader2, Phone, Users, Search, CheckCircle2, MessageCircle, ArrowRight, Circle, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { Clipboard, BadgeAlert, Sparkles, AlertTriangle } from 'lucide-react';
import { AiModelSelect } from '@/components/ai/ai-model-select';
import {
    buildPasteLeadProgressSteps,
    type PasteLeadImportStatus,
} from '@/lib/conversations/paste-lead-status';
import {
    buildGoogleRowOutcomeLabel,
    canStartGoogleContactConversation,
    getGoogleContactDisabledReason,
    type NewConversationCreatedResult,
} from './new-conversation-dialog-helpers';
import { useNewConversationPhone } from './use-new-conversation-phone';
import { useNewConversationWhatsAppPicker } from './use-new-conversation-whatsapp-picker';
import { useNewConversationGoogle } from './use-new-conversation-google';
import { useNewConversationPasteLead } from './use-new-conversation-paste-lead';

interface NewConversationDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onConversationCreated?: (conversationId: string, result?: NewConversationCreatedResult) => void;
    locationId?: string; // Needed for Google Import
}

function PasteLeadProgressList({ statuses }: { statuses: PasteLeadImportStatus[] }) {
    const steps = buildPasteLeadProgressSteps(statuses);
    const traceId = [...statuses].reverse().find((status) => status.pasteLeadTraceId)?.pasteLeadTraceId;

    return (
        <div className="rounded-md border bg-form-soft p-2.5 space-y-1.5">
            {traceId && (
                <div className="truncate border-b border-form-line pb-1.5 text-[11px] font-mono text-form-muted">
                    Trace {traceId}
                </div>
            )}
            {steps.map((step) => {
                const Icon = step.state === "completed"
                    ? CheckCircle2
                    : step.state === "failed"
                        ? XCircle
                        : step.state === "running"
                            ? Loader2
                            : Circle;
                return (
                    <div key={step.key} className="flex items-start gap-2 text-xs">
                        <Icon className={cn(
                            "mt-0.5 h-3.5 w-3.5 shrink-0",
                            step.state === "completed" && "text-form-added-text",
                            step.state === "failed" && "text-form-danger",
                            step.state === "running" && "animate-spin text-form-accent",
                            step.state === "pending" && "text-form-canvas",
                            step.state === "skipped" && "text-form-muted"
                        )} />
                        <div className="min-w-0">
                            <div className="font-medium text-form-body">{step.label}</div>
                            {step.detail && (
                                <div className="truncate text-form-muted">{step.detail}</div>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

export function NewConversationDialog({ open, onOpenChange, onConversationCreated, locationId }: NewConversationDialogProps) {
    const [error, setError] = useState<string | null>(null);

    function handleClose() {
        phone.resetPhone();
        whatsApp.resetWhatsAppPicker();
        google.resetGoogle();
        pasteLead.resetPasteLead();
        setError(null);
        onOpenChange(false);
    }

    const closeAfterStatusSettles = useCallback(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 900));
        handleClose();
    }, []);

    const phone = useNewConversationPhone({
        onConversationCreated,
        onClose: handleClose,
        setError,
    });
    const whatsApp = useNewConversationWhatsAppPicker({
        onConversationCreated,
        onClose: handleClose,
        setError,
    });
    const google = useNewConversationGoogle({
        locationId,
        onConversationCreated,
        onClose: handleClose,
        setError,
    });
    const pasteLead = useNewConversationPasteLead({
        open,
        onConversationCreated,
        onCloseAfterStatusSettles: closeAfterStatusSettles,
        setError,
    });

    const { phoneInput, setPhoneInput, startByPhone } = phone;
    const { search, setSearch, loadingChats, chatsLoaded, filteredChats, pickChat } = whatsApp;
    const {
        googleSearch,
        setGoogleSearch,
        googleResults,
        loadingGoogle,
        googleNotConnected,
        googleAuthExpired,
        googleSearched,
        googleRowOutcomes,
        searchGoogle,
        importAndOpenGoogleContact,
    } = google;
    const {
        leadText,
        setLeadText,
        parsedLead,
        setParsedLead,
        isAnalyzing,
        pasteLeadCanImportOldCrmProperties,
        selectedPasteLeadModel,
        selectPasteLeadModel,
        pasteLeadStatuses,
        availableModels,
        handleLeadTextareaPaste,
        reviewLeadFirst,
        importLead,
        confirmParsedLeadImport,
    } = pasteLead;
    const creating = phone.creatingPhone || whatsApp.creatingWhatsApp || google.creatingGoogle || pasteLead.creatingPasteLead;
    const pasteLeadHasFailedAfterParse = Boolean(
        parsedLead &&
        pasteLeadStatuses.some((status) => status.event === 'lead_parse_completed') &&
        pasteLeadStatuses.some((status) => status.event === 'paste_lead_import_failed')
    );

    const updateParsedLeadContact = (field: 'name' | 'phone' | 'email', value: string) => {
        setParsedLead((current) => current
            ? { ...current, contact: { ...(current.contact || {}), [field]: value || null } }
            : current
        );
    };

    const updateParsedLeadRequirements = (field: 'type' | 'location' | 'budget', value: string) => {
        setParsedLead((current) => current
            ? { ...current, requirements: { ...(current.requirements || {}), [field]: value || null } }
            : current
        );
    };

    const updateParsedLeadField = (field: 'messageContent' | 'internalNotes', value: string) => {
        setParsedLead((current) => current
            ? { ...current, [field]: value || null }
            : current
        );
    };

    // Load chats when "Pick from WhatsApp" tab is activated
    const handleTabChange = async (tab: string) => {
        if (tab === 'pick') {
            await whatsApp.loadChats();
        }
    };

    // Reset state when dialog opens
    useEffect(() => {
        if (open) {
            setError(null);
            whatsApp.resetWhatsAppPicker();
            google.resetGoogle();
        }
    }, [open]);

    return (
        <Dialog open={open} onOpenChange={handleClose}>
            <DialogContent className={cn("flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] flex-col gap-3 overflow-hidden p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:max-w-lg sm:gap-4 sm:p-6 sm:pb-6 transition-all duration-300",
                parsedLead ? "sm:max-w-2xl" : "sm:max-w-lg"
            )}>
                <DialogHeader className="shrink-0 pr-6">
                    <DialogTitle className="flex items-center gap-2">
                        <MessageCirclePlus className="w-5 h-5 text-form-added-text" />
                        New Conversation
                    </DialogTitle>
                    <DialogDescription>
                        Start a new WhatsApp conversation by entering a phone number or picking an existing chat.
                    </DialogDescription>
                </DialogHeader>

                <Tabs defaultValue="phone" onValueChange={handleTabChange} className="flex min-h-0 flex-1 flex-col">
                    <div className="-mx-1 shrink-0 overflow-x-auto px-1">
                        <TabsList className="w-max min-w-full justify-start">
                            <TabsTrigger value="phone" className="flex-none gap-1.5 px-2.5 text-xs sm:flex-1 sm:text-sm">
                                <Phone className="w-3.5 h-3.5" /> Phone
                            </TabsTrigger>
                            <TabsTrigger value="pick" className="flex-none gap-1.5 px-2.5 text-xs sm:flex-1 sm:text-sm">
                                <Users className="w-3.5 h-3.5" /> WhatsApp
                            </TabsTrigger>
                            {locationId && (
                                <TabsTrigger value="google" className="flex-none gap-1.5 px-2.5 text-xs sm:flex-1 sm:text-sm">
                                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                                        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                                        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                                        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                                    </svg>
                                    Google
                                </TabsTrigger>
                            )}
                            <TabsTrigger value="paste" className="flex-none gap-1.5 px-2.5 text-xs sm:flex-1 sm:text-sm">
                                <Clipboard className="w-3.5 h-3.5" /> Paste Lead
                            </TabsTrigger>
                        </TabsList>
                    </div>

                    {/* Tab 1: Enter Phone Number */}
                    <TabsContent value="phone" className="mt-4 min-h-0 overflow-y-auto pr-1">
                        <form
                            className="space-y-4"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void startByPhone();
                            }}
                        >
                            <div>
                                <label htmlFor="new-conversation-phone" className="text-sm font-medium text-form-body mb-1.5 block">Phone Number</label>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <Input
                                        id="new-conversation-phone"
                                        type="tel"
                                        inputMode="tel"
                                        autoComplete="tel"
                                        aria-describedby="new-conversation-phone-hint"
                                        placeholder="+357 99 045 511"
                                        value={phoneInput}
                                        onChange={(e) => setPhoneInput(e.target.value)}
                                        className="flex-1"
                                        disabled={creating}
                                    />
                                    <Button
                                        type="submit"
                                        disabled={!phoneInput.trim() || creating}
                                        className="w-full bg-form-added hover:bg-form-added sm:w-auto sm:shrink-0"
                                    >
                                        {creating ? (
                                            <><Loader2 className="w-4 h-4 animate-spin" /><span className="sr-only">Starting conversation</span></>
                                        ) : (
                                            <>Start Chat <ArrowRight className="w-4 h-4 ml-1" /></>
                                        )}
                                    </Button>
                                </div>
                                <p id="new-conversation-phone-hint" className="text-xs text-form-muted mt-1.5">
                                    Include country code (e.g., +357 for Cyprus, +44 for UK)
                                </p>
                            </div>
                        </form>
                    </TabsContent>

                    {/* Tab 2: Pick from WhatsApp */}
                    <TabsContent value="pick" className="mt-4 min-h-0 overflow-y-auto pr-1">
                        <div className="space-y-3">
                            {/* Search */}
                            <div className="relative">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-form-muted" />
                                <Input
                                    placeholder="Search by name or phone..."
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    className="pl-9"
                                    disabled={loadingChats}
                                />
                            </div>

                            {/* Chat List */}
                            <div className="max-h-[min(320px,42dvh)] overflow-y-auto border rounded-lg divide-y">
                                {loadingChats && (
                                    <div className="flex items-center justify-center py-8 gap-2 text-form-muted">
                                        <Loader2 className="w-5 h-5 animate-spin" />
                                        <span className="text-sm">Loading chats from WhatsApp...</span>
                                    </div>
                                )}

                                {!loadingChats && filteredChats.length === 0 && chatsLoaded && (
                                    <div className="py-8 text-center text-form-muted text-sm">
                                        {search ? 'No chats match your search' : 'No WhatsApp chats found'}
                                    </div>
                                )}

                                {!loadingChats && filteredChats.map((chat) => (
                                    <button
                                        key={chat.jid}
                                        className={cn(
                                            "w-full flex items-center gap-3 p-3 text-left hover:bg-form-soft transition-colors",
                                            creating && "opacity-50 pointer-events-none"
                                        )}
                                        onClick={() => pickChat(chat)}
                                        disabled={creating}
                                    >
                                        {/* Avatar */}
                                        <div className={cn(
                                            "w-9 h-9 rounded-full flex items-center justify-center shrink-0",
                                            chat.isGroup ? "bg-form-soft text-form-accent" : "bg-form-added-bg text-form-added-text"
                                        )}>
                                            {chat.isGroup ? (
                                                <Users className="w-4 h-4" />
                                            ) : (
                                                <MessageCircle className="w-4 h-4" />
                                            )}
                                        </div>

                                        {/* Info */}
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2">
                                                <p className="text-sm font-medium truncate">{chat.name}</p>
                                                {chat.alreadySynced && (
                                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 shrink-0">
                                                        <CheckCircle2 className="w-2.5 h-2.5 mr-0.5" />
                                                        Synced
                                                    </Badge>
                                                )}
                                            </div>
                                            <p className="text-xs text-form-muted truncate">
                                                {chat.phone || (chat.identityPending ? "Phone pending" : "WhatsApp identity pending")}
                                            </p>
                                        </div>

                                        {/* Action */}
                                        <ArrowRight className="w-4 h-4 text-form-muted shrink-0" />
                                    </button>
                                ))}
                            </div>
                        </div>
                    </TabsContent>

                    {/* Tab 2.5: Pick from Google Contacts */}
                    {locationId && (
                        <TabsContent value="google" className="mt-4 min-h-0 overflow-y-auto pr-1">
                            <div className="space-y-3">
                                {googleAuthExpired && (
                                    <div className="flex items-center gap-2 text-form-danger bg-form-removed-bg p-2 rounded text-xs border border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)]">
                                        <AlertTriangle className="h-4 w-4 shrink-0" />
                                        <span>Your Google connection expired. <a href="/api/google/auth" className="underline font-medium hover:text-form-danger">Reconnect</a></span>
                                    </div>
                                )}
                                {googleNotConnected && (
                                    <div className="flex items-center gap-2 text-form-notice bg-form-notice-bg p-2 rounded text-xs border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)]">
                                        <AlertTriangle className="h-4 w-4 shrink-0" />
                                        <span>Google Contacts not connected. <a href="/settings/integrations/google" className="underline font-medium hover:text-form-notice">Connect now</a></span>
                                    </div>
                                )}

                                {/* Search */}
                                <div className="flex gap-2">
                                    <div className="relative flex-1">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-form-muted" />
                                        <Input
                                            placeholder="Search Google Contacts..."
                                            value={googleSearch}
                                            onChange={(e) => setGoogleSearch(e.target.value)}
                                            onKeyDown={async (e) => {
                                                if (e.key === 'Enter' && googleSearch.trim()) {
                                                    await searchGoogle();
                                                }
                                            }}
                                            className="pl-9"
                                        />
                                    </div>
                                    <Button
                                        type="button"
                                        disabled={loadingGoogle || !googleSearch.trim()}
                                        onClick={() => searchGoogle()}
                                    >
                                        <Search className="h-4 w-4" />
                                    </Button>
                                </div>

                                {/* Results List */}
                                <div className="max-h-[min(320px,42dvh)] overflow-y-auto border rounded-lg divide-y">
                                    {loadingGoogle && (
                                        <div className="flex items-center justify-center py-8 gap-2 text-form-muted">
                                            <Loader2 className="w-5 h-5 animate-spin" />
                                            <span className="text-sm">Searching Google...</span>
                                        </div>
                                    )}

                                    {!loadingGoogle && googleResults.length === 0 && googleSearch && googleSearched && (
                                        <div className="py-8 text-center text-form-muted text-sm">
                                            No Google contacts found.
                                        </div>
                                    )}
                                    {!loadingGoogle && googleResults.length === 0 && googleSearch && !googleSearched && (
                                        <div className="py-8 text-center text-form-muted text-sm">
                                            Searching after you stop typing.
                                        </div>
                                    )}
                                    {!loadingGoogle && googleResults.length === 0 && !googleSearch && (
                                        <div className="py-8 text-center text-form-muted text-sm">
                                            Search by name, email, or phone.
                                        </div>
                                    )}

                                    {!loadingGoogle && googleResults.map((contact) => {
                                        const rowOutcome = googleRowOutcomes[contact.resourceName];
                                        const rowOutcomeLabel = buildGoogleRowOutcomeLabel(rowOutcome);
                                        const disabledReason = getGoogleContactDisabledReason(contact);
                                        const canStartConversation = canStartGoogleContactConversation(contact);

                                        return (
                                            <div key={contact.resourceName} className="w-full flex flex-col gap-3 p-3 hover:bg-form-soft transition-colors sm:flex-row sm:items-center sm:justify-between">
                                                <div className="flex w-full min-w-0 items-center gap-3 overflow-hidden">
                                                    {contact.photo ? (
                                                        <img src={contact.photo} alt={contact.name || 'Google contact'} className="w-9 h-9 rounded-full object-cover shrink-0" />
                                                    ) : (
                                                        <div className="w-9 h-9 rounded-full bg-form-soft-hover flex items-center justify-center shrink-0">
                                                            <span className="text-form-muted font-medium text-xs">{contact.name?.charAt(0) || '?'}</span>
                                                        </div>
                                                    )}
                                                    <div className="min-w-0 flex-1">
                                                        <p className="text-sm font-medium truncate">{contact.name || 'Unnamed'}</p>
                                                        <div className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground sm:flex-row sm:gap-2">
                                                            {contact.email && <span className="truncate">{contact.email}</span>}
                                                            {contact.phone && <span className="truncate">{contact.phone}</span>}
                                                            {!contact.email && !contact.phone && <span className="truncate">No phone or email</span>}
                                                        </div>
                                                        {rowOutcomeLabel && (
                                                            <div className={cn(
                                                                "mt-1 truncate text-[11px] font-medium",
                                                                rowOutcome?.error ? "text-form-danger" : "text-form-added-text"
                                                            )}>
                                                                {rowOutcomeLabel}
                                                            </div>
                                                        )}
                                                        {!rowOutcomeLabel && disabledReason && (
                                                            <div className="mt-1 text-[11px] text-form-notice">
                                                                {disabledReason}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                <Button
                                                    size="sm"
                                                    variant="secondary"
                                                    disabled={creating || !canStartConversation}
                                                    className="w-full shrink-0 sm:ml-2 sm:w-auto"
                                                    title={disabledReason || 'Import and open a conversation'}
                                                    onClick={() => importAndOpenGoogleContact(contact.resourceName)}
                                                >
                                                    {creating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <MessageCircle className="h-4 w-4 mr-2" />}
                                                    Message
                                                </Button>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </TabsContent>
                    )}

                    {/* Tab 3: Paste Lead */}
                    <TabsContent value="paste" className="mt-4 min-h-0 space-y-4 overflow-y-auto pr-1">
                        {!parsedLead ? (
                            <div className="space-y-3">
                                <div className="space-y-1">
                                    <label className="block text-sm font-medium text-form-body">AI Model</label>
                                    <AiModelSelect
                                        value={selectedPasteLeadModel}
                                        onValueChange={selectPasteLeadModel}
                                        disabled={isAnalyzing || creating}
                                        models={availableModels}
                                        triggerClassName="w-full"
                                        itemClassName="text-xs"
                                        placeholder="Select model"
                                    />
                                </div>
                                <Textarea
                                    placeholder="Paste lead details here (e.g. from Bazaraki, Facebook, WhatsApp)..."
                                    className="max-h-[min(240px,32dvh)] min-h-[120px] font-mono text-sm sm:min-h-[150px]"
                                    value={leadText}
                                    onChange={(e) => setLeadText(e.target.value)}
                                    onPaste={handleLeadTextareaPaste}
                                    disabled={isAnalyzing}
                                />
                                <div className="flex flex-col gap-2 text-xs text-form-muted px-1 sm:flex-row sm:items-center sm:justify-between">
                                    <span className="min-w-0">
                                        AI will extract contact & requirements
                                        {pasteLeadCanImportOldCrmProperties
                                            ? " and queue Downtown Cyprus property import in background"
                                            : ""}
                                    </span>
                                    <Button
                                        size="sm"
                                        onClick={reviewLeadFirst}
                                        disabled={!leadText.trim() || isAnalyzing}
                                        variant="outline"
                                        className="w-full gap-2 sm:w-auto"
                                    >
                                        {isAnalyzing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                                        Review First
                                    </Button>
                                </div>
                                <Button
                                    onClick={importLead}
                                    disabled={!leadText.trim() || isAnalyzing || creating}
                                    className="w-full bg-form-added hover:bg-form-added gap-2"
                                >
                                    {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                                    Import Lead
                                </Button>
                                {(creating || pasteLeadStatuses.length > 0) && (
                                    <PasteLeadProgressList statuses={pasteLeadStatuses} />
                                )}
                            </div>
                        ) : (
                            <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-300">
                                {pasteLeadHasFailedAfterParse && (
                                    <div className="rounded-md border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg p-3 text-sm text-form-notice">
                                        Import failed after parsing. The extracted fields are still available below; fix anything missing and save the reviewed lead.
                                    </div>
                                )}
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Card className="p-3 bg-form-soft space-y-2">
                                        <div className="text-xs font-medium text-form-muted uppercase">Contact</div>
                                        <Input
                                            value={parsedLead.contact?.name || ''}
                                            onChange={(e) => updateParsedLeadContact('name', e.target.value)}
                                            placeholder="Name"
                                            className="h-8 bg-form-surface text-sm"
                                        />
                                        <Input
                                            value={parsedLead.contact?.phone || ''}
                                            onChange={(e) => updateParsedLeadContact('phone', e.target.value)}
                                            placeholder="Phone"
                                            className="h-8 bg-form-surface text-sm"
                                        />
                                        <Input
                                            value={parsedLead.contact?.email || ''}
                                            onChange={(e) => updateParsedLeadContact('email', e.target.value)}
                                            placeholder="Email"
                                            className="h-8 bg-form-surface text-sm"
                                        />
                                    </Card>
                                    <Card className="p-3 bg-form-soft space-y-2">
                                        <div className="text-xs font-medium text-form-muted uppercase">Requirements</div>
                                        <Input
                                            value={parsedLead.requirements?.type || ''}
                                            onChange={(e) => updateParsedLeadRequirements('type', e.target.value)}
                                            placeholder="Property type"
                                            className="h-8 bg-form-surface text-sm"
                                        />
                                        <Input
                                            value={parsedLead.requirements?.location || ''}
                                            onChange={(e) => updateParsedLeadRequirements('location', e.target.value)}
                                            placeholder="Location"
                                            className="h-8 bg-form-surface text-sm"
                                        />
                                        <Input
                                            value={parsedLead.requirements?.budget || ''}
                                            onChange={(e) => updateParsedLeadRequirements('budget', e.target.value)}
                                            placeholder="Budget"
                                            className="h-8 bg-form-surface text-sm"
                                        />
                                    </Card>
                                </div>

                                {/* Message vs Notes Distinction */}
                                {parsedLead.messageContent ? (
                                    <div className="bg-form-soft border border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] rounded-md p-3">
                                        <div className="flex items-center gap-2 mb-1">
                                            <MessageCircle className="w-3.5 h-3.5 text-form-accent" />
                                            <span className="text-xs font-semibold text-form-accent">Inbound Message (Will Trigger AI)</span>
                                        </div>
                                        <Textarea
                                            value={parsedLead.messageContent || ''}
                                            onChange={(e) => updateParsedLeadField('messageContent', e.target.value)}
                                            className="min-h-[72px] bg-form-surface text-sm text-form-accent"
                                        />
                                    </div>
                                ) : (
                                    <div className="bg-form-notice-bg border border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] rounded-md p-3">
                                        <div className="flex items-center gap-2 mb-1">
                                            <BadgeAlert className="w-3.5 h-3.5 text-form-notice" />
                                            <span className="text-xs font-semibold text-form-notice">Internal Notes Only (No Auto-Reply)</span>
                                        </div>
                                        <Textarea
                                            value={parsedLead.internalNotes || ''}
                                            onChange={(e) => updateParsedLeadField('internalNotes', e.target.value)}
                                            placeholder="No notes extracted"
                                            className="min-h-[72px] bg-form-surface text-sm text-form-notice"
                                        />
                                    </div>
                                )}

                                {(parsedLead.contact?.phone === undefined || parsedLead.contact?.phone === null) && (
                                    <div className="flex items-center gap-2 text-xs text-form-notice bg-form-notice-bg p-2 rounded">
                                        <AlertTriangle className="w-3 h-3" />
                                        Warning: No phone number detected. Contact creation may fail if required.
                                    </div>
                                )}

                                <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-end">
                                    <Button variant="ghost" size="sm" onClick={() => setParsedLead(null)}>Back to Edit</Button>
                                    <Button
                                        size="sm"
                                        onClick={confirmParsedLeadImport}
                                        disabled={creating}
                                        className="bg-form-added hover:bg-form-added"
                                    >
                                        {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save Reviewed Lead"}
                                    </Button>
                                </div>
                                {(creating || pasteLeadStatuses.length > 0) && (
                                    <PasteLeadProgressList statuses={pasteLeadStatuses} />
                                )}
                            </div>
                        )}
                    </TabsContent>
                </Tabs>

                {/* Error Display */}
                {error && (
                    <div id="new-conversation-error" role="alert" aria-live="assertive" className="max-h-24 shrink-0 overflow-y-auto rounded-lg border border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg p-3 text-sm text-form-danger">
                        {error}
                    </div>
                )}

                <DialogFooter className="shrink-0">
                    <Button variant="outline" onClick={handleClose} disabled={creating} className="w-full sm:w-auto">
                        Cancel
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
