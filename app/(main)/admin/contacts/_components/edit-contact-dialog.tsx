'use client';

import { useCrmRealm } from '../../_components/crm-realm';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useState, useEffect, useRef } from 'react';
import { Pencil, Trash, RefreshCw, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { previewLeadAction } from '@/app/(main)/settings/crm/actions';
import { CrmMergeDialog } from './crm-merge-dialog';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { updateContactAction } from '../actions';
import { useToast } from '@/components/ui/use-toast';
import { getContactHistory } from '../fetch-helpers';
import { HistoryTab } from './history-tab';
import { DeleteContactDialog } from './delete-contact-dialog';

import { formTabTriggerClass } from '@/components/form';
import { ContactForm, type ContactData, type ContactIdentityPatch } from './contact-form';
import { CONTACT_TYPE_CONFIG, DEFAULT_CONTACT_TYPE, isKnownContactType, type ContactType } from './contact-types';
import { MergeContactDialog } from './merge-contact-dialog';

const ContactTaskManager = dynamic(
    () => import('@/components/tasks/contact-task-manager').then((mod) => mod.ContactTaskManager),
    {
        loading: () => <div className="fm-panel h-24 animate-pulse" aria-hidden="true" />,
    }
);

const ContactViewingManager = dynamic(
    () => import('@/components/tasks/contact-viewing-manager').then((mod) => mod.ContactViewingManager),
    {
        loading: () => <div className="fm-panel h-24 animate-pulse" aria-hidden="true" />,
    }
);

export function EditContactForm({ contact, onSuccess, onDelete, onContactSaved, onMergeSuccess, leadSources, initialMode = 'edit', isOutlookConnected = false, isGoogleConnected = false, isGhlConnected = false, skipRouterRefresh = false, onShellReady }: { contact: ContactData; onSuccess?: () => void; onDelete?: () => void; onContactSaved?: (patch: ContactIdentityPatch) => void; onMergeSuccess?: (targetContactId: string, targetConversationId?: string | null) => void; leadSources: string[]; initialMode?: 'view' | 'edit' | 'create'; isOutlookConnected?: boolean; isGoogleConnected?: boolean; isGhlConnected?: boolean; skipRouterRefresh?: boolean; onShellReady?: () => void }) {
    const { toast } = useToast();
    const [activeTab, setActiveTab] = useState('details');
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [history, setHistory] = useState<any[]>([]);

    // CRM Pull State
    const [pullModalOpen, setPullModalOpen] = useState(false);
    const [crmLeadId, setCrmLeadId] = useState('');
    const [isPulling, setIsPulling] = useState(false);
    const [mergeModalOpen, setMergeModalOpen] = useState(false);
    const [remoteData, setRemoteData] = useState<any>(null);
    const [mergeContactDialogOpen, setMergeContactDialogOpen] = useState(false);
    const [deleteContactDialogOpen, setDeleteContactDialogOpen] = useState(false);

    useEffect(() => {
        setActiveTab('details');
        setHistory([]);
        setLoadingHistory(false);
    }, [contact.id]);

    useEffect(() => {
        if (activeTab !== 'history') return;
        let cancelled = false;

        const fetchHistory = async () => {
            setLoadingHistory(true);
            try {
                const hist = await getContactHistory(contact.id);
                if (!cancelled) {
                    setHistory(hist);
                }
            } catch (e) {
                console.error("Error fetching contact history", e);
            } finally {
                if (!cancelled) {
                    setLoadingHistory(false);
                }
            }
        };

        void fetchHistory();

        return () => {
            cancelled = true;
        };
    }, [activeTab, contact.id]);

    const handlePullFromCrm = async () => {
        if (!crmLeadId) {
            toast({ title: "Lead ID needed", description: "Enter the lead ID from the old CRM.", variant: "destructive" });
            return;
        }
        setIsPulling(true);
        try {
            const result = await previewLeadAction(crmLeadId);
            if (result.success) {
                setRemoteData(result.data?.data);
                setPullModalOpen(false); // Close ID input dialog
                setMergeModalOpen(true); // Open Merge Dialog
                setCrmLeadId('');
            } else {
                toast({ title: "Error", description: result.error || "Failed to pull lead", variant: "destructive" });
            }
        } catch (e) {
            toast({ title: "Error", description: "An unexpected error occurred", variant: "destructive" });
        } finally {
            setIsPulling(false);
        }
    };

    const handleMergeConfirm = async (mergedData: any) => {
        setMergeModalOpen(false);
        toast({ title: "Updating contact…", description: "Saving the merged data." });

        try {
            const res = await updateContactAction(contact.id, mergedData);
            if (res.success) {
                onContactSaved?.({
                    id: contact.id,
                    name: mergedData?.name ?? contact.name ?? null,
                    email: mergedData?.email ?? contact.email ?? null,
                    phone: mergedData?.phone ?? contact.phone ?? null,
                    firstName: mergedData?.firstName ?? contact.firstName ?? null,
                    lastName: mergedData?.lastName ?? contact.lastName ?? null,
                    preferredLang: mergedData?.preferredLang ?? contact.preferredLang ?? null,
                });
                toast({ title: "Success", description: "Contact updated successfully" });
                if (onSuccess) onSuccess(); // Refresh data
            } else {
                toast({ title: "Error", description: res.error || "Update failed", variant: "destructive" });
            }
        } catch (e) {
            toast({ title: "Error", description: "Server error during update", variant: "destructive" });
        }
    };


    const contactType = isKnownContactType(contact.contactType)
        ? (contact.contactType as ContactType)
        : DEFAULT_CONTACT_TYPE;
    const contactConfig = CONTACT_TYPE_CONFIG[contactType];
    // Show Viewings only if 'properties' tab is enabled (implies property interest/seeker)
    const realm = useCrmRealm();
    const showViewings = realm === "estio" && contactConfig.visibleTabs.includes('properties');

    return (
        <>
            <ContactForm
                initialMode={initialMode}
                contact={contact}
                locationId={contact.locationId}
                onSuccess={onSuccess}
                onContactSaved={onContactSaved}
                leadSources={leadSources}
                isOutlookConnected={isOutlookConnected}
                skipRouterRefresh={skipRouterRefresh}
                onTabChange={setActiveTab}
                onShellReady={onShellReady}
                additionalTabCount={showViewings ? 3 : 2}
                additionalTabs={
                    <>
                        {showViewings ? <TabsTrigger value="viewings" className={formTabTriggerClass}>Viewings</TabsTrigger> : null}
                        <TabsTrigger value="tasks" className={formTabTriggerClass}>Tasks</TabsTrigger>
                        <TabsTrigger value="history" className={formTabTriggerClass}>History</TabsTrigger>
                    </>
                }
                additionalTabContent={(isEditing) => (
                    <>
                        {showViewings ? (
                            <TabsContent value="viewings" className="space-y-4 pt-4">
                                <ContactViewingManager
                                    contactId={contact.id}
                                    locationId={contact.locationId}
                                    isEditing={isEditing}
                                />
                            </TabsContent>
                        ) : null}

                        <TabsContent value="tasks" className="space-y-4 pt-4">
                            <div className="space-y-4">
                                <h3 className="font-semibold">Tasks</h3>
                                <ContactTaskManager contactId={contact.id} compact={!isEditing} />
                            </div>
                        </TabsContent>

                        <TabsContent value="history" className="space-y-4 pt-4">
                            <div className="space-y-4">
                                <h3 className="font-semibold">Audit History</h3>
                                <HistoryTab history={history} loading={loadingHistory} contact={contact} />
                            </div>
                        </TabsContent>
                    </>
                )}
                editActionsMenuItems={
                    <>
                        <DropdownMenuItem onSelect={() => setPullModalOpen(true)}>
                            <UploadCloud className="mr-2 h-4 w-4" />
                            Pull from old CRM
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setMergeContactDialogOpen(true)}>
                            Merge with another contact
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setDeleteContactDialogOpen(true)}
                        >
                            <Trash className="mr-2 h-4 w-4" />
                            Delete contact
                        </DropdownMenuItem>
                    </>
                }
            />

            <Dialog open={pullModalOpen} onOpenChange={setPullModalOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Pull from the old CRM</DialogTitle>
                        <DialogDescription>
                            Enter the lead ID from the old CRM. You can review the changes before this contact is updated.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label htmlFor="crm-lead-id">Old CRM lead ID</Label>
                            <Input
                                id="crm-lead-id"
                                value={crmLeadId}
                                onChange={(e) => setCrmLeadId(e.target.value)}
                                placeholder="e.g. 12345"
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setPullModalOpen(false)}>Cancel</Button>
                        <Button onClick={handlePullFromCrm} disabled={isPulling}>
                            {isPulling && <RefreshCw className="mr-2 h-4 w-4 animate-spin" />}
                            {isPulling ? 'Pulling…' : 'Pull data'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <MergeContactDialog
                sourceContactId={contact.id}
                sourceName={contact.name || contact.phone || 'Unknown'}
                open={mergeContactDialogOpen}
                onOpenChange={setMergeContactDialogOpen}
                onMergeSuccess={onMergeSuccess}
            />

            <DeleteContactDialog
                contact={contact}
                onSuccess={onSuccess}
                onDelete={onDelete}
                isGoogleConnected={isGoogleConnected}
                isGhlConnected={isGhlConnected}
                open={deleteContactDialogOpen}
                onOpenChange={setDeleteContactDialogOpen}
            />

            {/* Merge Dialog */}
            {
                mergeModalOpen && remoteData && (
                    <CrmMergeDialog
                        open={mergeModalOpen}
                        onOpenChange={setMergeModalOpen}
                        localContact={contact}
                        remoteData={remoteData}
                        duplicateOf={null}
                        onConfirm={(data) => handleMergeConfirm(data)}
                    />
                )
            }
        </>
    );
}

