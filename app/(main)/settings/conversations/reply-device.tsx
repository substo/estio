"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form/button";
import { getReplyDeviceOffer, readReplyDeviceRequest, startReplyDeviceRequest } from "./device-actions";

type Offer = NonNullable<Awaited<ReturnType<typeof getReplyDeviceOffer>>>;
type Status = Awaited<ReturnType<typeof readReplyDeviceRequest>>;
type Operation = Offer["operations"][number];
type Props = {
    realm: "estio" | "substo";
    locationId: string;
    accountId?: string;
    version: number;
    profileVersion: number;
    dirty: boolean;
    busy: boolean;
    onApply: (style: string) => void;
};

// Store only a tab-scoped receipt. The server checks access and revisions on every read.
type Receipt = {
    requestId: string;
    operation: Operation;
    version: number;
    profileVersion: number;
    expiresAt: number;
    cancelling?: boolean;
};
type Active = { receipt: Receipt; response?: Promise<Status> };
const lifetime = 4 * 60_000; // studio_reply_request sets the server deadline at admission.
const fields: Record<string, string> = {
    business: "Business", audience: "Audience", tone: "Tone", savedStyle: "Saved style",
};
const uncertain: Status = { status: "unknown" };

function restore(key: string): Receipt | undefined {
    const value = sessionStorage.getItem(key);
    if (!value) return;
    const receipt: Receipt = JSON.parse(value);
    if (/^[0-9a-f-]{36}$/i.test(receipt.requestId) && ["style", "rehearsal"].includes(receipt.operation) &&
        Number.isFinite(receipt.expiresAt) && receipt.expiresAt > Date.now() && receipt.expiresAt <= Date.now() + lifetime) {
        return receipt;
    }
    sessionStorage.removeItem(key);
}

export function ReplyDevice(props: Props) {
    if (!props.accountId) return null;
    const storageKey = "reply-device:" + JSON.stringify([props.realm, props.accountId, props.locationId]);
    return <DeviceSession key={storageKey + ":" + props.version + ":" + props.profileVersion} {...props} storageKey={storageKey} />;
}

