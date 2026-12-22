"use client";

import { useId } from "react";
import { FormButton } from "@/components/form";
import type { PlaybookRule } from "@/lib/build/owner-panels-api";
import { useBuildRequests } from "./access-boundary";
import { readMemoryPage } from "./memory-page";
import { useLookupRead, type LookupProduct } from "./owner-lookup-read";

type Evidence = { reason: string; feedback: string; feedbackReason: string };

export function PlaybookSource({rule, products, refresh}: {
  rule: PlaybookRule; products: LookupProduct[]; refresh: () => void;
}) {
  const { productMemory } = useBuildRequests();
  const { result, clear, run } = useLookupRead<Evidence | null>(refresh);
  const region = useId();
  if (!rule.source) return null;
  const { target, position, revision } = rule.source;
  const current = products.some(p => p.id === target.subjectId && p.kind === target.kind &&
    p.name === rule.name && p.revision === target.nodeRevision && (p.app === "both" || p.app === rule.app));
  if (!current) return <p className="mt-2">Product details changed. Reload the workspace to check this source.</p>;

  function read() {
    void run(async () => {
      // Read the accepted revision and its original in a single authorized snapshot.
      const afterPosition = position - 1;
      const page = readMemoryPage(await productMemory({action:"read",target,afterPosition}), target, afterPosition);
      if (!page) return null;
      const accepted = page.items[0];
      if (!accepted || accepted.status !== "accepted" || accepted.kind !== rule.kind ||
          accepted.text !== rule.text || accepted.at !== rule.acceptedAt || accepted.revision !== revision ||
          !accepted.current || !accepted.feedback) return null;
      const citation = accepted.feedback;
      const original = page.rows.find(row => row.kind === "feedback" && row.recordId === citation.recordId &&
        row.revision === citation.revision);
      if (!original) return null;
      return {reason:accepted.reason,feedback:original.text,feedbackReason:original.reason};
    });
  }

  const evidence = result?.status === "ready" && result.value;
  return <div className="mt-2 space-y-2">
    <FormButton size="sm" aria-expanded={!!result} aria-controls={region}
      onClick={result ? clear : read}>{result ? "Hide source" : "View reason and feedback"}</FormButton>
    <div hidden={!result} id={region} className="space-y-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
      {result?.status === "loading" && <p role="status">Checking the approved revision…</p>}
      {result?.status === "error" && <p role="alert">Couldn’t load the source. Refresh Playbook and try again.</p>}
      {result?.status === "ready" && !evidence && <p role="status">This revision could not be confirmed. Refresh Playbook.</p>}
      {evidence && <>
        <p className="font-medium">Reason · revision {revision}</p>
        <p>{evidence.reason}</p>
        <p className="font-medium">Original project feedback</p>
        {evidence.feedback === rule.text && evidence.feedbackReason === evidence.reason
          ? <p>The original feedback matches this wording and reason.</p>
          : <><p>{evidence.feedback}</p><p>{evidence.feedbackReason}</p></>}
      </>}
    </div>
  </div>;
}
