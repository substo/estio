"use client";
import { useStudioTenantHeaders } from "../../../_components/studio-tenant-context";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { reconciliationCostMicros, type ReconciliationCommand } from "@/lib/studio/transcription-reconciliation-policy";

export function TranscriptionReviewForm({ locationId, attemptId, version, billingReviewed, synthesis = false }: {
  locationId: string; attemptId: string; version: number; billingReviewed: boolean; synthesis?: boolean;
}) {
  const tenantHeaders = useStudioTenantHeaders();
  const router = useRouter();
  const [action, setAction] = useState<"no_charge" | "billed">("no_charge");
  const [evidence, setEvidence] = useState("");
  const [cost, setCost] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState<ReconciliationCommand | null>(null);
  const [saved, setSaved] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending || saved) return;
    setError(null);
    let command: ReconciliationCommand;
    try {
      command = retry ?? { requestId: crypto.randomUUID(), attemptId, expectedVersion: version,
        ...(synthesis ? { kind: "synthesis" } : {}), action: billingReviewed ? "authorize_replacement" : action, evidence,
        costMicros: billingReviewed ? null : action === "no_charge" ? 0 : reconciliationCostMicros(cost), confirmPaid: billingReviewed && confirm };
    } catch (error) { setError(error instanceof Error ? error.message : "Check this review."); return; }
    setRetry(command); setPending(true);
    try {
      const response = await fetch(`/studio/jobs/reconciliation/api`, {
        method: "POST", headers: { ...tenantHeaders, "Content-Type": "application/json" }, body: JSON.stringify(command), signal: AbortSignal.timeout(30_000) });
      const result = await response.json();
      if (!response.ok) {
        // Validation/conflict responses are definite rejections. Transport/5xx
        // failures keep the exact command and request ID for a safe replay.
        if (response.status < 500) setRetry(null);
        setError(typeof result.error === "string" ? result.error : "Review was not accepted.");
        if (response.status === 409) router.refresh();
        return;
      }
      setSaved(true); setRetry(null); router.refresh();
    } catch { setError("The outcome could not be confirmed. Retry this same review or reload to check the latest state."); }
    finally { setPending(false); }
  }
  if (saved) return <p role="status" className="fm-body">{!billingReviewed ? "Billing evidence recorded."
    : synthesis ? "Replacement authorized. The next eligible summary refresh can run under the current limits."
    : "Replacement authorized. The job is queued and remains subject to the workspace budget."}</p>;
  return <form onSubmit={submit} style={{ display: "grid", gap: "0.9rem", paddingTop: "0.75rem", borderTop: "1px solid var(--form-line)" }}>
    <fieldset disabled={pending || !!retry} style={{ display: "grid", gap: "0.9rem", border: 0, padding: 0, margin: 0, minWidth: 0, opacity: pending || retry ? 0.7 : 1 }}>
      {!billingReviewed ? <>
        <Field label="Confirmed provider billing outcome">
          <select value={action} onChange={e => setAction(e.target.value as "no_charge" | "billed")} className="fm-field">
            <option value="no_charge">Provider evidence confirms no charge</option>
            <option value="billed">Provider evidence confirms a charge</option>
          </select>
        </Field>
        {action === "billed" ? <Field label="Confirmed cost (USD)">
          <input required type="text" inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} placeholder="0.006000" className="fm-field" />
        </Field> : null}
        <p className="fm-meta">A timeout or a missing result is not proof of no charge. Check this exact attempt with the provider. This records your review. It does not check or change the provider invoice.</p>
      </> : <label className="fm-check">
        <input required type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} />
        <span>I authorize another paid attempt for this missing result, in addition to any confirmed earlier charge.
          {synthesis ? " The next manual or scheduled summary refresh can use this authorization."
            : " Requeueing may also process other unfinished work under the workspace budget."}</span>
      </label>}
      <Field label={billingReviewed ? "Authorization reason and reference" : "Provider evidence and reference"} hint="Saved in the workspace audit history. Include a support case or billing record reference. Do not paste API keys or credentials. At least 20 characters.">
        <textarea required minLength={20} maxLength={2000} value={evidence} onChange={e => setEvidence(e.target.value)} rows={3} className="fm-field" />
      </Field>
    </fieldset>
    <div className="fm-decision"><FormButton type="submit" variant="primary" loading={pending}>{pending ? "Saving…" : retry ? "Retry same review" : billingReviewed ? (synthesis ? "Authorize summary replacement" : "Authorize replacement and queue job") : "Record billing evidence"}</FormButton></div>
    {error ? <p role="alert" className="fm-note">{error}</p> : null}
  </form>;
}
