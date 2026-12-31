"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { StarterRequest } from "../starter-actions";
import { reviewViewingCalendar } from "../viewing-calendar-actions";

type Review = NonNullable<Awaited<ReturnType<typeof reviewViewingCalendar>>>;

export function ViewingCalendar({ target }: { target: StarterRequest }) {
    const [review, setReview] = useState<Review | null>(null);
    const [propertyId, setProperty] = useState("");
    const [local, setLocal] = useState("");
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const [result, setResult] = useState<Review["result"]>(null);
    const generation = useRef(0);
    const deadline = useRef(0);
    useEffect(() => {
        const clear = () => {
            generation.current++;
            setReview(null);
            setResult(null);
            setNotice("");
            setBusy(false);
        };
        document.addEventListener("visibilitychange", clear);
        return () => { generation.current++; document.removeEventListener("visibilitychange", clear); };
    }, []);
    useEffect(() => {
        if (!result) return;
        const timer = setTimeout(() => {
            setResult(null);
            setNotice("Check expired. Check again before discussing this time.");
        }, Math.max(0, deadline.current - Date.now()));
        return () => clearTimeout(timer);
    }, [result]);

    function reset() {
        generation.current++;
        setBusy(false);
        setNotice("");
        setResult(null);
    }
    async function run() {
        const attempt = ++generation.current;
        const started = Date.now();
        setBusy(true);
        setNotice("");
        setResult(null);
        try {
            const response = await reviewViewingCalendar(target, review ? { revision: review.revision, propertyId, local } : undefined);
            if (generation.current !== attempt) return;
            if (!response || !response.properties.length) {
                setReview(null);
                setNotice("Check the linked listing and time with the assigned agent. Only that agent can check their calendar.");
            } else if (!review) {
                setReview(response);
                setLocal(response.suggested);
                setProperty(response.properties.length === 1 ? response.properties[0].id : "");
            } else if (response.result && started + response.result.validFor > Date.now()) {
                deadline.current = started + response.result.validFor;
                setResult(response.result);
            } else setNotice("Could not verify this time. Check availability with the agent.");
        } catch {
            if (generation.current === attempt) setNotice("Calendar check unavailable. Try again or check with the agent.");
        } finally {
            if (generation.current === attempt) setBusy(false);
        }
    }

    return <>
        <Button type="button" variant="outline" size="sm" aria-expanded={!!review}
            disabled={busy && !review} onClick={() => { if (!review) void run(); else { reset(); setReview(null); } }}>
            {review ? "Close calendar check" : "Check my calendar"}
        </Button>
        {review && <div className="order-last grid min-w-0 basis-full gap-2 border-t pt-2">
            <label>Linked listing
                <select className="block h-9 w-full min-w-0 rounded border bg-background px-2" value={propertyId}
                    onChange={event => { reset(); setProperty(event.target.value); }}>
                    {review.properties.length > 1 && <option value="">Select a listing</option>}
                    {review.properties.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
            </label>
            <label>Viewing time ({review.timeZone})
                <input type="datetime-local" value={local} className="block h-9 w-full min-w-0 rounded border bg-background px-2"
                    onChange={event => { reset(); setLocal(event.target.value); }} />
            </label>
            <p className="text-xs text-muted-foreground">Staff only · 1 hour with 30 minutes on each side. This check makes no booking.</p>
            <Button type="button" size="sm" disabled={busy || !propertyId || !local} onClick={() => void run()}>
                {busy ? "Checking…" : "Check Google Calendar"}
            </Button>
            {result && <p role="status">
                <strong>{result.status === "free" ? "Calendar free" : "Calendar busy"}</strong>
                {" · Google Calendar checked "}{new Date(result.checkedAt).toLocaleTimeString(undefined, { timeZone: review.timeZone })}
                {" · "}{review.timeZone}. Valid for up to one minute. Property access still needs owner approval.
            </p>}
        </div>}
        {notice && <p className="basis-full text-sm" role="status">{notice}</p>}
    </>;
}
