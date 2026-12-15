"use client";
import { InternetResearchToggle, useInternetResearch } from "../../../_components/internet-research-toggle";
import { StudioTextProviderChoice } from "../../../_components/text-provider-choice";
import { studioTextConsent, type StudioTextProvider } from "@/lib/studio/text-provider";
import { useStudioTenantHeaders } from "../../../_components/studio-tenant-context";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
export function IdeaReviewStartForm({ locationId, ideas, workflow = "idea_review" }: { locationId: string; workflow?: "idea_review" | "script_brief"; ideas: Array<{ id: string; version: number; title: string }> }) {
  const tenantHeaders = useStudioTenantHeaders();
  const isScript = workflow === "script_brief";
  const webReady = useInternetResearch(locationId, "text", isScript);
  const [internetResearch, setInternetResearch] = useState(false);
  const section = isScript ? "script-briefs" : "idea-reviews";
  const fixedIdea = isScript && ideas.length === 1 ? ideas[0] : null;
  const router = useRouter(); const [selected, setSelected] = useState<string[]>([]);
  const selectedIds = fixedIdea ? [fixedIdea.id] : selected;
  const [provider, setProvider] = useState<StudioTextProvider>("location_order");
  const wantsWeb = isScript && webReady && provider !== "openai" && internetResearch;
  const [focus, setFocus] = useState("");
  const [confirm, setConfirm] = useState(false); const [pending, setPending] = useState(false); const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState<object | null>(null);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (pending) return;
    if (!retry && (selectedIds.length < 1 || selectedIds.length > 5 || !confirm)) { setError(isScript ? "Authorize the brief for this idea." : "Select one to five ideas and authorize the review."); return; }
    const command = retry ?? { action: "enqueue", requestId: crypto.randomUUID(), ideas: ideas.filter(i => selectedIds.includes(i.id)).map(i => ({ id: i.id, version: Number(i.version) })), focus, ...(wantsWeb ? { researchScope: "internal_and_web" } : {}), ...studioTextConsent(provider, confirm) };
    setRetry(command); setPending(true); setError(null);
    try {
      const response = await fetch(`/studio/content/${section}/api`, { method: "POST", headers: { ...tenantHeaders, "Content-Type": "application/json" }, body: JSON.stringify(command), signal: AbortSignal.timeout(30000) });
      const body = await response.json();
      if (!response.ok) { if (response.status < 500) setRetry(null); setError(body.error ?? "Review could not be queued."); return; }
      router.push(`/studio/content/${section}/${body.reviewId}`);
    } catch { setError("The outcome is unconfirmed. Retry the same request to find its queued review."); }
    finally { setPending(false); }
  }
  if (!ideas.length) return <div className="fm-panel"><p className="fm-body">{isScript ? "Only an unarchived idea can have a script brief." : "No ideas to review yet. Add an idea in the content pipeline first."}</p>
    {!isScript ? <div><Link href="/studio/content/create" className="fm-btn fm-btn--primary">Create with Studio</Link></div> : null}</div>;
  return <form onSubmit={submit} className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }}>
    <fieldset disabled={pending || !!retry} style={{ display: "grid", gap: "1rem", border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className="fm-h4" style={{ marginBottom: "0.5rem" }}>{isScript ? "Selected idea" : "Select up to five ideas"}</legend>
      {fixedIdea ? <p className="fm-body">{fixedIdea.title}</p> : <div style={{ display: "grid", gap: "0.5rem", maxHeight: "20rem", overflowY: "auto" }}>{ideas.map(i => <label key={i.id} className="fm-check">
        <input type="checkbox" checked={selected.includes(i.id)} disabled={!selected.includes(i.id) && selected.length >= 5} onChange={e => setSelected(current => e.target.checked ? [...current, i.id] : current.filter(id => id !== i.id))} /><span>{i.title}</span>
      </label>)}</div>}
      {!fixedIdea ? <p className="fm-meta" role="status">{selected.length} of 5 selected</p> : null}
      <Field label="Audience or topic focus (optional)"><input className="fm-field" value={focus} onChange={e => setFocus(e.target.value)} maxLength={300} /></Field>
      <div className="fm-body" style={{ display: "grid", gap: "0.5rem" }}>
        <StudioTextProviderChoice provider={provider} onChange={p => { setProvider(p); setConfirm(false); if (p === "openai") setInternetResearch(false); }} />
      </div>
      {isScript && <InternetResearchToggle ready={webReady} paid={provider === "openai"} checked={wantsWeb}
        onChange={value => { setInternetResearch(value); setConfirm(false); }} />}
      <p className="fm-meta">{wantsWeb ? "Internet research and the script brief run on your Mac subscription." : "Generation uses saved internal context."}</p>
      <label className="fm-check"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} required /><span>I authorize this {provider === "openai" ? "paid API review using the Location key and budget" : (wantsWeb || provider === "subscription") ? "review on my paired Mac subscription" : "review using the Location AI order"}. Results need human review.</span></label>
    </fieldset>
    <div className="fm-decision">
      <FormButton type="submit" variant="primary" loading={pending} disabled={!ideas.length}>{pending ? "Queuing…" : retry ? "Retry same request" : (isScript ? "Generate script brief" : "Review selected ideas")}</FormButton>
    </div>
    {error ? <p role="alert" className="fm-note">{error}</p> : null}
  </form>;
}
export function RefreshIdeaReview() {
  const router = useRouter(); const [pending, start] = useTransition();
  return <FormButton size="sm" loading={pending} onClick={() => start(() => router.refresh())}>Refresh status</FormButton>;
}
