'use client';

import { useRouter } from 'next/navigation';
import { FormButton } from '@/components/form/button';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription
} from '@/components/ui/dialog';

import { EditContactForm } from './edit-contact-dialog';
import { useEffect, useRef, useState } from 'react';
import { getContactDetails } from '../actions';
import ContactView from './contact-view';

interface ContactModalProps {
    contactId: string;
    mode: 'view' | 'edit';
}

export default function ContactModal({ contactId, mode }: ContactModalProps) {
    const router = useRouter();
    const requestSeqRef = useRef(0);
    const [open, setOpen] = useState(true);
    const [data, setData] = useState<{
        contact: any,
        leadSources: string[],
        propertyMap?: Record<string, string>,
        userMap?: Record<string, string>,
        isOutlookConnected?: boolean,
        isGoogleConnected?: boolean,
        isGhlConnected?: boolean
        canManage: boolean
    } | null>(null);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const requestSeq = requestSeqRef.current + 1;
        requestSeqRef.current = requestSeq;
        let cancelled = false;

        const fetch = async () => {
            setLoading(true);
            setFailed(false);
            setData(null);
            try {
                const res = await getContactDetails(contactId);
                if (cancelled || requestSeqRef.current !== requestSeq) {
                    return;
                }
                if (res) {
                    setData(res);
                } else {
                    // Not found or not visible to this user: show it in the dialog, with a way out.
                    setFailed(true);
                }
            } catch (error) {
                if (cancelled || requestSeqRef.current !== requestSeq) {
                    return;
                }
                console.error("Failed to load contact details", error);
                setFailed(true);
            } finally {
                if (!cancelled && requestSeqRef.current === requestSeq) {
                    setLoading(false);
                }
            }
        };
        fetch();

        return () => {
            cancelled = true;
        };
    }, [contactId, attempt]);

    const handleOpenChange = (val: boolean) => {
        setOpen(val);
        if (!val) {
            router.back();
        }
    };

    const handleMergeSuccess = (targetContactId: string) => {
        setData(null);
        setLoading(true);
        router.replace(`/admin/contacts/${encodeURIComponent(targetContactId)}/view`);
        router.refresh();
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className={`${mode === 'edit' ? 'sm:max-w-[700px]' : 'sm:max-w-[1000px]'} flex max-h-[calc(100dvh-1rem)] min-h-0 w-[calc(100vw-1rem)] flex-col overflow-hidden p-4 sm:max-h-[85vh] sm:p-6`}>
                <DialogHeader className={mode === 'view' ? 'sr-only' : 'shrink-0 pr-8'}>
                    <DialogTitle>{mode === 'edit' ? 'Edit contact' : 'Contact details'}</DialogTitle>
                    <DialogDescription className={mode === 'view' ? undefined : undefined}>{mode === 'edit' ? 'Update the contact\'s details, then save.' : 'Details, tasks and history for this contact.'}</DialogDescription>
                </DialogHeader>

                {loading ? (
                    <div className="flex items-center justify-center gap-2 py-8 fm-meta" role="status">
                        <span className="fm-spinner" aria-hidden="true" />
                        Loading contact…
                    </div>
                ) : data ? (
                    <div className="pt-4 flex-1 min-h-0 flex flex-col">
                        {data.canManage ? <EditContactForm
                            key={`${data.contact.id}:${data.contact.contactType || 'unknown'}:${mode}`}
                            contact={data.contact}
                            leadSources={data.leadSources}
                            onSuccess={() => {
                                handleOpenChange(false);
                                router.refresh();
                            }}
                            initialMode={mode}
                            isOutlookConnected={data.isOutlookConnected}
                            isGoogleConnected={data.isGoogleConnected}
                            isGhlConnected={data.isGhlConnected}
                            onMergeSuccess={handleMergeSuccess}
                        /> : <ContactView
                            contact={data.contact}
                            propertyMap={data.propertyMap}
                            userMap={data.userMap}
                            variant="modal"
                            canManage={false}
                        />}
                    </div>
                ) : (
                    <div className="grid justify-items-center gap-3 py-8 text-center" role="alert">
                        <p className="fm-lead">{failed ? "This contact could not be opened. It may have been deleted, or you may not have access." : "No contact to show."}</p>
                        <div className="flex gap-2">
                            <FormButton variant="surface" onClick={() => setAttempt((n) => n + 1)}>Try again</FormButton>
                            <FormButton variant="primary" onClick={() => handleOpenChange(false)}>Close</FormButton>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
