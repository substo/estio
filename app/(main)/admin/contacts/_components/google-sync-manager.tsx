"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { FormButton, FormDialog } from "@/components/form";
import { Input } from "@/components/ui/input";
import { Loader2, Search, ArrowLeft, ArrowRight, Link2, AlertTriangle, Link as LinkIcon, Unlink, CheckCircle, ChevronLeft, ChevronRight } from "lucide-react";
import { useCrmRealm } from "../../_components/crm-realm";
import { SyncNotice } from "./sync-notice";
import { searchGoogleContactsAction, resolveSyncConflict, unlinkGoogleContact, getGoogleContactAction, warmupGoogleContactsSearchAction } from "../actions";
import { useToast } from "@/components/ui/use-toast";
import { ContactData } from "./contact-form";

type ContactWithSync = ContactData & { error?: string | null; googleContactId?: string | null; lastGoogleSync?: Date | null };

function getPreferredGoogleContactSearchQuery(contact?: Pick<ContactWithSync, 'phone' | 'email' | 'name'> | null) {
    return [contact?.phone, contact?.email, contact?.name]
        .map(value => value?.trim())
        .find((value): value is string => !!value) || "";
}

interface GoogleSyncManagerProps {
    // Single contact mode (backward compatible)
    contact?: ContactWithSync;
    // Multi-contact mode (for navigation)
    contacts?: ContactWithSync[];
    initialIndex?: number;
    onNavigate?: (index: number) => void;
    skipRevalidateOnSuccess?: boolean;
    onSyncStateChange?: (syncState: {
        googleContactId?: string | null;
        lastGoogleSync?: Date | null;
        googleContactUpdatedAt?: Date | null;
        error?: string | null;
        contactPatch?: Partial<ContactData>;
    }) => void;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

export function GoogleSyncManager({
    contact: singleContact,
    contacts,
    initialIndex = 0,
    onNavigate,
    skipRevalidateOnSuccess = false,
    onSyncStateChange,
    open,
    onOpenChange
}: GoogleSyncManagerProps) {
    const { toast } = useToast();
    const crmName = useCrmRealm() === "substo" ? "Substo" : "Estio";
    const [confirmUnlink, setConfirmUnlink] = useState(false);
    const [step, setStep] = useState<'view' | 'search'>('view');
    const [loading, setLoading] = useState(false);
    const [resolving, setResolving] = useState(false);

    // Navigation state for multi-contact mode
    const [currentIndex, setCurrentIndex] = useState(initialIndex);
    const isMultiMode = !!contacts && contacts.length > 0;
    const contact = isMultiMode ? contacts[currentIndex] : singleContact!;
    const totalContacts = isMultiMode ? contacts.length : 1;

    // Google Data State
    const [googleData, setGoogleData] = useState<any>(null);
    const [searchQuery, setSearchQuery] = useState(getPreferredGoogleContactSearchQuery(contact));
    const [searchResults, setSearchResults] = useState<any[]>([]);

    const isLinked = !!contact?.googleContactId;
    const hasError = !!contact?.error;

    // Navigation handlers
    const goToPrevious = useCallback(() => {
        if (!isMultiMode || currentIndex <= 0) return;
        const newIndex = currentIndex - 1;
        setCurrentIndex(newIndex);
        setGoogleData(null);
        setSearchResults([]);
        setSearchQuery(getPreferredGoogleContactSearchQuery(contacts?.[newIndex]));
        setStep('view');
        onNavigate?.(newIndex);
    }, [isMultiMode, currentIndex, contacts, onNavigate]);

    const goToNext = useCallback(() => {
        if (!isMultiMode || currentIndex >= totalContacts - 1) return;
        const newIndex = currentIndex + 1;
        setCurrentIndex(newIndex);
        setGoogleData(null);
        setSearchResults([]);
        setSearchQuery(getPreferredGoogleContactSearchQuery(contacts?.[newIndex]));
        setStep('view');
        onNavigate?.(newIndex);
    }, [isMultiMode, currentIndex, totalContacts, contacts, onNavigate]);

    // Keyboard navigation
    useEffect(() => {
        if (!open || !isMultiMode) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                goToPrevious();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                goToNext();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [open, isMultiMode, goToPrevious, goToNext]);

    // Initial Fetch logic
    useEffect(() => {
        if (!open) return;
        let cancelled = false;

        warmupGoogleContactsSearchAction().then(result => {
            if (
                cancelled ||
                isLinked ||
                !result.success ||
                !('refreshed' in result) ||
                !result.refreshed
            ) return;

            // The first directory snapshot is built independently of the
            // dialog. Re-run the lookup once it is ready so a phone hit that
            // Google's search endpoint missed appears without another click.
            const initialQuery = getPreferredGoogleContactSearchQuery(contact);
            if (initialQuery) {
                handleSearch(initialQuery, true, { phoneFallback: false });
            }
        }).catch(() => {
            // Warmup is best-effort; visible search actions handle auth/errors.
        });

        return () => {
            cancelled = true;
        };
    }, [open, contact.id, isLinked]);

    useEffect(() => {
        if (!open) return;

        if (isLinked && contact.googleContactId) {
            fetchLinkedContact(contact.googleContactId);
        }
        else {
            // Prefer the phone already stored on the local contact. The deep
            // phone fallback can scan the address book, so the automatic check
            // uses only the lightweight People API search.
            const initialQuery = getPreferredGoogleContactSearchQuery(contact);
            if (initialQuery) {
                setSearchQuery(initialQuery);
                handleSearch(initialQuery, true, { phoneFallback: false }); // true = auto-fetch
            }
            // Always go to search mode if not linked
            setStep('search');
        }
    }, [open, isLinked, contact.id, contact.googleContactId]);

    const [notConnected, setNotConnected] = useState(false);
    const [authExpired, setAuthExpired] = useState(false);

    const fetchLinkedContact = async (resourceName: string) => {
        setLoading(true);
        setNotConnected(false);
        try {
            const res = await getGoogleContactAction(resourceName);
            if (res.success && res.data) {
                setGoogleData(res.data);
            } else if (res.message === 'GOOGLE_NOT_CONNECTED') {
                setNotConnected(true);
            } else if (res.message === 'GOOGLE_AUTH_EXPIRED') {
                setAuthExpired(true);
            } else {
                // 404 or error - Link broken. Auto-recover UI.
                toast({ title: "Sync issue", description: "Linked contact not found. Searching for match...", variant: "default" });
                setGoogleData(null);
                const fallbackQuery = contact.phone || contact.email;
                if (fallbackQuery) {
                    setSearchQuery(fallbackQuery);
                    handleSearch(fallbackQuery, true, { phoneFallback: false });
                    setStep('search');
                }
            }
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    const handleSearch = async (
        query: string,
        isAutoFetch = false,
        options?: { phoneFallback?: boolean; includeMetadata?: boolean; pageSize?: number }
    ) => {
        setLoading(true);
        setNotConnected(false);
        try {
            const res = await searchGoogleContactsAction(query, options);
            if (res.success && res.data) {
                setSearchResults(res.data);

                // Logic to auto-select if we are just fetching for comparison
                const exactMatch = res.data.find((p: any) =>
                    p.resourceName === contact.googleContactId ||
                    (contact.phone && arePhoneNumbersEquivalent(p.phone, contact.phone)) ||
                    (contact.email && p.email === contact.email)
                );

                if (exactMatch) {
                    setGoogleData(exactMatch);
                } else if (!isLinked && res.data.length > 0 && isAutoFetch) {
                    // Don't auto-select for unlinked if multiple results, let user choose
                }
            } else if (res.message === 'GOOGLE_NOT_CONNECTED') {
                setNotConnected(true);
                setSearchResults([]);
            } else if (res.message === 'GOOGLE_AUTH_EXPIRED') {
                setAuthExpired(true);
                setSearchResults([]);
            } else {
                setSearchResults([]);
            }
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    const handleAction = async (action: 'use_google' | 'use_local' | 'link_only' | 'unlink') => {
        setResolving(true);
        try {
            let res;
            if (action === 'unlink') {
                res = await unlinkGoogleContact(contact.id, { skipRevalidate: skipRevalidateOnSuccess });
            } else {
                let actionGoogleData = googleData;
                if (googleData?.resourceName && !googleData.updateTime) {
                    const detailRes = await getGoogleContactAction(googleData.resourceName);
                    if (detailRes.success && detailRes.data) {
                        actionGoogleData = detailRes.data;
                        setGoogleData(detailRes.data);
                    } else if (detailRes.message === 'GOOGLE_AUTH_EXPIRED') {
                        setAuthExpired(true);
                        toast({ title: "Google session expired", description: "Reconnect Google and try again.", variant: "destructive" });
                        return;
                    }
                }
                res = await resolveSyncConflict(contact.id, action, actionGoogleData, { skipRevalidate: skipRevalidateOnSuccess });
            }

            if (res.success) {
                const syncState = 'syncState' in res ? res.syncState : null;
                const contactPatch = 'contactPatch' in res ? res.contactPatch : null;

                if (syncState || contactPatch) {
                    onSyncStateChange?.({
                        ...(syncState || {}),
                        ...(contactPatch ? { contactPatch } : {})
                    });
                }
                toast({ title: "Success", description: res.message });
                onOpenChange(false);
            } else {
                toast({ title: "Error", description: res.message, variant: "destructive" });
            }
        } catch (e) {
            toast({ title: "Error", description: "Action failed.", variant: "destructive" });
        } finally {
            setResolving(false);
        }
    };

    const arePhoneNumbersEquivalent = (a: any, b: any) => {
        const d1 = String(a || '').replace(/\D/g, '');
        const d2 = String(b || '').replace(/\D/g, '');
        if (!d1 && !d2) return true;
        if (!d1 || !d2) return false;
        if (d1 === d2) return true;
        if (d1.length >= 7 && d2.length >= 7) return d1.slice(-7) === d2.slice(-7);
        return false;
    };

    const renderComparisonRow = (label: string, localVal: any, googleVal: any) => {
        const mismatch = label === 'Phone'
            ? !arePhoneNumbersEquivalent(localVal, googleVal)
            : String(localVal || '').trim() !== String(googleVal || '').trim();
        return (
            <div className={`grid grid-cols-2 gap-4 border-b border-form-line py-2 last:border-0 ${mismatch ? 'bg-form-soft' : ''}`}>
                <div className="text-sm">
                    <span className="block text-xs text-form-muted">{label}</span>
                    <span className={mismatch ? 'font-medium text-form-ink' : 'text-form-body'}>{localVal || '-'}</span>
                </div>
                <div className="text-sm">
                    <span className="block text-xs text-form-muted">{label}</span>
                    <span className={mismatch ? 'font-medium text-form-ink' : 'text-form-body'}>{googleVal || '-'}</span>
                </div>
            </div>
        );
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
        if (hasError) return (
            <SyncNotice tone="error" title="Sync error" icon={<AlertTriangle />}>
                {contact.error}
            </SyncNotice>
        );
        if (isLinked) return (
            <SyncNotice tone="synced" title="Contact synced" icon={<CheckCircle />}>
                Linked to Google Contact.
            </SyncNotice>
        );
        return (
            <SyncNotice tone="notice" title="Not linked" icon={<Link2 />}>
                Search to link or create a new contact in Google.
            </SyncNotice>
        );
    };

    return (
        <>
        <FormDialog
            open={open}
            onOpenChange={onOpenChange}
            wide
            title="Google sync"
            description={`Keep this contact the same in ${crmName} and Google Contacts.`}
            actions={
                <div className="flex w-full flex-col gap-2">
                    <div className="flex w-full flex-wrap gap-2">
                        {/* Push Local */}
                        <FormButton
                            variant="secondary"
                            className="flex-1"
                            onClick={() => handleAction('use_local')}
                            disabled={resolving}
                            loading={resolving}
                            icon={<ArrowRight aria-hidden="true" />}
                        >
                            Push {crmName} to Google
                        </FormButton>

                        {/* Pull Google */}
                        <FormButton
                            variant="secondary"
                            className="flex-1"
                            onClick={() => handleAction('use_google')}
                            disabled={resolving || !googleData}
                            icon={<ArrowLeft aria-hidden="true" />}
                        >
                            Pull Google to {crmName}
                        </FormButton>
                    </div>

                    <div className="flex w-full justify-center gap-2">
                        {/* Unlink */}
                        {isLinked && (
                            <FormButton
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirmUnlink(true)}
                                disabled={resolving}
                                className="text-form-danger"
                                icon={<Unlink aria-hidden="true" />}
                            >
                                Unlink contact
                            </FormButton>
                        )}

                        {/* Link / Relink */}
                        {googleData && (
                            <FormButton
                                variant="ghost"
                                size="sm"
                                onClick={() => handleAction('link_only')}
                                disabled={resolving}
                                icon={<LinkIcon aria-hidden="true" />}
                            >
                                {isLinked ? 'Relink only' : 'Link only'}
                            </FormButton>
                        )}
                    </div>
                </div>
            }
        >
            <div className="space-y-4">
                {/* Navigation Controls */}
                {isMultiMode && (
                    <div className="flex items-center justify-center gap-2">
                        <FormButton
                            variant="secondary"
                            size="icon-sm"
                            aria-label="Previous contact"
                            onClick={goToPrevious}
                            disabled={currentIndex <= 0 || loading}
                            title="Previous (←)"
                            icon={<ChevronLeft aria-hidden="true" />}
                        />
                        <span className="min-w-[8rem] text-center text-sm text-form-muted">
                            {contact?.name || contact?.phone || contact?.email || 'Unknown contact'} · {currentIndex + 1} of {totalContacts}
                        </span>
                        <FormButton
                            variant="secondary"
                            size="icon-sm"
                            aria-label="Next contact"
                            onClick={goToNext}
                            disabled={currentIndex >= totalContacts - 1 || loading}
                            title="Next (→)"
                            icon={<ChevronRight aria-hidden="true" />}
                        />
                    </div>
                )}

                {getStatusHeader()}

                <div className="grid grid-cols-2 gap-4 rounded-lg bg-form-surface p-4">
                    <h3 className="border-b border-form-line pb-2 text-sm font-semibold text-form-ink">In {crmName}</h3>
                    <div className="flex items-center justify-between border-b border-form-line pb-2">
                        <h3 className="text-sm font-semibold text-form-ink">Google Contacts</h3>
                        <FormButton variant="ghost" size="sm" icon={<Search aria-hidden="true" />} onClick={() => {
                            const defaultQuery = getPreferredGoogleContactSearchQuery(contact);
                            setSearchQuery(defaultQuery);
                            if (defaultQuery) handleSearch(defaultQuery, false, { phoneFallback: false });
                            setStep('search');
                        }}>
                            {googleData ? 'Find different' : 'Find match'}
                        </FormButton>
                    </div>

                    {/* Comparison Area */}
                    <div className="col-span-2 space-y-1">
                        {googleData ? (
                            <>
                                {renderComparisonRow("Name", contact.name, googleData.name)}
                                {renderComparisonRow("Email", contact.email, googleData.email)}
                                {renderComparisonRow("Phone", contact.phone, googleData.phone)}
                            </>
                        ) : (
                            <div className="py-8 text-center text-sm text-form-muted">
                                {loading ? (
                                    <span>Searching Google…</span>
                                ) : searchQuery ? (
                                    <div className="flex flex-col items-center gap-2">
                                        <span>No matching contact found in Google.</span>
                                        <FormButton size="sm" variant="secondary" onClick={() => handleAction('use_local')}>
                                            Create new contact
                                        </FormButton>
                                    </div>
                                ) : (
                                    <span>Enter a name, email or phone to search.</span>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Search Area */}
                {step === 'search' && (
                    <div className="rounded-lg bg-form-soft p-4">
                        <h3 className="mb-2 text-sm font-semibold text-form-ink">Search Google contacts</h3>
                        <div className="mb-4 flex gap-2">
                            <Input
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                placeholder="Search by phone, email or name…"
                            />
                            <FormButton
                                variant="primary"
                                aria-label="Search"
                                onClick={() => handleSearch(searchQuery, false, { phoneFallback: false })}
                                disabled={loading}
                                loading={loading}
                                icon={<Search aria-hidden="true" />}
                            />
                        </div>
                        <div className="max-h-[200px] space-y-2 overflow-y-auto">
                            {searchResults.map((res: any) => (
                                <div key={res.resourceName} className="flex cursor-pointer items-center justify-between rounded-lg bg-form-surface p-3 hover:bg-form-soft-hover"
                                    onClick={() => { setGoogleData(res); setStep('view'); }}>
                                    <div>
                                        <div className="font-medium text-form-ink">{res.name}</div>
                                        <div className="text-xs text-form-muted">
                                            {[res.phone, res.email].filter(Boolean).join(" · ")}
                                        </div>
                                    </div>
                                    <FormButton size="sm" variant="secondary">Select</FormButton>
                                </div>
                            ))}
                            {searchResults.length === 0 && !loading && (
                                <p className="py-2 text-center text-sm text-form-muted">No results found.</p>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </FormDialog>

        <FormDialog
            open={confirmUnlink}
            onOpenChange={setConfirmUnlink}
            title="Unlink from Google?"
            description="The contact stays in both places but stops syncing."
            actions={
                <>
                    <FormButton variant="secondary" onClick={() => setConfirmUnlink(false)}>Cancel</FormButton>
                    <FormButton variant="danger" disabled={resolving} loading={resolving} onClick={async () => {
                        await handleAction('unlink');
                        setConfirmUnlink(false);
                    }}>Unlink</FormButton>
                </>
            }
        />
        </>
    );
}
