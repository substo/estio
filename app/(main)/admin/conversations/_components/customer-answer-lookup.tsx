"use client";

import { useAuth } from "@clerk/nextjs";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useCrmRealm } from "../../_components/crm-realm";
import { lookupCustomerAnswers } from "../customer-answer-actions";
import { A2uiView } from "../../../studio/_components/a2ui-view";
import { a2uiActionMessage, parseA2ui } from "@/lib/studio/a2ui";
import type { StarterRequest } from "../starter-actions";

type Result = NonNullable<Awaited<ReturnType<typeof lookupCustomerAnswers>>>;
const handoff = "No current answer is available. Ask your team to check before replying.";

// Only app-owned slots go through the parser. Approved labels remain literal React text.
const [picker] = parseA2ui('```a2ui{"components":[{"type":"choices","prompt":"Approved topic","options":["0","1"]}]}```').components;
function topicChoices(topics: string[]) {
    if (picker?.type !== "choices" || !topics.length || topics.length > picker.options.length ||
        topics.some(label => label.length > 60 || label.includes("\0"))) return null;
    return { ...picker, options: picker.options.slice(0, topics.length).map(slot => topics[Number(slot)]) };
}

export function CustomerAnswerLookup({ target }: { target: StarterRequest }) {
    const { userId, sessionId, actor } = useAuth();
    const realm = useCrmRealm();
    if (actor || !sessionId || userId !== target.accountId) return null;
    return <Lookup key={JSON.stringify([realm, sessionId, target])} target={target} sessionId={sessionId} />;
}

function Lookup({ target, sessionId }: { target: StarterRequest; sessionId: string }) {
    const [open, setOpen] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const operation = useRef(0);
    const topic = useRef<HTMLSelectElement>(null);
    const choices = result && topicChoices(result.topics);
    const group = useRef<HTMLDivElement>(null);
    const copyButton = useRef<HTMLButtonElement>(null);
    const answerId = useId();
    const reference = useRef<HTMLDetailsElement>(null);
    const referenceId = useId();

    function clear() {
        operation.current++;
        setResult(null);
        setNotice("");
        setBusy(false);
    }

    useLayoutEffect(() => {
        function hide() {
            if (document.hidden) { clear(); setOpen(false); }
        }
        document.addEventListener("visibilitychange", hide);
        return () => {
            operation.current++;
            document.removeEventListener("visibilitychange", hide);
        };
    }, []);

    useLayoutEffect(() => {
        if (!result || busy || notice) return;
        if (topic.current) topic.current.focus();
        else if (result.answer) copyButton.current?.focus({ preventScroll: true });
        else group.current?.querySelector("button")?.focus();
    }, [result, busy, notice]);

    useLayoutEffect(() => {
        if (!result) return;
        const expiry = Date.parse(result.expiresAt);
        let timer: number;
        function check() {
            const remaining = expiry - Date.now();
            if (remaining <= 0) { clear(); setNotice(handoff); }
            else timer = window.setTimeout(check, Math.min(remaining, 2_000_000_000));
        }
        check();
        return () => window.clearTimeout(timer);
    }, [result]);

    async function read(index?: number, copy = false) {
        const token = ++operation.current;
        const selection = result && index !== undefined ? { revision: result.revision, index } : undefined;
        setBusy(true);
        setNotice("");
        if (!copy && result) setResult({ ...result, answer: null });
        try {
            const next = await lookupCustomerAnswers(target, sessionId, selection);
            if (token !== operation.current) return;
            if (!next || Date.parse(next.expiresAt) <= Date.now() ||
                (selection && (next.revision !== selection.revision || next.answer?.index !== selection.index)) ||
                (copy && (!next.answer || next.answer.text !== result?.answer?.text))) {
                setResult(null);
                setNotice(handoff);
                return;
            }
            setResult(next);
            if (copy && next.answer) {
                try {
                    await navigator.clipboard.writeText(next.answer.text);
                    if (token === operation.current) setNotice("Answer copied. Nothing was sent.");
                } catch {
                    if (token === operation.current) setNotice("Could not copy. Check clipboard access and try again.");
                }
            }
        } catch {
            if (token === operation.current) { setResult(null); setNotice(handoff); }
        } finally {
            if (token === operation.current) setBusy(false);
        }
    }

    return <Dialog open={open} onOpenChange={value => {
        setOpen(value);
        if (value) void read();
        else clear();
    }}>
        <DialogTrigger asChild><Button type="button" size="sm" variant="outline">Customer answers</Button></DialogTrigger>
        <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto text-sm [overflow-wrap:anywhere]">
            <DialogTitle>Customer answers</DialogTitle>
            <DialogDescription>Check the answer before copying. If no topic fits, ask your team.</DialogDescription>
            {result && <>
                {choices ? <div ref={group} role="group" aria-label="Approved topic" className="min-w-0 [&_button]:max-w-full">
                    <A2uiView components={[choices]} disabled={busy} onSend={intent => {
                        const index = result.topics.findIndex(label => a2uiActionMessage("choice", label) === intent);
                        if (index >= 0) void read(index);
                    }} />
                </div> : <label className="grid min-w-0 gap-1">Approved topic
                    <select ref={topic} className="h-10 w-full min-w-0 rounded-md border bg-background px-2"
                        disabled={busy} value={result.answer?.index ?? ""} onChange={event => void read(Number(event.target.value))}>
                        <option disabled value="">Choose a topic</option>
                        {result.topics.map((topic, index) => <option key={index} value={index}>{topic}</option>)}
                    </select>
                </label>}
                {result.answer && <>
                    <p id={answerId} className="whitespace-pre-wrap">
                        {choices && <strong className="block">{result.topics[result.answer.index]}</strong>}
                        {result.answer.text}
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button ref={copyButton} aria-describedby={answerId} type="button" disabled={busy} onClick={() => void read(result.answer?.index, true)}>Copy answer</Button>
                        <a className="underline" href={`#${referenceId}`} onClick={event => {
                            event.preventDefault();
                            if (reference.current) { reference.current.open = true; reference.current.focus(); }
                        }}>Staff reference</a>
                    </div>
                    <details ref={reference} id={referenceId} tabIndex={-1} className="text-muted-foreground">
                        <summary className="cursor-pointer">Customer answers · Version {result.version}</summary>
                        <p>{result.topics[result.answer.index]} · Approved {new Date(result.approvedAt).toLocaleString()}</p>
                        <p>Expires {new Date(result.expiresAt).toLocaleString()}</p>
                    </details>
                </>}
            </>}
            <p role="status">{busy ? "Checking approval…" : notice}</p>
        </DialogContent>
    </Dialog>;
}
