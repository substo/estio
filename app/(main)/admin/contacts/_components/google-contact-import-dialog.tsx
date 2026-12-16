"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FormButton, FormDialog } from "@/components/form";
import { SyncNotice } from "./sync-notice";
import { Input } from "@/components/ui/input";
import { Loader2, Search, ArrowRight, MessageCircle, AlertTriangle } from "lucide-react";
import { searchGoogleContactsAction, importNewGoogleContactAction, warmupGoogleContactsSearchAction } from "../actions";
import { useToast } from "@/components/ui/use-toast";
import { openOrStartConversationForContact } from "@/app/(main)/admin/contacts/actions";
import { canStartContactConversation } from "@/lib/contacts/conversation-start";

interface GoogleContactImportDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    locationId: string;
}

export function GoogleContactImportDialog({
    open,
    onOpenChange,
    locationId
}: GoogleContactImportDialogProps) {
    const { toast } = useToast();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [importingId, setImportingId] = useState<string | null>(null);

    const [searchQuery, setSearchQuery] = useState("");
    const [searchResults, setSearchResults] = useState<any[]>([]);

    const [notConnected, setNotConnected] = useState(false);
    const [authExpired, setAuthExpired] = useState(false);
    const warmedSearchRef = useRef(false);

    // Reset when opened
    useEffect(() => {
        if (open) {
            setSearchQuery("");
            setSearchResults([]);
            setNotConnected(false);
            setAuthExpired(false);
            if (!warmedSearchRef.current) {
                warmedSearchRef.current = true;
                warmupGoogleContactsSearchAction().catch(() => {
                    // Warmup is best-effort; visible search handles auth/errors.
                });
            }
        }
    }, [open]);

    const handleSearch = async (query: string) => {
        if (!query.trim()) return;
        setLoading(true);
        setNotConnected(false);
        try {
            const res = await searchGoogleContactsAction(query);
            if (res.success && res.data) {
                setSearchResults(res.data);
            } else if (res.message === 'GOOGLE_NOT_CONNECTED') {
                setNotConnected(true);
                setSearchResults([]);
            } else if (res.message === 'GOOGLE_AUTH_EXPIRED') {
                setAuthExpired(true);
                setSearchResults([]);
            } else {
                setSearchResults([]);
                toast({ title: "Search failed", description: res.message, variant: "destructive" });
            }
        } catch (e) {
            console.error(e);
            toast({ title: "Error", description: "Search failed.", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const handleImport = async (resourceName: string, thenMessage: boolean) => {
        setImportingId(resourceName);
        try {
            const res = await importNewGoogleContactAction(resourceName, locationId);

            if (res.success && res.contactId) {
                toast({ title: "Success", description: res.message });
                onOpenChange(false);

                if (thenMessage) {
                    // Try to start conversation
                    try {
                        const convRes = await openOrStartConversationForContact(res.contactId);
                        if (convRes?.success && convRes?.conversationId) {
                            router.push(`/admin/conversations?id=${encodeURIComponent(convRes.conversationId)}`);
                            return; // Stop here, redirecting
                        } else {
                            toast({ title: "Conversation Error", description: convRes?.error || "Could not start conversation.", variant: "destructive" });
                        }
                    } catch (err: any) {
                        toast({ title: "Conversation Error", description: err.message || "Failed to start conversation.", variant: "destructive" });
                    }
                }

                // If not messaging or messaging failed, go to contact view
                router.push(`/admin/contacts/${res.contactId}/view`);

            } else {
                toast({ title: "Import Failed", description: res.message, variant: "destructive" });
                // If it already exists and returned the ID, we could offer to open it
                if (res.contactId && !res.success) {
                    setSearchResults(prev => prev.map(p =>
                        p.resourceName === resourceName ? { ...p, existingContactId: res.contactId } : p
                    ));
                }
            }
        } catch (e) {
            console.error(e);
            toast({ title: "Error", description: "Import failed unexpectedly.", variant: "destructive" });
        } finally {
            setImportingId(null);
        }
    };

    const getStatusHeader = () => {
        if (authExpired) return (
            <SyncNotice tone="error" title="Google session expired" icon={<AlertTriangle />}>
                <span>Your connection to Google has expired. </span>
                <a href="/api/google/auth" className="font-medium underline">Reconnect Google</a>
            </SyncNotice>
        );
        if (notConnected) return (
            <SyncNotice tone="notice" title="Google not connected" icon={<AlertTriangle />}>
                <span>This feature requires Google Contacts integration. </span>
                <Link href="/settings/integrations/google" className="font-medium underline">Connect Google</Link>
            </SyncNotice>
        );
        return null;
    };

    return (
        <FormDialog
            open={open}
            onOpenChange={onOpenChange}
            title="Import from Google Contacts"
            description="Search your Google Contacts and import them as new leads."
            actions={
                <>
                    <span className="mr-auto text-xs text-form-muted">Powered by Google People API</span>
                    <FormButton variant="secondary" onClick={() => onOpenChange(false)}>Close</FormButton>
                </>
            }
        >
            <div className="space-y-4">
                {getStatusHeader()}

                {/* Search Area */}
                <div className="rounded-lg bg-form-soft p-4">
                    <div className="mb-4 flex gap-2">
                        <Input
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleSearch(searchQuery)}
                            placeholder="Search by name, email or phone…"
                            autoFocus
                        />
                        <FormButton
                            variant="primary"
                            aria-label="Search"
                            onClick={() => handleSearch(searchQuery)}
                            disabled={loading || !searchQuery.trim()}
                            loading={loading}
                            icon={<Search aria-hidden="true" />}
                        />
                    </div>

                    <div className="max-h-[300px] space-y-2 overflow-y-auto">
                        {searchResults.map((res: any) => {
                            const isImportingThis = importingId === res.resourceName;
                            const hasExisting = !!res.existingContactId;
                            const canStartConversation = canStartContactConversation(res);

                            return (
                                <div key={res.resourceName} className="flex flex-col items-start justify-between gap-2 rounded-lg bg-form-surface p-3 sm:flex-row sm:items-center">
                                    <div className="flex items-center gap-3 overflow-hidden">
                                        {res.photo ? (
                                            <img src={res.photo} alt={res.name} className="h-10 w-10 shrink-0 rounded-full object-cover" />
                                        ) : (
                                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-form-soft">
                                                <span className="font-medium text-form-muted">{res.name?.charAt(0) || '?'}</span>
                                            </div>
                                        )}
                                        <div className="min-w-0">
                                            <div className="truncate font-medium text-form-ink">{res.name || 'Unnamed'}</div>
                                            <div className="flex gap-2 truncate text-xs text-form-muted">
                                                {res.email && <span>{res.email}</span>}
                                                {res.phone && <span>{res.phone}</span>}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mt-2 flex w-full items-center gap-2 sm:mt-0 sm:w-auto">
                                        {hasExisting ? (
                                            <FormButton
                                                size="sm"
                                                variant="secondary"
                                                className="w-full sm:w-auto"
                                                onClick={() => {
                                                    onOpenChange(false);
                                                    router.push(`/admin/contacts/${res.existingContactId}/view`);
                                                }}
                                            >
                                                View existing
                                            </FormButton>
                                        ) : (
                                            <>
                                                <FormButton
                                                    size="sm"
                                                    variant="secondary"
                                                    disabled={importingId !== null}
                                                    loading={isImportingThis}
                                                    onClick={() => handleImport(res.resourceName, false)}
                                                    className="flex-1 sm:flex-none"
                                                    title="Import contact and view profile"
                                                    icon={<ArrowRight aria-hidden="true" />}
                                                >
                                                    Import
                                                </FormButton>
                                                <FormButton
                                                    size="sm"
                                                    variant="primary"
                                                    disabled={importingId !== null || !canStartConversation}
                                                    loading={isImportingThis}
                                                    onClick={() => handleImport(res.resourceName, true)}
                                                    className="flex-1 sm:flex-none"
                                                    title={canStartConversation ? "Import and start conversation" : "Phone or email required for messaging"}
                                                    icon={<MessageCircle aria-hidden="true" />}
                                                >
                                                    Message
                                                </FormButton>
                                            </>
                                        )}
                                    </div>
                                </div>
                            );
                        })}

                        {searchResults.length === 0 && !loading && searchQuery && (
                            <div className="py-8 text-center text-sm text-form-muted">
                                No contacts found matching "{searchQuery}".
                            </div>
                        )}
                        {searchResults.length === 0 && !loading && !searchQuery && (
                            <div className="py-8 text-center text-sm text-form-muted">
                                Enter a name or number to search your Google Contacts.
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </FormDialog>
    );
}
