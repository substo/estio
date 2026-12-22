"use client";

import { useId, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import { ownerOverview, type OverviewCitation } from "@/lib/build/product-overview-api";
import { useBuildRequests } from "./access-boundary";
import { LookupHistory } from "./owner-lookup-history";
import { useLookupRead } from "./owner-lookup-read";
import { scopeName } from "./memory-citation";
import { compareRules, type Comparison, type PlanRules } from "./plan-rule-comparison";

export function PlanRuleCheck({baseline,refresh}: {baseline: PlanRules; refresh: () => void}) {
  const {product,app} = baseline;
  const {productMemory} = useBuildRequests();
  const {result,run,clear} = useLookupRead<Comparison | null>(refresh);
  const [selected,select] = useState<{citation: OverviewCitation; button: HTMLButtonElement}>();
  const region = useId();
  const opener = useRef<HTMLButtonElement>(null);

  function check() {
    select(undefined);
    void run(async () => {
      const current = ownerOverview.parse(await productMemory({action:"overview",
        target:{id:product.id,revision:product.revision,app}}));
      return compareRules(baseline,current) ?? null;
    });
  }
  function close() {
    select(undefined);
    clear();
    opener.current?.focus();
  }
  function citation(label: string, ref: OverviewCitation) {
    return <FormButton size="sm" onClick={event => select({citation:ref,button:event.currentTarget})}>
      {label} · revision {ref.revision}
    </FormButton>;
  }
  const data = result?.status === "ready" && result.value;
  return <div className="space-y-2 [overflow-wrap:anywhere]">
    <FormButton ref={opener} size="sm" aria-expanded={!!result} aria-controls={region} onClick={result ? close : check}>
      {result ? "Close comparison" : "Compare approved rules"}
    </FormButton>
    <section id={region} hidden={!result} aria-label="Plan rule comparison" className="space-y-2 rounded-xl bg-form-soft p-3">
      <p className="font-semibold">{product.name} · {scopeName[app]}</p>
      {baseline.match === "advisory" && <p>Suggested when planning. A new search may match another product.</p>}
      {result?.status === "loading" && <p role="status">Checking current rules…</p>}
      {result && result.status !== "loading" && !data &&
        <p role="status">Couldn’t confirm the full comparison. Check the current rules in Product.</p>}
      {data && <>
        {!!data.differences.length && <p role="status">When planned → Last check</p>}
        {!data.differences.length && <p role="status">The approved rules match the plan. Other evidence or work may have changed.</p>}
        {data.overlap && <p>Check both the shared rules and the edition rules before continuing.</p>}
        {data.differences.map(({before,now}) => {
          const ref = now.citation;
          const kind = now.kind === "decision" ? "decision" : "goal";
          return <div key={JSON.stringify([ref.app,ref.recordId])} className="space-y-2 rounded-lg bg-form-surface p-3">
            <p className="font-medium">{before ? "Revised" : "New"} {kind} · {scopeName[ref.app]}</p>
            {before && <>
              <p className="whitespace-pre-wrap">{before.text === now.text ? "Wording unchanged." : before.text}</p>
              {citation("Earlier "+kind,{...ref,revision:before.decision.revision})}
            </>}
            <p className="font-medium whitespace-pre-wrap">{now.text}</p>
            <p className="whitespace-pre-wrap">Reason · {now.reason}</p>
            <div className="flex flex-wrap gap-2">
              {citation("Current "+kind,ref)}
              {citation("Source feedback",now.feedbackCitation)}
            </div>
          </div>;
        })}
        {selected && <LookupHistory key={JSON.stringify(selected.citation)} product={product}
          visit={{scope:selected.citation.app,citation:selected.citation}} refresh={refresh}
          close={() => { selected.button.focus(); select(undefined); }} />}
        <p className="text-form-muted">The task stays on hold. A new plan checks which approved rules AI can use.</p>
      </>}
      {result && result.status !== "loading" && <FormButton size="sm" onClick={check}>Check rules again</FormButton>}
    </section>
  </div>;
}
