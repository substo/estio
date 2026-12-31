"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import { formButtonClass } from "@/components/form/button";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { answerLimit, type AnswerCollection } from "@/lib/conversations/customer-answers";
import { getCustomerAnswers, saveCustomerAnswers } from "./customer-answer-actions";

const empty = { topic: "", text: "" };
const secondary = formButtonClass({ variant: "secondary" });
type Saved = NonNullable<Awaited<ReturnType<typeof getCustomerAnswers>>>;

export function CustomerAnswerSettings({ locationId }: { locationId: string }) {
    const { sessionId, actor } = useAuth();
    const [open, setOpen] = useState(false);
    if (!sessionId || actor) return null;
    return <details className="min-w-0 px-1" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer py-2 text-sm font-medium text-form-body">Customer answers</summary>
        {open && <Editor key={JSON.stringify([locationId, sessionId])} locationId={locationId} sessionId={sessionId} />}
    </details>;
}

function Editor({ locationId, sessionId }: { locationId: string; sessionId: string }) {
    const [saved, setSaved] = useState<Saved | null>(null);
    const [entries, setEntries] = useState([empty]);
    const [date, setDate] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    function show(result: Saved) {
        setSaved(result);
        setEntries(result.collection?.entries ?? [empty]);
        setDate(result.collection?.expiresAt.slice(0, 10) ?? "");
    }

    useEffect(() => {
        let cancelled = false;
        void getCustomerAnswers(locationId, sessionId).catch(() => null).then(result => {
            if (cancelled) return;
            if (result) show(result);
            else setError("Could not load customer answers. Check your access and reopen this panel.");
        });
        return () => { cancelled = true; };
    }, [locationId, sessionId]);

    async function save(collection: AnswerCollection | null) {
        if (!saved || busy) return;
        setBusy(true);
        setError("");
        try {
            const result = await saveCustomerAnswers(locationId, sessionId, saved.version,
                collection ? { action: "approve", collection } : { action: "revoke" });
            if (result.version === undefined) setError(result.error);
            else show({ version: result.version, collection });
        } catch {
            setError("Could not confirm the change. Reopen this panel to check.");
        } finally { setBusy(false); }
    }

    if (!saved) return error ? <p role="alert">{error}</p> : <p role="status">Loading customer answers…</p>;
    const active = saved.collection && Date.parse(saved.collection.expiresAt) > Date.now();
    const complete = date && entries.every(row => row.text.trim() && row.topic.trim());
    return <div className="grid min-w-0 gap-3 py-2 text-sm">
        <p role="status">{active ? `Approved version ${saved.version} expires on ${saved.collection?.expiresAt.slice(0, 10)} at 00:00 UTC.`
            : saved.collection ? "Approval expired. Review all answers before approving again." : "Customer answers are off."}</p>
        <p>Staff can copy approved answers from Next steps. Keep private details out. Approval replaces the whole collection.</p>
        {entries.map((row, i) => <fieldset key={i} className="grid min-w-0 gap-2 rounded-lg border p-3" disabled={busy}>
            <label className="grid min-w-0 gap-1">Topic {i + 1}
                <input className="fm-field min-w-0" maxLength={100} value={row.topic}
                    onChange={event => setEntries(entries.map((item, index) => i === index ? { ...item, topic: event.target.value } : item))} />
            </label>
            <label className="grid min-w-0 gap-1">Customer answer {i + 1}
                <textarea className="fm-field min-w-0" rows={3} maxLength={2000} value={row.text}
                    onChange={event => setEntries(entries.map((item, index) => i === index ? { ...item, text: event.target.value } : item))} />
            </label>
            {entries.length > 1 && <button type="button" className="justify-self-start underline"
                onClick={() => setEntries(entries.filter((_, index) => index !== i))}>Remove answer {i + 1}</button>}
        </fieldset>)}
        {entries.length < answerLimit && <div><button type="button" className={secondary} disabled={busy}
            onClick={() => setEntries([...entries, empty])}>Add answer</button></div>}
        <label className="grid min-w-0 gap-1">Expiry date (00:00 UTC)
            <input className="fm-field min-w-0" type="date" disabled={busy} value={date} onChange={event => setDate(event.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2">
            <button type="button" className={formButtonClass()} disabled={!complete || busy}
                onClick={() => save({ entries: entries.map(row => ({ topic: row.topic.trim(), text: row.text.trim() })), expiresAt: date + "T00:00:00.000Z" })}>
                {busy ? "Saving…" : "Approve for customers"}
            </button>
            {saved.collection && <AlertDialog>
                <AlertDialogTrigger asChild><button type="button" className={secondary} disabled={busy}>Revoke approval</button></AlertDialogTrigger>
                <AlertDialogContent>
                    <AlertDialogTitle>Revoke all customer answers?</AlertDialogTitle>
                    <AlertDialogDescription>This removes the collection from Next steps and clears this editor. Saved audit records stay available.</AlertDialogDescription>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={() => save(null)}>Revoke all answers</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>}
        </div>
    </div>;
}