function DeviceSession({ locationId, version, profileVersion, dirty, busy, onApply, storageKey }: Props & { storageKey: string }) {
    const [offer, setOffer] = useState<Offer>();
    const [active, setActive] = useState<Active>();
    const [result, setResult] = useState<Status>();
    const [notice, setNotice] = useState("");
    const [checking, setChecking] = useState(false);
    const started = useRef(false);
    const receipt = active?.receipt;
    const stale = dirty || (receipt && (receipt.version !== version || receipt.profileVersion !== profileVersion));

    useEffect(() => {
        if (active) return;
        let current = true;
        try {
            const saved = restore(storageKey);
            if (saved) {
                started.current = true;
                setActive({ receipt: saved });
                return;
            }
        } catch { return; } // Without tab storage a lost submission cannot be reconciled after reload.
        getReplyDeviceOffer(locationId).then(next => {
            if (current && next?.rulesVersion === version && next.operations.length) setOffer(next);
        }).catch(() => {});
        return () => { current = false; };
    }, [active, locationId, storageKey, version]);

    function start(operation: Operation) {
        if (!offer || busy || dirty || started.current) return;
        const requestId = crypto.randomUUID();
        const next = { requestId, operation, version, profileVersion, expiresAt: Date.now() + lifetime };
        try {
            sessionStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
            setNotice("Allow storage in this tab so you can reconnect to your request.");
            return;
        }
        started.current = true;
        setOffer(undefined);
        setNotice("");
        // Only this explicit click can submit work. Reloads and retries only read the original UUID.
        const response = startReplyDeviceRequest(locationId, { requestId, operation, consent: true, token: offer.token })
            .catch(() => uncertain);
        setActive({ receipt: next, response });
    }

    useEffect(() => {
        if (!active) return;
        const { receipt: job, response } = active;
        let current = true;
        let poll: number;
        const expiry = window.setTimeout(() => {
            current = false;
            window.clearTimeout(poll);
            setResult({ status: "failed", error: "Request expired. Check your subscription usage before starting another request." });
        }, Math.max(0, job.expiresAt - Date.now()));

        async function check(first?: Promise<Status>) {
            const next = await (first ?? readReplyDeviceRequest(locationId, job.requestId).catch(() => uncertain));
            if (!current || Date.now() >= job.expiresAt) return;
            if (next.status === "completed" && job.cancelling) {
                window.clearTimeout(expiry);
                setResult({ status: "cancelled", error: "The request finished before cancellation. We discarded the result." });
                return;
            }
            setResult(next);
            if (next.status === "queued" || next.status === "running" || next.status === "unknown") {
                poll = window.setTimeout(check, next.status === "unknown" ? 5000 : 2000);
            } else if (next.status !== "completed") {
                window.clearTimeout(expiry);
            }
        }
        void check(response);
        return () => {
            current = false;
            window.clearTimeout(expiry);
            window.clearTimeout(poll);
        };
    }, [active, locationId]);

    function reconnect(cancel: boolean) {
        if (!receipt || Date.now() >= receipt.expiresAt) return;
        const next = cancel ? { ...receipt, cancelling: true } : receipt;
        if (cancel) {
            try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Still attempt cancellation. */ }
        }
        setResult(undefined);
        setActive({ receipt: next, response: readReplyDeviceRequest(locationId, next.requestId, cancel).catch(() => uncertain) });
    }

    // A reply may have been open for review while the user changed a setting or lost access.
    const review = useRef<symbol | null>(null);
    useLayoutEffect(() => {
        if (!stale && !busy && result?.status === "completed") review.current = Symbol();
        return () => { review.current = null; };
    }, [busy, stale, result]);

    async function apply() {
        const reviewed = review.current;
        if (!reviewed || !receipt || !result?.style || checking || Date.now() >= receipt.expiresAt) return;
        setChecking(true);
        const fresh = await readReplyDeviceRequest(locationId, receipt.requestId).catch(() => uncertain);
        setChecking(false);
        if (review.current !== reviewed || Date.now() >= receipt.expiresAt) return;
        if (fresh.status !== "completed" || fresh.style !== result.style || fresh.example !== result.example || fresh.model !== result.model) {
            setResult(undefined);
            setActive({ receipt, response: Promise.resolve(fresh) });
            return;
        }
        finish();
        onApply(result.style);
    }

    function finish() {
        try { sessionStorage.removeItem(storageKey); } catch { /* No profile or result is stored. */ }
        started.current = false;
        setActive(undefined);
        setResult(undefined);
    }

    if (!receipt && !offer) return null;
    const terminal = result?.status === "failed" || result?.status === "cancelled";
    return <details className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]" open={receipt ? true : undefined}>
        <summary className="cursor-pointer rounded-lg bg-form-soft px-3 py-2 font-medium">
            Use your paired Mac
            {!receipt && offer && <span className="fm-meta ml-2">{offer.operations.includes("style")
                ? offer.operations.includes("rehearsal") ? "Suggest a style or try an example" : "Suggest a style"
                : "Try an example"}</span>}
        </summary>
        {receipt ? <div className="space-y-2 rounded-xl bg-form-soft p-3">
            <p className="fm-meta">{receipt.operation === "style" ? "Writing style" : "Fictional practice"}
                {!terminal && <> · Expires at {new Date(receipt.expiresAt).toLocaleTimeString()}</>}</p>
            {terminal ? <p role="status">{result.error || "Request cancelled."}</p>
                : result?.status === "completed" ? stale ? <p role="status">Settings changed. Discard this result.</p>
                : <div className="space-y-2">
                    <p role="status" className="font-medium">{result.model} · Mac subscription</p>
                    {receipt.operation === "style" && result.style && <p className="whitespace-pre-wrap">{result.style}</p>}
                    <p className="whitespace-pre-wrap"><strong>Example reply</strong> {result.example}</p>
                    {receipt.operation === "style" && result.style && <>
                        <p className="fm-meta">Apply this style to your edits. Save your changes separately.</p>
                        <FormButton variant="surface" loading={checking} disabled={busy} onClick={apply}>Apply style</FormButton>
                    </>}
                </div> : <>
                    <p role="status">{result?.status === "unknown" ? "We lost confirmation. Reconnect your Mac. We’ll keep checking this request."
                        : result?.status === "running" ? "Your Mac is preparing an example."
                        : result?.status === "queued" ? "Waiting for your Mac."
                        : receipt.cancelling ? "Checking cancellation…" : "Checking your request…"}</p>
                    <div className="flex flex-wrap gap-2">
                        {result?.status === "unknown" && <FormButton variant="surface" onClick={() => reconnect(false)}>Check status</FormButton>}
                        <FormButton variant="surface" disabled={!result && receipt.cancelling} onClick={() => reconnect(true)}>Cancel request</FormButton>
                    </div>
                </>}
            {(terminal || result?.status === "completed") &&
                <FormButton variant="ghost" disabled={checking} onClick={finish}>{terminal ? "Close" : "Discard result"}</FormButton>}
        </div> : offer && (dirty ? <p className="fm-meta">Save or undo your changes before using your Mac.</p>
            : <DeviceOffer offer={offer} busy={busy} start={start} />)}
        {notice && <p role="alert">{notice}</p>}
    </details>;
}

function DeviceOffer({ offer, busy, start }: { offer: Offer; busy: boolean; start: (operation: Operation) => void }) {
    const [consent, setConsent] = useState(false);
    return <>
        <p className="font-medium">{offer.provider} · Mac subscription</p>
        <dl className="space-y-2 rounded-xl bg-form-soft p-3">
            {Object.entries(offer.profile).map(([field, value]) => <div key={field}>
                <dt className="fm-meta">{fields[field] ?? field}</dt>
                <dd className="whitespace-pre-wrap">{value}</dd>
            </div>)}
            <div><dt className="fm-meta">Fictional message</dt><dd className="whitespace-pre-wrap">{offer.sample}</dd></div>
        </dl>
        <p>Your Mac sends the details above and app instructions to your subscription provider for online processing.
            This can use your allowance. No conversation history or contact records are added. No reply is sent.</p>
        <p className="fm-meta">The request expires after four minutes. Cancellation cannot recall data already sent.</p>
        <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--form-ink)]" checked={consent}
                onChange={event => setConsent(event.target.checked)} />
            I confirm these details contain no customer data. I approve this one request.
        </label>
        <div className="flex flex-wrap gap-2">
            {offer.operations.map(operation => <FormButton key={operation} disabled={!consent || busy}
                onClick={() => consent && start(operation)}>{operation === "style" ? "Suggest a style" : "Practice a reply"}</FormButton>)}
        </div>
    </>;
}
