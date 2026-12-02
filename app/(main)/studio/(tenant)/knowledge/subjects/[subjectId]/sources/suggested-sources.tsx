"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import type { DiscoveryAction } from "@/lib/studio/knowledge-discovery";
import { discoveryPlatforms } from "@/lib/studio/knowledge-discovery-platforms";
import type { SourceSuggestion } from "@/lib/studio/knowledge-discovery-policy";
import { useKnowledgeRequestIds } from "../../../use-knowledge-request";
import { submitDiscoveryCommand } from "../../discovery-actions";

export function SuggestedSources({ locationId, subjectId, suggestions, references = [], job, canEdit, setup = false }: {
  locationId: string; subjectId: string; suggestions: SourceSuggestion[]; references?: SourceSuggestion[];
  job?: { id: string; status: string } | null; canEdit: boolean; setup?: boolean;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [requested, setRequested] = useState(false);
  const [autoApply, setAutoApply] = useState<Record<string, boolean>>({});
  const running = job?.status === "queued" || job?.status === "running";
  const visible = setup ? suggestions.slice(0, 1) : suggestions;
  const failed = (requested || setup) && ["failed", "cancelled", "dead"].includes(job?.status ?? "");

  useEffect(() => {
    if (!running) return;
    const poll = setInterval(() => router.refresh(), 3500);
    return () => clearInterval(poll);
  }, [running, router]);

  async function submit(decision?: DiscoveryAction, suggestionId?: string) {
    if (pending) return;
    const key = JSON.stringify([decision, suggestionId]);
    const requestId = ids.idFor(key);
    setPending(true);
    setMessage("");
    setError("");
    try {
      const result = await submitDiscoveryCommand(locationId, subjectId, decision && suggestionId
        ? { action: "decide", requestId, decision, suggestionId }
        : { action: "run", requestId });
      if (result.ok) {
        ids.complete(key);
        if (!decision) setRequested(true);
        else setMessage(result.data.message ?? "");
        router.refresh();
      } else setError(result.error);
    } catch { setError("The request could not be confirmed. Retry to check the same request."); }
    finally { setPending(false); }
  }

  return <section aria-labelledby="suggested-sources" className="min-w-0 space-y-3 rounded-lg border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="suggested-sources" className="font-semibold">Suggested sources</h2>
      {canEdit && <Button type="button" variant="outline" className="min-h-11" disabled={pending || running}
        onClick={() => void submit()}>Find more sources</Button>}
    </div>
    {running && <p role="status" className="text-sm text-muted-foreground">{job?.status === "queued" ? "Waiting for the paired Mac…" : "Finding sources on the paired Mac…"}</p>}
    {error || failed ? <p role="alert" className="text-sm text-destructive">{error || "Discovery ended before saving results. Try Find more sources again."}</p> : null}
    {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    {!suggestions.length && !running && <p className="text-sm text-muted-foreground">No new suggestions.</p>}
    {setup && suggestions.length > 0 && <p className="text-sm text-muted-foreground">How should Studio handle this source? {suggestions.length > 1 ? `${suggestions.length} suggestions to review.` : ""}</p>}
    {Object.entries(discoveryPlatforms).map(([platform, label]) => {
      const group = visible.filter(source => source.platform === platform);
      if (!group.length) return null;
      return <section key={platform} className="space-y-2">
        <h3 className="text-sm font-medium">{label}</h3>
        <ul className="space-y-2">{group.map(source => <li key={source.id} className="min-w-0 space-y-2 rounded-md border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <a className="line-clamp-2 min-w-0 max-w-full [overflow-wrap:anywhere] font-medium text-primary underline-offset-2 hover:underline" href={source.url} title={source.url} target="_blank" rel="noreferrer">{source.title}</a>
            {source.handle && <span className="min-w-0 max-w-full [overflow-wrap:anywhere] text-xs text-muted-foreground">{source.handle}</span>}
            {!source.watchable && <span className="rounded border px-1.5 text-xs text-muted-foreground">Can’t watch yet</span>}
          </div>
          <p className="[overflow-wrap:anywhere]">{source.why_relevant}</p>
          <p className="[overflow-wrap:anywhere] text-xs text-muted-foreground">
            <span className="capitalize">{source.authority}</span>{source.activity_hint ? ` · ${source.activity_hint}` : ""}
          </p>
          {source.sample_evidence.quote && <p className="[overflow-wrap:anywhere] text-xs text-muted-foreground">“{source.sample_evidence.quote}”{" "}
            <a className="text-primary underline" href={source.sample_evidence.url} target="_blank" rel="noreferrer">Sample evidence</a></p>}
          {canEdit && source.watchable && <label className="inline-flex min-h-11 items-center gap-2">
            <Switch checked={Boolean(autoApply[source.id])} disabled={pending}
              aria-label={`Automatic approval for ${source.title}`}
              onCheckedChange={checked => setAutoApply(current => ({ ...current, [source.id]: checked }))} />
            {autoApply[source.id] ? "Apply automatically" : "Ask me first"}
          </label>}
          {canEdit && <div className="flex flex-wrap gap-2">
            {source.watchable
              ? <Button variant="outline" className="min-h-11" disabled={pending}
                onClick={() => void submit(autoApply[source.id] ? "auto" : "ask", source.id)}>Add source</Button>
              : <Button variant="outline" className="min-h-11" disabled={pending} onClick={() => void submit("reference", source.id)}>Save as reference</Button>}
            <Button variant="ghost" className="min-h-11" disabled={pending} onClick={() => void submit("dismiss", source.id)}>{setup ? "Skip" : "Dismiss"}</Button>
          </div>}
        </li>)}</ul>
      </section>;
    })}
    {references.length > 0 && <details className="text-sm">
      <summary className="cursor-pointer font-medium">Saved references ({references.length})</summary>
      <ul className="mt-2 space-y-2">{references.map(source => <li key={source.id} className="[overflow-wrap:anywhere]">
        <a className="text-primary underline" href={source.url} title={source.url} target="_blank" rel="noreferrer">{source.title}</a> <span className="text-muted-foreground">· {discoveryPlatforms[source.platform]}</span>
      </li>)}</ul>
    </details>}
  </section>;
}
