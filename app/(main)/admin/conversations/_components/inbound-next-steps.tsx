"use client";

import { createContactTask } from "../../tasks/actions";
import { notifyTasksMutated } from "@/components/tasks/task-list-events";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useCrmRealm } from "../../_components/crm-realm";
import { StaffKnowledgeLookup } from "./staff-knowledge-lookup";
import type { Conversation, Message } from "@/lib/ghl/conversations";
import { getConversationStarter, type StarterRequest } from "../starter-actions";
import { ReplyReview } from "./reply-review";
import { conversationBrief, inboundSource, taskProposal } from "./inbound-next-step";

type Props = {
    conversationId: string;
    contactId: string;
    body: string;
    channel?: StarterRequest["channel"];
    conversation: Conversation;
    messages: readonly Message[];
    accountId: string;
    onReviewProposal?: (kind: "viewing" | "requirements") => void;
    useDraft?: (text: string) => void;
    requestDraft?: () => Promise<string | null>;
};

export function InboundNextSteps({ conversationId, contactId, body, channel, conversation, messages, accountId, onReviewProposal, requestDraft, useDraft: insertReply }: Props) {
    const realm = useCrmRealm();
    const [expanded, setExpanded] = useState(false);
    const trigger = useRef<HTMLElement | null>(null);
    const [mode, setMode] = useState<"reply" | "task" | null>(null);
    const [title, setTitle] = useState("");
    const [text, setText] = useState("");
    const [due, setDue] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [done, setDone] = useState(false);
    const task = mode === "task";

    async function confirm() {
        if (busy || !(task ? title : text).trim()) return;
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

    const latestMessageId = inboundSource(conversation, messages)?.id;
    const local = conversation.id === conversationId && conversation.contactId === contactId
        ? conversationBrief(conversation, messages, realm) : null;
    const [steps, setSteps] = useState<NonNullable<Awaited<ReturnType<typeof getConversationStarter>>>["brief"]>(null);
    const [failed, setFailed] = useState(false);
    const locationId = conversation.locationId;

    useEffect(() => {
        if (!expanded || !latestMessageId) return;
        let cancelled = false;
        setFailed(false);
        setSteps(null);
        void getConversationStarter({ locationId, accountId, conversationId, contactId, latestMessageId, channel })
            .then(result => {
                if (cancelled) return;
                if (result?.brief) setSteps(result.brief);
                else setFailed(true);
            }, () => { if (!cancelled) setFailed(true); });
        return () => { cancelled = true; };
    }, [expanded, locationId, accountId, conversationId, contactId, latestMessageId, channel]);

    if (!local || !latestMessageId || local.request !== body.trim()) return null;
    const target = { locationId, accountId, conversationId, contactId, latestMessageId, channel };

    return (
        <div className="flex flex-wrap items-center gap-1 px-2 text-xs">
            <Button type="button" variant="ghost" size="sm" aria-expanded={expanded}
                onClick={() => { setSteps(null); setExpanded(value => !value); }}>{expanded ? "Hide next steps" : "Next steps"}</Button>
            <ReplyReview target={target} requestDraft={requestDraft} useDraft={insertReply} />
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
            {expanded && !steps && (failed
                ? <p role="alert">Could not check the current conversation. Reopen the chat to try again.</p>
                : <p role="status">Checking team rules…</p>)}
            {expanded && steps && <section aria-label="Next steps" className="min-w-0 basis-full space-y-2 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
                <p className="line-clamp-3"><strong>Latest request</strong> · {local.request}</p>
                <p><strong>Prior agreements</strong> · {local.earlier
                    ? "Check this earlier message and any later changes."
                    : "Check the visible messages for any promises or changes."}</p>
                {local.earlier && <blockquote className="max-h-28 overflow-y-auto whitespace-pre-wrap border-l-2 pl-2" tabIndex={0}>
                    {local.earlier.direction === "inbound" ? "Contact" : "Team"} · {new Date(local.earlier.dateAdded).toLocaleString()}
                    {"\n"}{local.earlier.body.trim()}
                </blockquote>}
                <p><strong>Details to verify</strong> · {steps.missing}</p>
                <p><strong>Next step</strong> · {steps.next}</p>
                <div className="flex flex-wrap gap-2">
                    {steps.proposal && onReviewProposal && <Button type="button" variant="outline" size="sm"
                        onClick={() => { if (steps.proposal) onReviewProposal(steps.proposal); }}>
                        {steps.proposal === "viewing" ? "Review viewings" : "Review requirements"}
                    </Button>}
                    <StaffKnowledgeLookup locationId={locationId} accountId={accountId} />
                </div>
            </section>}
        </div>
    );
}
