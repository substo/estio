"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { directRecord } from "@/lib/build/pilot/rule-api";
import { ProductRuleEditor } from "./owner-product-rule";
import { FormButton } from "@/components/form";
import { ownerMemoryTarget, type OwnerMemoryTarget } from "@/lib/build/product-memory-api";
import type { OverviewCitation } from "@/lib/build/product-overview-api";
import { useBuildRequests } from "./access-boundary";
import { scopeName } from "./memory-citation";
import { readMemoryPage, type MemoryPage, type MemoryRow } from "./memory-page";
import { useLookupRead, type LookupProduct } from "./owner-lookup-read";

export type HistoryVisit = { scope: OwnerMemoryTarget["app"]; citation?: OverviewCitation };
type HistoryResult = { page: MemoryPage; cited?: MemoryRow };

export function LookupHistory({ product, visit, refresh, close, ruleRecorded }: {
  ruleRecorded?: () => void;
  product: LookupProduct; visit: HistoryVisit; refresh: () => void; close: () => void;
}) {
  const { productMemory } = useBuildRequests();
  const { result, run, clear } = useLookupRead<HistoryResult>(refresh);
  const [cursor, setCursor] = useState(0);
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const { citation, scope } = visit;

  const load = useCallback((after: number, find?: OverviewCitation) => run(async current => {
    const target = ownerMemoryTarget.parse({ subjectId: product.id, nodeRevision: product.revision, kind: product.kind, app: scope });
    for (let position = after; current();) {
      const value = await productMemory({ action: "read", target, ...(position > 0 && { afterPosition: position }) });
      if (!current()) break;
      const page = readMemoryPage(value, target, position);
      if (!page) break;
      const cited = find && page.rows.find(row => row.recordId === find.recordId && row.revision === find.revision);
      if (!find || cited || page.next === null) return { page, cited };
      position = page.next;
    }
    throw new Error("Unusable Product history");
  }), [product, productMemory, run, scope]);

  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { void load(cursor, citation); }, [citation, cursor, load]);
  function move(position: number) {
    heading.current?.focus();
    clear();
    setCursor(position);
  }

  const ready = result?.status === "ready" ? result.value : undefined;
  const next = ready?.page.next ?? null;
  return <section aria-labelledby={title} className="space-y-3 rounded-lg bg-form-soft p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 id={title} tabIndex={-1} ref={heading} className="font-semibold">{scopeName[scope]} decisions and feedback</h4>
      <FormButton size="sm" variant="ghost" onClick={close}>Close history</FormButton>
    </div>
    {result?.status === "loading" && <p role="status">{citation ? "Finding cited revision…" : "Loading history…"}</p>}
    {result?.status === "error" && <>
      <p role="alert">Couldn’t load the decisions and feedback.</p>
      <FormButton size="sm" onClick={() => { heading.current?.focus(); void load(cursor, citation); }}>Retry history</FormButton>
    </>}
    {citation && ready && (ready.cited ?
      <div className="space-y-2">
        <h5 role="status" className="font-medium">Cited revision</h5>
        <HistoryEntry row={ready.cited} />
      </div> : <p role="status">The cited revision is unavailable in this history.</p>)}
    {!citation && ready && (ready.page.items.length ? <>
      <p role="status" className="text-muted-foreground">
        History entries {ready.page.items[0].position}–{ready.page.items.at(-1)?.position}
      </p>
      <ol className="space-y-2">
        {ready.page.items.map(row => <li key={row.eventId}>
          <HistoryEntry row={row} />
          {ruleRecorded && scope!=="both" && row.current && row.head && row.status==="accepted" &&
            directRecord.safeParse(row.recordId).success && row.eventId.startsWith("direct-accept-") &&
            <ProductRuleEditor product={product} app={scope} previous={row} onRecorded={ruleRecorded} />}
        </li>)}
      </ol>
      <div className="flex flex-wrap gap-2">
        {cursor > 0 && <FormButton size="sm" onClick={() => move(Math.max(0, cursor - 20))}>Previous history page</FormButton>}
        {next !== null && <FormButton size="sm" onClick={() => move(next)}>Next history page</FormButton>}
      </div>
    </> : <p>No decisions or feedback recorded in this scope.</p>)}
  </section>;
}

function HistoryEntry({ row }: { row: MemoryRow }) {
  const kind = { feedback: "Original feedback", decision: "Decision", goal: "Goal" }[row.kind];
  return <div className="space-y-1 rounded-md bg-form-surface p-3 [overflow-wrap:anywhere]">
    <p className="font-medium">{kind} · {row.status} · revision {row.revision}</p>
    {row.status==="accepted" && row.activeRevision!==null && row.activeRevision>row.revision &&
      <p className="text-sm text-form-muted">Superseded by revision {row.activeRevision}</p>}
    <p className="font-mono text-xs">Record {row.recordId}</p>
    <p className="whitespace-pre-wrap">{row.text}</p>
    <p className="whitespace-pre-wrap"><span className="font-medium">Reason</span> · {row.reason}</p>
    {row.feedback && <p className="text-xs">Original feedback · Record {row.feedback.recordId} · revision {row.feedback.revision}</p>}
    <time dateTime={row.at} className="text-xs text-muted-foreground">{new Date(row.at).toLocaleString()}</time>
  </div>;
}
