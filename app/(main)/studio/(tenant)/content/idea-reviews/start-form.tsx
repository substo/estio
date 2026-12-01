"use client";
import { InternetResearchToggle, useInternetResearch } from "../../../_components/internet-research-toggle";
import { StudioTextProviderChoice } from "../../../_components/text-provider-choice";
import { studioTextConsent, type StudioTextProvider } from "@/lib/studio/text-provider";
import { useStudioTenantHeaders } from "../../../_components/studio-tenant-context";
import { useState } from "react";
import { useRouter } from "next/navigation";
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
  return <form onSubmit={submit} className="space-y-4 rounded-xl border p-5 text-sm">
    <fieldset disabled={pending || !!retry} className="space-y-4">
      <legend className="font-medium">{isScript ? "Selected idea" : "Select up to five ideas"}</legend>
      {fixedIdea ? <p>{fixedIdea.title}</p> : <div className="max-h-80 space-y-2 overflow-y-auto">{ideas.map(i => <label key={i.id} className="flex items-start gap-2">
        <input type="checkbox" checked={selected.includes(i.id)} disabled={!selected.includes(i.id) && selected.length >= 5} onChange={e => setSelected(current => e.target.checked ? [...current, i.id] : current.filter(id => id !== i.id))} />{i.title}
      </label>)}</div>}
      {!ideas.length ? <p>Add an unarchived idea in the content pipeline first.</p> : null}
      <label className="block space-y-1"><span>Audience or topic focus (optional)</span><input value={focus} onChange={e => setFocus(e.target.value)} maxLength={300} className="block w-full rounded-md border bg-background p-2" /></label>
      <StudioTextProviderChoice provider={provider} onChange={p => { setProvider(p); setConfirm(false); if (p === "openai") setInternetResearch(false); }} />
      {isScript && <InternetResearchToggle ready={webReady} paid={provider === "openai"} checked={wantsWeb}
        onChange={value => { setInternetResearch(value); setConfirm(false); }} />}
      <p className="text-muted-foreground">{wantsWeb ? "Internet research and the script brief run on your Mac subscription." : "Generation uses saved internal context."}</p>
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} required /><span>I authorize this {provider === "openai" ? "paid API review using the Location key and budget" : (wantsWeb || provider === "subscription") ? "review on my paired Mac subscription" : "review using the Location AI order"}. Results require human review.</span></label>
    </fieldset>
    <button disabled={pending || !ideas.length} className="rounded-md border px-3 py-2 disabled:opacity-50">{pending ? "Queuing…" : retry ? "Retry same request" : (isScript ? "Generate script brief" : "Review selected ideas")}</button>
    {error ? <p role="alert" className="text-destructive">{error}</p> : null}
  </form>;
}
export function RefreshIdeaReview() { const router = useRouter(); return <button className="rounded-md border px-3 py-2 text-sm" onClick={() => router.refresh()}>Refresh status</button>; }
