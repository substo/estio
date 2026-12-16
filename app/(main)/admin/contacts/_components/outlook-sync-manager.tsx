"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { FormButton, FormDialog } from "@/components/form";
import { SyncNotice } from "./sync-notice";
import { Input } from "@/components/ui/input";
import { Loader2, Search, Mail, RefreshCw, Inbox, Send, Calendar, AlertTriangle, CheckCircle } from "lucide-react";
import { fetchOutlookEmailsForContactAction, syncOutlookEmailsAction, getOutlookStatusAction, OutlookEmail } from "../outlook-actions";
import { useToast } from "@/components/ui/use-toast";
import { formatDistanceToNow } from "date-fns";

interface OutlookSyncManagerProps {
    contactEmail: string;
    contactName: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

export function OutlookSyncManager({ contactEmail, contactName, open, onOpenChange }: OutlookSyncManagerProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const [emails, setEmails] = useState<OutlookEmail[]>([]);
    const [connectionStatus, setConnectionStatus] = useState<{ connected: boolean; method?: string; email?: string; lastSyncedAt?: Date }>({ connected: false });
    const [filter, setFilter] = useState<'all' | 'inbox' | 'sent'>('all');
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        console.log('[OutlookSyncManager] Effect Triggered', { open, contactEmail });
        if (open) {
            checkConnection();
            fetchEmails();
        }
        return () => console.log('[OutlookSyncManager] Unmounting or Dep Change');
    }, [open, contactEmail]);

    const checkConnection = async () => {
        const status = await getOutlookStatusAction();
        setConnectionStatus(status);
    };

    const fetchEmails = async () => {
        if (!contactEmail) return;

        setLoading(true);
        try {
            const result = await fetchOutlookEmailsForContactAction(contactEmail);
            if (result.success && result.data) {
                setEmails(result.data);
            } else {
                toast({ title: "Error", description: result.error || "Failed to fetch emails", variant: "destructive" });
            }
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const handleSync = async () => {
        setSyncing(true);
        try {
            // Pass contactEmail to trigger targeted search sync
            const result = await syncOutlookEmailsAction(contactEmail);
            if (result.success) {
                toast({ title: "Sync complete", description: `Synced ${result.count} emails` });
                await fetchEmails(); // Refresh the list
            } else {
                toast({ title: "Sync failed", description: result.error, variant: "destructive" });
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setSyncing(false);
        }
    };

    const filteredEmails = emails.filter(email => {
        const matchesFilter = filter === 'all' || email.folder === filter;
        const matchesSearch = !searchQuery ||
            email.subject.toLowerCase().includes(searchQuery.toLowerCase()) ||
            email.preview.toLowerCase().includes(searchQuery.toLowerCase());
        return matchesFilter && matchesSearch;
    });

    const getStatusBadge = () => {
        if (!connectionStatus.connected) {
            return (
                <SyncNotice tone="notice" title="Outlook not connected" icon={<AlertTriangle />}>
                    <Link href="/settings/integrations/microsoft" className="font-medium underline">
                        Connect Outlook
                    </Link>
                    <span> to sync emails.</span>
                </SyncNotice>
            );
        }
        return (
            <SyncNotice
                tone="synced"
                title="Connected"
                icon={<CheckCircle />}
                action={
                    <FormButton size="sm" variant="secondary" onClick={handleSync} disabled={syncing} loading={syncing} icon={<RefreshCw aria-hidden="true" />}>
                        Sync now
                    </FormButton>
                }
            >
                via {connectionStatus.method === 'puppeteer' ? 'Browser login' : 'OAuth'} ({connectionStatus.email})
                {connectionStatus.lastSyncedAt && (
                    <span className="mt-1 block text-xs">
                        Last synced: {formatDistanceToNow(new Date(connectionStatus.lastSyncedAt), { addSuffix: true })}
                    </span>
                )}
            </SyncNotice>
        );
    };

    const filterButton = (active: boolean) =>
        `flex items-center gap-1 px-3 py-1.5 text-sm ${active ? 'bg-form-accent text-form-on-accent' : 'bg-form-soft text-form-body hover:bg-form-soft-hover'}`;

    return (
        <FormDialog
            open={open}
            onOpenChange={onOpenChange}
            wide
            title={`Outlook emails · ${contactName}`}
            description={`View and sync emails with ${contactEmail}`}
            actions={<FormButton variant="secondary" onClick={() => onOpenChange(false)}>Close</FormButton>}
        >
            <div className="flex max-h-[60vh] flex-col gap-3 overflow-hidden">
                {getStatusBadge()}

                {/* Filter Bar */}
                <div className="flex items-center gap-2">
                    <div className="flex overflow-hidden rounded-lg">
                        <button type="button" onClick={() => setFilter('all')} className={filterButton(filter === 'all')}>
                            All ({emails.length})
                        </button>
                        <button type="button" onClick={() => setFilter('inbox')} className={filterButton(filter === 'inbox')}>
                            <Inbox className="h-3 w-3" /> Inbox ({emails.filter(e => e.folder === 'inbox').length})
                        </button>
                        <button type="button" onClick={() => setFilter('sent')} className={filterButton(filter === 'sent')}>
                            <Send className="h-3 w-3" /> Sent ({emails.filter(e => e.folder === 'sent').length})
                        </button>
                    </div>
                    <div className="flex-1">
                        <Input
                            placeholder="Search emails…"
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                            className="h-8"
                        />
                    </div>
                </div>

                {/* Email List */}
                <div className="flex-1 overflow-y-auto rounded-lg bg-form-surface">
                    {loading ? (
                        <div className="flex items-center justify-center py-12">
                            <Loader2 className="h-8 w-8 animate-spin text-form-muted" />
                        </div>
                    ) : filteredEmails.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 text-sm text-form-muted">
                            <Mail className="mb-2 h-12 w-12 opacity-50" />
                            <p>No emails found</p>
                            {connectionStatus.connected && (
                                <FormButton variant="link" onClick={handleSync} disabled={syncing}>
                                    Sync from Outlook
                                </FormButton>
                            )}
                        </div>
                    ) : (
                        <div>
                            {filteredEmails.map(email => (
                                <div
                                    key={email.id}
                                    className="cursor-pointer border-b border-form-line p-3 transition-colors last:border-0 hover:bg-form-soft"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                {email.folder === 'inbox' ? (
                                                    <Inbox className="h-4 w-4 flex-shrink-0 text-form-muted" />
                                                ) : (
                                                    <Send className="h-4 w-4 flex-shrink-0 text-form-muted" />
                                                )}
                                                <span className="truncate font-medium text-form-ink">{email.subject}</span>
                                            </div>
                                            <p className="mt-1 truncate text-sm text-form-muted">
                                                {email.preview}
                                            </p>
                                        </div>
                                        <div className="flex flex-shrink-0 items-center gap-1 text-xs text-form-muted">
                                            <Calendar className="h-3 w-3" />
                                            {formatDistanceToNow(new Date(email.date), { addSuffix: true })}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </FormDialog>
    );
}
