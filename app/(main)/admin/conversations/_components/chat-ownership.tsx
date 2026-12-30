import { useState } from "react";
import { AlarmClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Conversation } from "@/lib/ghl/conversations";
import { readSnoozes, saveSnoozes, snoozeKey } from "@/lib/conversations/attention-snooze";
import { fetchChatOwnership, transferChatOwnership } from "../attention-actions";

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
        const person = details?.choices.find(p => p.id === next);
        if (!details || !person || !window.confirm(`Transfer ${conversation.contactName || "this contact"} and all their chats to ${person.label}?`)) return;
        setBusy(true);
        try {
            await transferChatOwnership({ ...target, owner: details.owner, next });
            window.location.reload();
        } catch {
            await load();
            setError("Transfer could not be confirmed. Check the current owner before retrying.");
        }
    }

    return <Dialog open={open} onOpenChange={value => { setOpen(value); if (value) void load(); }}>
        <DialogTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled={busy}
                aria-label="Owner and snooze" title="Owner and snooze"><AlarmClock className="size-4" /></Button>
        </DialogTrigger>
        <DialogContent className="max-w-sm">
            <DialogHeader>
                <DialogTitle>Owner and snooze</DialogTitle>
                <DialogDescription>Ownership applies to all chats for this contact.</DialogDescription>
            </DialogHeader>
            {busy && <p role="status">Working…</p>}
            {error && <p role="alert">{error}</p>}
            {details && <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
                <p className="break-words">Owner · {details.label}</p>
                {!!details.choices.length && <div className="flex gap-2">
                    <select className="min-w-0 flex-1 rounded border bg-form-surface" aria-label="New owner" value={next} onChange={event => setNext(event.target.value)}>
                        <option value="">Select owner</option>
                        {details.choices.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                    <Button disabled={!next} onClick={transfer}>Transfer</Button>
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
