"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { getConversationStarter, type StarterRequest } from "../starter-actions";

// A starter can replace only an empty composer. Undo expires on the first edit or scope change.
export function useReviewedReply(scope: string, draft: string, change: (text: string) => void, clear: () => void) {
    const [inserted, setInserted] = useState<{ scope: string; text: string } | null>(null);
    const matches = inserted?.scope === scope && inserted.text === draft;
    useLayoutEffect(() => { if (!matches) setInserted(null); }, [matches, draft, scope]);
    return {
        insert: draft ? undefined : (text: string) => {
            setInserted({ scope, text });
            change(text);
        },
        undo: matches && <div className="flex items-center justify-center gap-2 text-sm">
            <span role="status">Reply added to composer</span>
            <Button type="button" size="sm" variant="outline" onClick={clear}>Undo</Button>
        </div>,
    };
}

type Props = {
    target: StarterRequest;
    paste?: boolean;
    useDraft?: (text: string) => void;
    requestDraft?: () => Promise<string | null>;
};

type Preview = NonNullable<Awaited<ReturnType<typeof getConversationStarter>>>;

export function ReplyReview({ target, paste, useDraft: insertReply, requestDraft }: Props) {
    const [mode, setMode] = useState<"starter" | "ai" | null>(null);
    const [enquiry, setEnquiry] = useState("");
    const [text, setText] = useState("");
    const [preview, setPreview] = useState<Preview | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const trigger = useRef<HTMLButtonElement | null>(null);
    const reply = useRef<HTMLTextAreaElement>(null);
    const source = useRef<HTMLTextAreaElement>(null);
    const operation = useRef(0);
    const canInsert = useRef(false);
    const [copyOnly, setCopyOnly] = useState(false);
    // A draft arriving during a request invalidates insertion, even if it is cleared again.
    useLayoutEffect(() => {
        if (!insertReply) {
            canInsert.current = false;
            setCopyOnly(true);
        }
    }, [insertReply]);
    useLayoutEffect(() => () => { operation.current++; }, []);

    function clear() {
        operation.current++;
        setEnquiry("");
        setPreview(null);
        setError("");
        setText("");
        setBusy(false);
    }

    function close() {
        clear();
        setMode(null);
    }

    const input = paste ? { ...target, enquiry } : target;
    async function prepare(ai: boolean) {
        const token = ++operation.current;
        setBusy(true);
        setError("");
        try {
            const result = await getConversationStarter(input);
            if (operation.current !== token) return;
            if (!result || result.blocked) {
                setError(result?.blocked || "Check your access and reopen this conversation.");
                return;
            }
            const draft = ai ? await requestDraft?.() : result.reply;
            if (operation.current !== token) return;
            if (ai && !draft?.trim()) {
                setError("No AI draft returned. Close this window and try Reply starter or write your own reply.");
                return;
            }
            setPreview(result);
            setText(draft ?? "");
        } catch {
            if (operation.current === token) setError("Could not prepare a reply. Check the conversation and try again.");
        } finally {
            if (operation.current === token) setBusy(false);
        }
    }

    function open(button: HTMLButtonElement, ai: boolean) {
        trigger.current = button;
        canInsert.current = !!insertReply;
        setCopyOnly(!insertReply);
        setMode(ai ? "ai" : "starter");
        if (!paste) void prepare(ai);
    }

    async function apply(copy: boolean) {
        if (!preview || busy || !text.trim()) return;
        const token = ++operation.current;
        setBusy(true);
        setError("");
        try {
            const current = await getConversationStarter(input);
            if (operation.current !== token) return;
            if (!current || current.blocked || preview.revision !== current.revision) {
                setError(current?.blocked || "The conversation, team settings or your access changed. Reopen the chat before using this reply.");
                return;
            }
            if (copy) {
                try { await navigator.clipboard.writeText(text); }
                catch { if (operation.current === token) setError("Select the reply and copy it manually."); return; }
            } else if (canInsert.current && insertReply) insertReply(text);
            else { setError("Your draft changed. Copy this reply to keep both versions."); return; }
            if (operation.current === token) close();
        } catch {
            if (operation.current === token) setError("Could not check the conversation. Your reply is still here.");
        } finally {
            if (operation.current === token) setBusy(false);
        }
    }

    const ai = mode === "ai";
    const editing = !!preview;
    useLayoutEffect(() => { if (editing) reply.current?.focus(); }, [editing]);

    return <>
        {!paste && requestDraft && <Button type="button" variant="ghost" size="sm"
            onClick={event => open(event.currentTarget, true)}>Draft a reply</Button>}
        <Button type="button" variant={paste ? "outline" : "ghost"} size="sm"
            onClick={event => open(event.currentTarget, false)}>{paste ? "Paste an enquiry" : "Reply starter"}</Button>
        <Dialog open={!!mode} onOpenChange={open => { if (!open) close(); }}>
            <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]"
                onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
                <DialogTitle className="pr-5">{ai ? "Review AI draft" : paste && !editing ? "Paste an enquiry" : "Reply starter"}</DialogTitle>
                <DialogDescription>{ai ? "Review the AI draft before using it." : paste
                    ? "The app checks this text against team rules without AI. Closing clears the enquiry. Nothing is sent to the contact."
                    : "This starter uses team rules without AI. Check the wording and language before using it."}</DialogDescription>
                {paste && <>
                    <label className="grid gap-1 text-sm">Enquiry for this draft only
                        <Textarea ref={source} autoComplete="off" spellCheck={false} rows={editing ? 3 : 6}
                            readOnly={busy || editing} value={enquiry} onChange={event => setEnquiry(event.target.value)} />
                    </label>
                    {enquiry.length > 8000 && <p role="alert">Shorten the enquiry to 8,000 characters.</p>}
                    {!editing && <Button type="button" disabled={busy || !enquiry.trim() || enquiry.length > 8000} onClick={() => void prepare(false)}>Show reply starter</Button>}
                    {enquiry && <Button type="button" variant="outline" onClick={() => { clear(); source.current?.focus(); }}>Clear enquiry</Button>}
                </>}
                {preview && <>
                    {!ai && <p className="text-sm"><strong>Staff next step</strong> · {preview.next}</p>}
                    {!ai && !preview.reply.trim() && <p role="status" className="text-sm">No starter fits this enquiry. Write your own reply below.</p>}
                    <label className="grid gap-1 text-sm">Reply
                        <Textarea ref={reply} rows={5} readOnly={busy} value={text} onChange={event => setText(event.target.value)} />
                    </label>
                    {insertReply && !copyOnly
                        ? <Button type="button" disabled={busy || !text.trim()} onClick={() => void apply(false)}>Use in composer</Button>
                        : <p className="text-sm">Your composer has a draft or changed. Copy this reply to keep both versions.</p>}
                    <Button type="button" variant="outline" disabled={busy || !text.trim()} onClick={() => void apply(true)}>Copy reply</Button>
                </>}
                {busy && <p role="status">Working…</p>}
                {error && <p role="alert">{error}</p>}
            </DialogContent>
        </Dialog>
    </>;
}
