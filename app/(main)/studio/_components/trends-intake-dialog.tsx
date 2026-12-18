"use client";

import { useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import type { ContenderItem, ContenderState } from "@/lib/studio/trends/inbox-service";
import { trendsApi } from "./trends-api";
import { LANGUAGE_LABELS, linkErrorText } from "./trends-presentation";

/** A shared link, already checked on the server. It fills the field and saves nothing. */
export interface SharePrefill { url: string; origin: "share"; error: string | null }
export interface IntakeResult { contenderId: string; created: boolean; state: ContenderState; item: ContenderItem | null }

/**
 * Add link: one public post or profile link, optional topic, language and market, and a confirmation that names the destination.
 * The form mounts when the dialog opens, so the idempotency key is made once per open. Errors stay inside the dialog.
 */
export function TrendsIntakeDialog({ locationId, locationName, tenantWord, open, onOpenChange, prefill, trigger = true, onResult, onCloseFocus }: {
  locationId: string; locationName: string; tenantWord: string; open: boolean; onOpenChange: (open: boolean) => void;
  prefill: SharePrefill | null; trigger?: boolean; onResult: (result: IntakeResult) => void;
  onCloseFocus: (event: Event) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <FormDialog open={open} onOpenChange={onOpenChange} title="Add link" initialFocus={input} onCloseAutoFocus={onCloseFocus}
    description="Add the link to one public post or profile. Nothing is downloaded, transcribed or monitored."
    trigger={trigger ? <FormButton variant="primary" icon={<Plus aria-hidden="true" />}>Add link</FormButton> : undefined}>
    <IntakeForm locationId={locationId} locationName={locationName} tenantWord={tenantWord} prefill={prefill} input={input} onResult={onResult} onCancel={() => onOpenChange(false)} />
  </FormDialog>;
}

function IntakeForm({ locationId, locationName, tenantWord, prefill, input, onResult, onCancel }: {
  locationId: string; locationName: string; tenantWord: string; prefill: SharePrefill | null; input: { current: HTMLInputElement | null };
  onResult: (result: IntakeResult) => void; onCancel: () => void;
}) {
  const [url, setUrl] = useState(prefill?.url ?? "");
  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState("");
  const [market, setMarket] = useState("");
  const [error, setError] = useState(prefill?.error ?? "");
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  // One key per dialog open. It changes only when the details change, because the server ties a key to one link.
  const request = useRef<{ fingerprint: string; key: string } | null>(null);
  const [key] = useState(() => crypto.randomUUID());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    if (!url.trim()) { setError("Paste the link to one post or profile."); input.current?.focus(); return; }
    submitting.current = true; setPending(true); setError("");
    const body = {
      url: url.trim(), origin: prefill && url.trim() === prefill.url ? "share" : "paste", topic: topic.trim() || null, language: language || null,
      market: market.trim() || null, destinationLocationId: locationId,
    };
    const fingerprint = JSON.stringify(body);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, key: request.current ? crypto.randomUUID() : key };
    const result = await trendsApi<IntakeResult>(locationId, "contenders", { method: "POST", body: { ...body, idempotencyKey: request.current.key } });
    submitting.current = false; setPending(false);
    if (result.ok) { onResult(result.data); return; }
    setError(result.reason === "invalid_link" ? linkErrorText(result.linkReason, result.error) : result.error);
    if (result.reason === "invalid_link") input.current?.focus();
  }

  return <form onSubmit={submit} className="grid gap-4" noValidate>
    <label className="fm-label"><span>Post or profile link</span>
      <input ref={input} className="fm-field" type="text" inputMode="url" autoComplete="off" spellCheck={false} value={url} maxLength={2048}
        placeholder="https://www.instagram.com/reel/…" onChange={event => setUrl(event.target.value)}
        aria-invalid={error ? true : undefined} aria-describedby={error ? "trends-intake-error" : undefined} />
    </label>
    {error ? <p id="trends-intake-error" className="trends-error" role="alert">{error}</p> : null}
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="fm-label"><span>Topic (optional)</span><input className="fm-field" type="text" value={topic} maxLength={80} onChange={event => setTopic(event.target.value)} /></label>
      <label className="fm-label"><span>Language (optional)</span>
        <select className="fm-field" style={{ width: "100%" }} value={language} onChange={event => setLanguage(event.target.value)}>
          <option value="">Not set</option>{Object.entries(LANGUAGE_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select></label>
      <label className="fm-label"><span>Market (optional)</span><input className="fm-field" type="text" value={market} maxLength={80} onChange={event => setMarket(event.target.value)} /></label>
    </div>
    <p className="fm-meta">This adds the link to the {tenantWord} <strong>{locationName}</strong>. Everyone on its team can see it.</p>
    <div className="fm-dialog-actions">
      <FormButton variant="secondary" onClick={onCancel} disabled={pending}>Cancel</FormButton>
      <FormButton type="submit" variant="primary" loading={pending}>Add to {locationName} Trends</FormButton>
    </div>
  </form>;
}
