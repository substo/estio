"use client";

import {useState} from "react";
import {FormButton} from "@/components/form";
import type {LookupProduct} from "./owner-lookup-read";

// Keep the same pilot identities as the Library link editor. A draft can
// request context without creating a catalog link or filing a comment.
const libraryIds = new Set(["studio-library", "studio-source-import", "studio-source-search"]
  .map(id => "pilot-20261220-" + id));
export function libraryDraftProducts(products: LookupProduct[]) {
  return products.filter(p => p.kind === "feature" && p.app === "both" &&
    p.primaryArea === "Studio" && libraryIds.has(p.id));
}

export function LibraryTargetDraft({target, products, busy, occupied, prepare, dismiss}: {
  target: string; products: LookupProduct[]; busy: boolean; occupied: boolean;
  prepare: (item?: LookupProduct) => void; dismiss: () => void;
}) {
  const [selection, select] = useState("");
  const options = libraryDraftProducts(products);
  const key = (item: LookupProduct) => item.id + ":" + item.revision;
  const item = options.find(p => key(p) === selection);
  const stale = !!selection && !item;
  return <section aria-label="Library selection" className="space-y-2 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
    <strong>Reviewer-reported · {target}</strong>
    <p>Prepare a Review plan draft. Add your change before sending. No Library content is attached.</p>
    {!!options.length && <label className="fm-label">Product context
      <select className="fm-field max-w-full" value={selection} disabled={busy || occupied}
        onChange={event => select(event.target.value)}>
        <option value="">No feature</option>
        {options.map(p => <option key={key(p)} value={key(p)}>{p.name} · revision {p.revision}</option>)}
      </select>
    </label>}
    {stale && <p role="alert">This feature changed. Choose again or remove the selection.</p>}
    <div className="flex flex-wrap gap-2">
      <FormButton type="button" size="sm" disabled={busy || occupied || stale} onClick={() => prepare(item)}>
        {occupied ? "Finish the open draft first" : "Use selected target"}
      </FormButton>
      <FormButton type="button" size="sm" variant="ghost" onClick={dismiss}>Dismiss target</FormButton>
    </div>
  </section>;
}