export function EditContactDialog({ contact, leadSources = [], trigger, isOutlookConnected = false, isGoogleConnected = false, isGhlConnected = false, onContactSaved, onMergeSuccess, skipRouterRefresh = false }: { contact: ContactData; leadSources?: string[]; trigger?: React.ReactNode; isOutlookConnected?: boolean; isGoogleConnected?: boolean; isGhlConnected?: boolean; onContactSaved?: (patch: ContactIdentityPatch) => void; onMergeSuccess?: (targetContactId: string, targetConversationId?: string | null) => void; skipRouterRefresh?: boolean }) {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const openedAtRef = useRef<number | null>(null);
    const normalizedContact: ContactData = {
        ...contact,
        leadOtherDetails: contact.leadOtherDetails ?? contact.notes ?? undefined,
    };

    const handleOpenChange = (nextOpen: boolean) => {
        if (nextOpen) {
            openedAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
        } else {
            openedAtRef.current = null;
        }
        setOpen(nextOpen);
    };

    const handleMergeSuccess = (targetContactId: string, targetConversationId?: string | null) => {
        if (onMergeSuccess) {
            onMergeSuccess(targetContactId, targetConversationId);
            return;
        }

        setOpen(false);
        router.push(`/admin/contacts/${encodeURIComponent(targetContactId)}/view`);
        router.refresh();
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                {trigger ? (
                    <span data-contact-edit-trigger="true">
                        {trigger}
                    </span>
                ) : (
                    <Button variant="ghost" size="icon" className="h-8 w-8" data-contact-edit-trigger="true">
                        <Pencil className="h-4 w-4" />
                        <span className="sr-only">Edit</span>
                    </Button>
                )}
            </DialogTrigger>
            <DialogContent
                className="flex max-h-[calc(100dvh-1rem)] min-h-0 w-[calc(100vw-1rem)] flex-col overflow-hidden p-4 sm:max-h-[90vh] sm:max-w-[700px] sm:p-6"
                data-contact-edit-dialog="true"
                data-contact-edit-shell-ready="true"
            >
                <DialogHeader className="shrink-0 pr-8">
                    <DialogTitle>Edit contact</DialogTitle>
                    <DialogDescription>
                        Change the details, then save.
                    </DialogDescription>
                </DialogHeader>
                <EditContactForm
                    contact={normalizedContact}
                    onSuccess={() => setOpen(false)}
                    onContactSaved={onContactSaved}
                    onMergeSuccess={handleMergeSuccess}
                    leadSources={leadSources || []}
                    isOutlookConnected={isOutlookConnected}
                    isGoogleConnected={isGoogleConnected}
                    isGhlConnected={isGhlConnected}
                    skipRouterRefresh={skipRouterRefresh}
                    onShellReady={() => {
                        const startedAt = openedAtRef.current;
                        if (startedAt === null) return;
                        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
                        console.log("[perf:conversations.client_metric]", JSON.stringify({
                            kind: "contact_edit_open_ms",
                            value_ms: Math.max(0, Math.round(elapsed)),
                            contactId: normalizedContact.id,
                            cache_hit: true,
                            ts: new Date().toISOString(),
                        }));
                        openedAtRef.current = null;
                    }}
                />
            </DialogContent>
        </Dialog>
    );
}
