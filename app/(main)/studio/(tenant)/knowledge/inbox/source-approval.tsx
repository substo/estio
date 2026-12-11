"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { KnowledgeUpdateEvidence } from "@/lib/studio/knowledge-screens-data";
import { useKnowledgeRequestIds } from "../use-knowledge-request";
import { alwaysApplyFromSource } from "./actions";

/**
 * Where the evidence comes from and whether its updates need review. An owner who trusts a source switches it to
 * "Apply automatically" here, so its future updates stop arriving in the inbox and show under Applied automatically.
 */
export function SourceApproval({ locationId, subjectId, evidence, canDecide }: {
  locationId: string; subjectId: string; evidence: KnowledgeUpdateEvidence[]; canDecide: boolean;
}) {
  const watches = [...new Map(evidence.flatMap(entry => entry.watch ? [[entry.watch.id, { watch: entry.watch, title: entry.title }] as const] : [])).values()];
  if (!watches.length) return null;
  return <section aria-label="Source approval" className="space-y-1">
    <h3 className="text-[length:var(--studio-text-label)] font-medium text-[color:var(--studio-muted)]">Source approval</h3>
    <ul className="space-y-1">{watches.map(({ watch, title }) => <li key={watch.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[length:var(--studio-text-compact)]">
      <span className="min-w-0 break-words font-medium">{title}</span>
      <span className="studio-status" data-status={watch.trust_auto_apply ? "Apply automatically" : "Ask me first"}>{watch.trust_auto_apply ? "Apply automatically" : "Ask me first"}</span>
      {!watch.enabled ? <span className="text-[color:var(--studio-muted)]">Source paused</span> : null}
      {canDecide && !watch.trust_auto_apply ? <AlwaysApply locationId={locationId} subjectId={subjectId} watchId={watch.id} title={title} /> : null}
    </li>)}</ul>
  </section>;
}

function AlwaysApply({ locationId, subjectId, watchId, title }: { locationId: string; subjectId: string; watchId: string; title: string }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (pending || saved) return;
    setPending(true);
    setError("");
    try {
      const result = await alwaysApplyFromSource(locationId, { subjectId, watchId, requestId: ids.idFor(watchId) });
      if (!result.ok) { setError(result.error); return; }
      ids.complete(watchId);
      setSaved(true);
      router.refresh();
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <Button type="button" size={null} variant={null} className="studio-action studio-action-compact" aria-label={`Always apply from this source: ${title}`}
      disabled={pending || saved} onClick={() => void submit()}>
      {pending ? "Saving…" : saved ? "Approval mode saved" : "Always apply from this source"}
    </Button>
    {error ? <span role="alert" className="basis-full text-destructive">{error}</span> : null}
  </>;
}
