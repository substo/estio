'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { openOrStartConversationForContact, searchContactsAction } from '../../contacts/actions';
import { fetchConversations } from '../actions';

type Page = Awaited<ReturnType<typeof fetchConversations>>;
type Contacts = Awaited<ReturnType<typeof searchContactsAction>>;

export function SubstoConversationDialog({ locationId, scope, onClose, onSelect }: {
    locationId: string;
    scope: 'my' | 'location';
    onClose: () => void;
    onSelect: (conversation: Page['conversations'][number], view: 'active' | 'archived', page: Page) => void;
}) {
    const input = useRef<HTMLInputElement>(null);
    const opener = useRef<HTMLElement | null>(null);
    const [query, setQuery] = useState('');
    const [contacts, setContacts] = useState<Contacts | null>(null);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [opening, setOpening] = useState(false);
    const pending = useRef(false);
    const mounted = useRef(false);
    useLayoutEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    useEffect(() => {
        if (query.trim().length < 2) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            try {
                const results = await searchContactsAction(query.trim(), scope, locationId);
                if (!cancelled) setContacts(results);
            } catch {
                if (!cancelled) setError('Could not search contacts.');
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [query, scope, locationId, retry]);

    async function select(contactId: string) {
        if (pending.current) return;
        pending.current = true;
        setOpening(true);
        setError('');
        try {
            const result = await openOrStartConversationForContact(contactId, { locationId, scope });
            if (!mounted.current) return;
            if (!result.success || !result.conversationId) {
                setError(result.error === 'Contact has no phone number or email address'
                    ? 'This contact needs a phone number or email address.'
                    : result.error === 'Conversation is in Trash'
                        ? 'Restore this conversation from Trash first.'
                        : 'Could not open this contact. Search again or choose another contact.');
                return;
            }
            const view = result.archived ? 'archived' : 'active';
            const page = await fetchConversations(view, result.conversationId, { scope });
            if (!mounted.current) return;
            const row = page.conversations.find(item => item.id === result.conversationId
                && item.contactId === contactId && item.locationId === locationId);
            if (!row) {
                setError('This conversation is unavailable. Try again or choose another contact.');
                return;
            }
            onSelect(row, view, page);
            onClose();
        } catch {
            if (mounted.current) setError('Could not open the conversation. Try again.');
        } finally {
            pending.current = false;
            if (mounted.current) setOpening(false);
        }
    }

    return (
        <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
            <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] grid-cols-1 overflow-y-auto"
                onOpenAutoFocus={event => {
                    event.preventDefault();
                    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
                    input.current?.focus();
                }}
                onCloseAutoFocus={event => {
                    event.preventDefault();
                    opener.current?.focus();
                }}>
                <DialogHeader>
                    <DialogTitle>New conversation</DialogTitle>
                    <DialogDescription>Choose an existing contact. You can paste an enquiry in an empty chat. No message will be sent.</DialogDescription>
                </DialogHeader>
                <label className="grid gap-2 text-sm font-medium">
                    Search contacts
                    <Input ref={input} value={query} readOnly={opening} placeholder="Name, phone or email"
                        onChange={event => {
                            setQuery(event.target.value);
                            setContacts(null);
                            setError('');
                        }} />
                </label>
                {error && <p role="alert" className="text-sm text-form-danger">{error}</p>}
                {error && !contacts && <button type="button" className="underline" onClick={() => {
                    setError('');
                    setRetry(value => value + 1);
                    input.current?.focus();
                }}>Retry search</button>}
                <p role="status" className="text-sm text-muted-foreground">
                    {opening ? 'Opening conversation…' : error ? '' : query.trim().length < 2
                        ? 'Enter at least two characters.' : !contacts ? 'Searching…'
                        : !contacts.length ? 'No matching contacts. Try another name, phone or email. Ask a Brand admin to add or assign the contact if needed.'
                        : contacts.length === 1 ? '1 contact' : contacts.length + ' contacts'}
                </p>
                {!!contacts?.length && <ul className="divide-y">
                    {contacts.map(contact => (
                        <li key={contact.id}>
                            <button type="button" aria-disabled={opening} onClick={() => void select(contact.id)}
                                className="grid w-full gap-1 rounded-md p-3 text-left text-sm [overflow-wrap:anywhere] hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                                <span className="font-medium">{contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Unnamed contact'}</span>
                                <span className="text-muted-foreground">{[contact.phone, contact.email].filter(Boolean).join(' · ') || 'No phone or email'}</span>
                            </button>
                        </li>
                    ))}
                </ul>}
            </DialogContent>
        </Dialog>
    );
}
