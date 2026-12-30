import { useState } from "react";
import { AlarmClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Conversation } from "@/lib/ghl/conversations";
import { readSnoozes, saveSnoozes, snoozeKey } from "@/lib/conversations/attention-snooze";
import { fetchChatOwnership, transferChatOwnership } from "../attention-actions";

function focusAlert(node: HTMLParagraphElement | null) {
    node?.focus();
}

export function ChatOwnership({ accountId, conversation }: { accountId: string; conversation: Conversation }) {
    const { id, contactId, locationId } = conversation;
    const target = { accountId, locationId, id, contactId };
    const key = snoozeKey(accountId, locationId);
    const [open, setOpen] = useState(false);
    const [details, setDetails] = useState<Awaited<ReturnType<typeof fetchChatOwnership>>>();
    const [until, setUntil] = useState<number>();
    const [next, setNext] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const person = details?.choices.find(p => p.id === next);
    const transferring = busy && !!details;

    async function load() {
        setDetails(undefined);
        setError("");
        setNext("");
        setBusy(true);
        try {
            const result = await fetchChatOwnership(target);
            setDetails(result);
            const saved = readSnoozes(key).find(s => s.id === id);
            setUntil(saved?.inbound === result.inbound ? saved.until : undefined);
            return result;
        } catch { setError("Could not load this chat. Close and try again."); }
        finally { setBusy(false); }
    }

    function snooze(days: number) {
        if (!details) return;
        const date = new Date();
        date.setDate(date.getDate() + days);
        date.setHours(9, 0, 0, 0);
        const entries = readSnoozes(key).filter(s => s.id !== id);
        if (days) entries.push({ id, until: date.getTime(), inbound: details.inbound });
        try {
            saveSnoozes(key, entries);
            setUntil(days ? date.getTime() : undefined);
            setError("");
        } catch { setError("Could not save. Check browser storage or remove another snooze."); }
    }

    async function transfer() {
        if (busy || !details || !person) return;
        setError("");
        setBusy(true);
        try {
            await transferChatOwnership({ ...target, owner: details.owner, next });
            window.location.reload();
        } catch {
            const current = await load();
            if (current) setError(current.owner === next
                ? "The selected owner now has this contact. Reload the inbox after saving your drafts."
                : "Transfer could not be confirmed. Check the current owner before retrying.");
            else setError("Could not verify the transfer. Reopen this chat to check the owner before retrying.");
        }
    }

    return <Dialog open={open} onOpenChange={value => {
        if (transferring) return;
        setOpen(value);
        if (value) void load();
    }}>
        <DialogTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled={busy}
                aria-label="Owner and snooze" title="Owner and snooze"><AlarmClock className="size-4" /></Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] max-w-sm overflow-y-auto">
            <DialogHeader>
                <DialogTitle>Owner and snooze</DialogTitle>
                <DialogDescription>Ownership applies to all chats for this contact.</DialogDescription>
            </DialogHeader>
            {busy && <p role="status">{transferring ? "Transferring ownership…" : "Loading owner…"}</p>}
            {error && <p role="alert" tabIndex={-1} ref={focusAlert}>{error}</p>}
            {details && <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
                <p className="[overflow-wrap:anywhere]">Owner · {details.label}</p>
                {!!details.choices.length && <div className="flex gap-2">
                    <select className="min-w-0 flex-1 rounded border bg-form-surface" aria-label="New owner" value={next} onChange={event => setNext(event.target.value)}>
                        <option value="">Select owner</option>
                        {details.choices.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                    <AlertDialog>
                        <AlertDialogTrigger asChild>
                            <Button type="button" disabled={!person}>Transfer</Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="max-h-[90dvh] max-w-sm overflow-y-auto">
                            <AlertDialogHeader>
                                <AlertDialogTitle>Transfer ownership?</AlertDialogTitle>
                                <AlertDialogDescription className="[overflow-wrap:anywhere]">
                                    Transfer {conversation.contactName || "this contact"} and all their chats to {person?.label}?
                                    The inbox will reload. You may lose unsaved drafts.
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction disabled={busy || !person} onClick={transfer}>
                                    Confirm transfer
                                </AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                </div>}
                <p className="border-t pt-3">Snooze for me on this browser until 9 am local time. New messages end the snooze.</p>
                <p role="status">{until ? "Snoozed until " + new Date(until).toLocaleString() : "Active"}</p>
                <div className="flex flex-wrap gap-2">
                    {until ? <Button onClick={() => snooze(0)}>Undo snooze</Button> : <>
                        <Button onClick={() => snooze(1)}>Tomorrow</Button>
                        <Button variant="outline" onClick={() => snooze(7)}>In a week</Button>
                    </>}
                </div>
            </fieldset>}
        </DialogContent>
    </Dialog>;
}
