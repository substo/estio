"use client";

import { useRef, useState } from "react";
import { createContactTask } from "../../tasks/actions";
import { notifyTasksMutated } from "@/components/tasks/task-list-events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { taskProposal } from "./inbound-next-step";

type Props = {
    conversationId: string;
    contactId: string;
    body: string;
    useDraft?: (text: string) => void;
    requestDraft?: () => Promise<string | null>;
};

export function InboundNextSteps({ conversationId, contactId, body, requestDraft, useDraft: insertReply }: Props) {
    const trigger = useRef<HTMLElement | null>(null);
    const [mode, setMode] = useState<"reply" | "task" | null>(null);
    const [title, setTitle] = useState("");
    const [text, setText] = useState("");
    const [due, setDue] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [done, setDone] = useState(false);
    const task = mode === "task";

    async function draft() {
        if (!requestDraft || busy) return;
        setMode("reply");
        setError("");
        setText("");
        setBusy(true);
        try {
            const result = await requestDraft();
            if (result?.trim()) setText(result);
            else setError("No draft returned. Close this window to try again.");
        } catch {
            setError("Could not draft a reply.");
        } finally {
            setBusy(false);
        }
    }

    async function confirm() {
        if (busy || !text.trim()) return;
        setBusy(true);
        setError("");
        try {
            if (task) {
                const result = await createContactTask({ conversationId, contactId, dueAt: due ? new Date(due).toISOString() : undefined, title: title.trim(), description: text.trim() || undefined, source: "manual" });
                if (!result.success) {
                    setError(result.error || "Could not save task.");
                    return;
                }
                setDone(true);
                notifyTasksMutated();
            } else {
                await navigator.clipboard.writeText(text);
            }
            setMode(null);
        } catch {
            setError(task ? "Check the task list before trying again." : "Select the reply and copy it manually.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="flex flex-wrap items-center gap-1 px-2 text-xs">
            {requestDraft && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={event => { trigger.current = event.currentTarget; void draft(); }}>Draft a reply</Button>}
            {done ? <span role="status" tabIndex={-1} ref={node => { if (node && !trigger.current?.isConnected) trigger.current = node; }}>Task created</span> : <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={event => {
                trigger.current = event.currentTarget;
                const proposal = taskProposal(body);
                setDue("");
                setTitle(proposal.title);
                setText(proposal.description);
                setError("");
                setMode("task");
            }}>Create task</Button>}
            <Dialog open={!!mode} onOpenChange={open => { if (!open) setMode(null); }}>
                <DialogContent className="max-h-[85dvh] overflow-y-auto" onCloseAutoFocus={event => {
                    event.preventDefault();
                    trigger.current?.focus();
                }}>
                    <DialogTitle>{task ? "Create task" : "Review reply"}</DialogTitle>
                    <DialogDescription>{task ? "Edit the task before saving it to this contact." : insertReply ? "Check the wording before moving it to your composer." : "Your composer already has text. Copy this reply to keep both versions."}</DialogDescription>
                    {task && <Input aria-label="Task title" maxLength={200} disabled={busy} value={title} onChange={event => setTitle(event.target.value)} />}
                    <Textarea aria-label={task ? "Task description" : "Reply"} rows={6} disabled={busy} value={text} onChange={event => setText(event.target.value)} />
                    {task && <label className="grid gap-1 text-sm">Due date and time (optional, local time)
                        <Input type="datetime-local" disabled={busy} value={due} onChange={event => setDue(event.target.value)} />
                    </label>}
                    {task && text.trim().length > 8000 && <p role="alert">Shorten the description to 8,000 characters.</p>}
                    {error && <p role="alert">{error}</p>}
                    {!task && insertReply && <Button type="button" disabled={busy || !text.trim()}
                        onClick={() => { insertReply(text); setMode(null); }}>Use in composer</Button>}
                    <Button type="button" variant={task || !insertReply ? "default" : "outline"} disabled={busy || (!task && !text.trim()) || (task && (!title.trim() || text.trim().length > 8000))} onClick={confirm}>
                        {busy ? "Working…" : task ? "Save task" : "Copy reply"}
                    </Button>
                </DialogContent>
            </Dialog>
        </div>
    );
}
