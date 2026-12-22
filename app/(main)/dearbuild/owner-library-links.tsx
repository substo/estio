"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import { libraryLinks, type LibraryLinks } from "@/lib/build/pilot/library-links-api";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import type { LookupProduct } from "./owner-lookup-read";

export function OwnerLibraryLinks({ products }: { products: LookupProduct[] }) {
  const { pilotSetup, isDenied } = useBuildRequests();
  const [view, setView] = useState<LibraryLinks>();
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const operation = useRef<symbol | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => () => { operation.current = null; }, []);
  useLayoutEffect(() => { if (view) heading.current?.focus(); }, [view]);
  const choice = view?.features.find(f => f.id === selected && !f.linked);

  async function check(confirm: boolean) {
    if (operation.current || isDenied() || (confirm && !choice)) return;
    const token = Symbol();
    operation.current = token;
    setBusy(true);
    setNotice("");
    try {
      const result = libraryLinks.parse(await pilotSetup(confirm && choice && view
        ? { action: "confirm-library-link", fingerprint: view.fingerprint, id: choice.id }
        : { action: "review-library-links" }));
      if (token !== operation.current || isDenied()) return;
      if (!result.features.every(f => products.some(p => p.kind === "feature" && p.id === f.id &&
          p.app === "both" && p.primaryArea === "Studio" && p.name === f.name && p.revision === f.revision)) ||
          (confirm && (!view || result.head !== view.head || result.pageRevision !== view.pageRevision ||
            !result.features.some(f => f.id === choice?.id && f.linked)))) throw Error("Library link changed");
      setView(result);
      if (confirm) setNotice(choice?.name + " is linked to Library.");
    } catch (error) {
      if (token !== operation.current || isDenied()) return;
      setView(undefined);
      setNotice(error instanceof BuildRequestError && error.status === 409
        ? "The Library inventory is missing or changed. Check the page and feature records before reviewing again."
        : confirm ? "The link is unconfirmed. Review Library links again to check what was saved."
        : "Couldn’t load the Library links. Check your access and try again.");
      trigger.current?.focus();
    } finally {
      if (operation.current === token) {
        setSelected("");
        setBusy(false);
        operation.current = null;
      }
    }
  }

  return <section aria-label="Library feature links" className="mt-2 space-y-2 border-t border-form-line pt-2 text-sm [overflow-wrap:anywhere]">
    <FormButton ref={trigger} size="sm" aria-expanded={!!view} aria-disabled={busy} onClick={() => {
      if (busy) return;
      if (!view) void check(false);
      else { setView(undefined); setNotice(""); setSelected(""); }
    }}>{view ? "Close Library links" : "Review Library links"}</FormButton>
    {busy && <p role="status">Checking Library links…</p>}
    {notice && <p role="status">{notice}</p>}
    {view && <>
      <h4 tabIndex={-1} ref={heading} className="font-medium">Studio Library · Page revision {view.pageRevision}</h4>
      <p className="fm-meta">Inventory {view.head.slice(0, 9)} · Shared by Estio and Substo</p>
      <p>Link a feature you use on this page. This makes it available when filing Estio comments. It doesn’t file a comment or start work.</p>
      {view.features.some(f => f.renew) && <p role="status">The page changed. Review each earlier link before adding new links.</p>}
      {view.features.map(f => <div key={f.id} className="space-y-1">
        <p className="font-medium">{f.name}{f.linked && " · Linked"}</p>
        <p>{f.purpose}</p>
        {!f.linked && (f.renew || !view.features.some(other => other.renew)) &&
          <div className="flex flex-wrap gap-2">
            <FormButton variant={choice === f ? "primary" : "ghost"} size="sm" disabled={busy}
              onClick={() => choice === f ? void check(true) : setSelected(f.id)}>
              {choice === f ? "Confirm link to " : f.renew ? "Review earlier link to " : "Link "}{f.name}
            </FormButton>
            {choice === f && <FormButton size="sm" disabled={busy} onClick={() => setSelected("")}>Cancel</FormButton>}
          </div>}
      </div>)}
    </>}
  </section>;
}
