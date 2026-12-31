"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { notifyTasksMutated } from "@/components/tasks/task-list-events";
import { buildTaskReminderDeepLink } from "@/lib/tasks/reminder-links";
import { formatDateTimeLocalValue } from "@/lib/tasks/datetime-local";
import { outreachDecision } from "@/lib/conversations/outreach";
import { useCrmRealm } from "../../_components/crm-realm";
import { createReviewedConversationTask, reviewConversationTask } from "../../tasks/actions";
import { getConversationStarter, type StarterRequest } from "../starter-actions";
import { taskProposal } from "./inbound-next-step";

type Props = {
    target: StarterRequest & { latestMessageId: string };
    body: string;
    contactName?: string;
};
type Saved = { taskId: string; reminders: number; sync: number };

function suggestedTitle(skill: unknown, body: string, blocked: boolean) {
    const hold = outreachDecision(body);
    if (blocked || hold.broad || hold.review || hold.channels.length || hold.quoteDeclined) {
        return "Review contact restrictions and any support request";
    }
    switch (skill) {
        case "viewing_management":
        case "lead_intake_booking": return "Check property access and availability";
        case "appointment": return "Check availability and time zone";
        case "quote": return "Check the scope and prepare a quote";
        case "support":
        case "product_help": return "Investigate the support request";
        case "cancellation": return "Check the requested change";
        default: return "Review the customer request";
    }
}

export function ConversationTaskReview({ target, body, contactName }: Props) {
    const realm = useCrmRealm();
    const { accountId, locationId, conversationId, contactId, latestMessageId } = target;
    const source = { accountId, locationId, conversationId, contactId, latestMessageId, body };
    const [saved, setSaved] = useState<Saved | null>(null);
    const [open, setOpen] = useState(false);
    const [revision, setRevision] = useState("");
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [owner, setOwner] = useState<"me" | "unassigned">("me");
    const [due, setDue] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const operation = useRef(0);
    const trigger = useRef<HTMLButtonElement>(null);
    const status = useRef<HTMLSpanElement>(null);
    const titleInput = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => () => { operation.current++; }, []);
    useLayoutEffect(() => { if (revision) titleInput.current?.focus(); }, [revision]);

    // Reopen a committed receipt even after a lost response. Opening the editor rechecks access.
    useEffect(() => {
        const token = operation.current;
        void reviewConversationTask({ accountId, locationId, conversationId, contactId, latestMessageId, body })
            .then(result => {
                if (operation.current === token && result.success && result.taskId) setSaved(result);
            }, () => { /* The editor retries this read and reports a failure there. */ });
    }, [accountId, locationId, conversationId, contactId, latestMessageId, body]);

    function close() {
        operation.current++;
        setRevision("");
        setBusy(false);
        setError("");
        setOpen(false);
    }

    function finish(result: Saved) {
        setSaved(result);
        close();
        notifyTasksMutated();
    }

    async function start() {
        const token = ++operation.current;
        setOpen(true);
        setBusy(true);
        try {
            const review = await reviewConversationTask(source);
            if (operation.current !== token) return;
            if (!review.success) return setError(review.error);
            if (review.taskId) return finish(review);
            const starter = await getConversationStarter(target);
            if (operation.current !== token) return;
            if (!starter?.brief) return setError("Reopen the conversation to check the latest request.");
            setTitle(suggestedTitle("skillId" in starter ? starter.skillId : null, body, !!starter.blocked));
            // Limit the suggestion to the current request. Drop common quoted email and signature blocks.
            const request = taskProposal(body).description.split(/\r?\n(?:>|-- |On .+ wrote:|From:|-----Original Message-----)/i)[0].trim();
            setDescription(request.length <= 800 && !/<[^>]+>/.test(request) ? request : "");
            setOwner("me");
            setDue("");
            setRevision(review.reviewId);
        } catch {
            if (operation.current === token) setError("Could not check the conversation. Close and reopen the review.");
        } finally {
            if (operation.current === token) setBusy(false);
        }
    }

    async function confirm() {
        if (busy || !revision || !title.trim()) return;
        if (due && formatDateTimeLocalValue(due) !== due) return setError("Choose a valid local date and time.");
        const token = ++operation.current;
        setBusy(true);
        setError("");
        const fields = { ...source, title: title.trim(), description: description.trim() || undefined,
            owner, dueAt: due ? new Date(due).toISOString() : undefined };
        try {
            const bound = await reviewConversationTask({ ...fields, reviewId: revision });
            if (operation.current !== token) return;
            if (!bound.success) return setError(bound.error);
            if (bound.taskId) return finish(bound);
            const result = await createReviewedConversationTask({ ...fields, reviewId: bound.reviewId });
            if (operation.current !== token) return;
            if (!result.success) return setError(result.error);
            finish(result);
        } catch {
            if (operation.current === token) setError("Could not confirm the save. Try again to check for an existing task.");
        } finally {
            if (operation.current === token) setBusy(false);
        }
    }

    return <>
        {saved ? <span role="status" tabIndex={-1} ref={status} className="min-w-0">
            <strong>Task saved</strong> · <a className="underline" target="_blank" rel="noopener noreferrer"
                href={buildTaskReminderDeepLink({ taskId: saved.taskId, conversationId })}>Open task</a>
            <span className="block text-muted-foreground">Queued at creation · {saved.reminders} reminder {saved.reminders === 1 ? "job" : "jobs"}
                {" · "}{saved.sync} sync {saved.sync === 1 ? "job" : "jobs"}</span>
        </span> : <Button ref={trigger} type="button" variant="ghost" size="sm" onClick={start}>Review task</Button>}
        <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
            <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]"
                onCloseAutoFocus={event => { event.preventDefault(); (status.current ?? trigger.current)?.focus(); }}>
                <DialogTitle>Review task</DialogTitle>
                <DialogDescription>Save an internal task for {contactName || "this contact"}. This will not send a reply.</DialogDescription>
                {revision && <>
                    <label className="grid gap-1 text-sm">Task title
                        <Input ref={titleInput} maxLength={200} disabled={busy} value={title} onChange={event => setTitle(event.target.value)} />
                    </label>
                    <label className="grid gap-1 text-sm">Task description
                        <Textarea rows={4} maxLength={8000} disabled={busy} value={description}
                            placeholder="Add only the details needed for this task." onChange={event => setDescription(event.target.value)} />
                    </label>
                    <label className="grid gap-1 text-sm">Owner
                        <select className="h-10 rounded-md border bg-background px-3" disabled={busy} value={owner}
                            onChange={event => setOwner(event.target.value === "me" ? "me" : "unassigned")}>
                            <option value="me">Me</option>
                            <option value="unassigned">Unassigned</option>
                        </select>
                    </label>
                    <label className="grid min-w-0 gap-1 text-sm">Due date and time (optional, local time)
                        <Input className="min-w-0" type="datetime-local" disabled={busy} value={due} onChange={event => setDue(event.target.value)} />
                    </label>
                    <p className="text-sm text-muted-foreground">
                        {owner === "me" ? "A due date uses your reminder settings." : "Unassigned tasks have no reminders."}
                        {" "}Connected Google Tasks may receive the task.
                        {realm === "estio" && " A connected GoHighLevel account may also receive the contact and task."}
                    </p>
                    <Button type="button" disabled={busy || !title.trim()} onClick={confirm}>{busy ? "Saving…" : "Create task"}</Button>
                </>}
                {!revision && busy && <p role="status">Checking the latest request…</p>}
                {error && <p role="alert">{error}</p>}
            </DialogContent>
        </Dialog>
    </>;
}
