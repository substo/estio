"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCommittedCallback } from "./use-committed-callback";
import { FormButton, FormPage, FormScope } from "@/components/form";
import type { OwnerLookup } from "@/lib/build/owner-lookup-api";
import { parseProductHash, productLinkQuery, productLinkResult, type ProductLinkQuery, type ProductLinkResult } from "@/lib/build/product-links";
import type { OverviewCitation } from "@/lib/build/product-overview-api";
import { UnexpectedBuildStatus, useBuildRequests } from "./access-boundary";
import { scopeName } from "./memory-citation";
import { LookupOverview, LookupPreview } from "./owner-lookup-evidence";
import { LookupHistory, type HistoryVisit } from "./owner-lookup-history";
import { parseLookup, useLookupRead, type LookupEdition, type LookupProduct } from "./owner-lookup-read";
import { PilotSetup } from "./pilot-setup";
import { editionName } from "./talk-selection";

const editions = ["estio", "substo"] as const;
const visibleIn = (product: LookupProduct, app?: LookupEdition) => !app || product.app === "both" || product.app === app;
const nameText = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

function lookupQuery(text: string): ProductLinkQuery | undefined {
  const value = text.trim();
  if (!value) return;
  if (value.startsWith("#") || value.startsWith("/") || /^[a-z][a-z\d+.-]*:\/\//i.test(value)) {
    let hash = value;
    if (!value.startsWith("#")) {
      try {
        const url = new URL(value, window.location.origin);
        if (url.origin !== window.location.origin || url.pathname !== "/dearbuild" || url.search ||
          url.username || url.password) return;
        hash = url.hash;
      } catch {
        return;
      }
    }
    if (parseProductHash(hash)?.kind === "subject") return { hash };
    return;
  }
  const query = { alias: value };
  if (productLinkQuery.safeParse(query).success) return query;
}

export function OwnerLookupView({ initial, pilotSetup }: { initial: OwnerLookup; pilotSetup?: boolean }) {
  const { readWorkspace, invalidateWorkspace, isDenied } = useBuildRequests();
  const [catalog, setCatalog] = useState(initial);
  const [reload, setReload] = useState<"loading" | "failed" | "done">();
  const [draft, setDraft] = useState("");
  const [app, setApp] = useState<LookupEdition>();
  const reloading = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const refresh = useCallback(async () => {
    if (reloading.current || isDenied()) return;
    reloading.current = true;
    heading.current?.focus();
    setReload("loading");
    try {
      const lookup = parseLookup(await readWorkspace());
      if (isDenied()) return;
      if (!lookup) return invalidateWorkspace();
      setCatalog(lookup);
      setReload("done");
    } catch (error) {
      if (isDenied()) return;
      if (error instanceof SyntaxError || error instanceof UnexpectedBuildStatus) invalidateWorkspace();
      else setReload("failed");
    } finally {
      reloading.current = false;
    }
  }, [invalidateWorkspace, isDenied, readWorkspace]);

  return <FormScope frame className="min-h-dvh">
    <FormPage width="page" frame={false} className="min-w-0 grid-cols-1 [overflow-wrap:anywhere]">
      <header className="fm-page-head">
        <h1 className="fm-title fm-title--compact">DearBuild</h1>
        <p className="text-sm text-muted-foreground">{pilotSetup ? "Private pilot · Lookup with setup" : "Private pilot · Read-only"}</p>
      </header>
      {pilotSetup && <PilotSetup onFeaturesConfirmed={() => void refresh()} />}
      <section aria-labelledby="lookup-products-title" className="min-w-0 space-y-3">
        <h2 id="lookup-products-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">Product</h2>
        {reload === "loading" && <p role="status">Product changed. Refreshing records…</p>}
        {reload === "failed" && <>
          <p role="alert">Couldn’t refresh Product.</p>
          <FormButton size="sm" onClick={() => void refresh()}>Retry Product refresh</FormButton>
        </>}
        {reload === "done" && <p role="status">Product refreshed. Select the current record to check its guidance.</p>}
        {(!reload || reload === "done") && <LookupProducts products={catalog.products} refresh={refresh}
          followInitialLink={!reload} app={app} setApp={setApp} draft={draft} setDraft={setDraft} />}
      </section>
    </FormPage>
  </FormScope>;
}

function LookupProducts({ products, refresh, followInitialLink, app, setApp, draft, setDraft }: {
  products: LookupProduct[]; refresh: () => void; followInitialLink: boolean;
  app: LookupEdition | undefined; setApp: (app?: LookupEdition) => void; draft: string; setDraft: (draft: string) => void;
}) {
  const { readProductLink, isDenied } = useBuildRequests();
  const { result, clear, run } = useLookupRead<ProductLinkResult>(refresh);
  const [input, setInput] = useState("");
  const [invalidLink, setInvalidLink] = useState(false);
  const [product, setProduct] = useState<LookupProduct>();
  const [history, setHistory] = useState<{
    visit: HistoryVisit; product: LookupProduct; fromPreview: boolean; opener: HTMLElement | null; version: number;
  }>();
  const searchField = useRef<HTMLInputElement>(null);
  const selectionHeading = useRef<HTMLHeadingElement>(null);
  const lastProduct = useRef<LookupProduct | undefined>(undefined);
  const listRows = useRef(new Map<string, HTMLButtonElement>());
  const selectionEdition = product && (product.app === "both" ? app : product.app);
  const query = lookupQuery(input);
  const name = query && "alias" in query ? nameText(query.alias) : "";
  const listed = products.filter(item => visibleIn(item, app)).map(item => ({
    item, nameMatch: !!name && nameText(item.name).includes(name),
  }));
  const matches = listed.filter(row => row.nameMatch);
  const rows = matches.length ? [...matches, ...listed.filter(row => !row.nameMatch)] : listed;

  useLayoutEffect(() => {
    if (product !== lastProduct.current && !history) selectionHeading.current?.focus();
    lastProduct.current = product;
  }, [product, history]);
  function chooseProduct(item: LookupProduct) {
    setHistory(undefined);
    setProduct(item);
    if (product === item) selectionHeading.current?.focus();
  }

  function filter(edition?: LookupEdition) {
    clear();
    setInvalidLink(false);
    setApp(edition);
    setHistory(undefined);
    if (product && !visibleIn(product, edition)) setProduct(undefined);
  }

  async function find(query: ProductLinkQuery, edition?: LookupEdition) {
    clear();
    setInvalidLink(false);
    const resolved = await run(async () => {
      const link = productLinkResult.parse(await readProductLink({ ...query, ...(edition && { app: edition }) }));
      if (link.kind === "job" || link.kind === "display") throw new Error("Unusable Product link");
      if (link.kind === "subject" && !products.some(item =>
        item.id === link.id && item.primaryArea === link.primaryArea && visibleIn(item, edition)))
        throw new Error("Unlisted Product link");
      return link;
    });
    if (resolved?.kind === "subject") {
      const item = products.find(candidate => candidate.id === resolved.id);
      if (item) chooseProduct(item);
    }
  }

  function submit(edition = app) {
    if (query) void find(query, edition);
    else {
      clear();
      setInvalidLink(true);
    }
  }

  const followHash = useCommittedCallback(() => {
    const hash = window.location.hash;
    if (products.length && parseProductHash(hash)?.kind === "subject") {
      setInput(hash);
      void find({ hash }, app);
    }
  });
  useEffect(() => {
    if (followInitialLink) followHash();
    const onHashChange = () => followHash();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [followInitialLink, followHash]);

  function openHistory(item: LookupProduct, visit: HistoryVisit, fromPreview = false) {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHistory(previous => ({ visit, product: item, fromPreview, opener, version: (previous?.version ?? 0) + 1 }));
  }

  function openCitation(citation: OverviewCitation, item: LookupProduct, fromPreview = false) {
    if (isDenied() || citation.subjectId !== item.id || !visibleIn(item, app) ||
      (citation.app === "both" ? item.app !== "both" : citation.app !== (selectionEdition ?? app))) return;
    if (result?.status === "loading") clear();
    openHistory(item, { scope: citation.app, citation }, fromPreview);
  }

  function clearPreviewHistory() {
    setHistory(previous => previous?.fromPreview ? undefined : previous);
  }

  const historyPanel = history && <LookupHistory key={history.version} product={history.product} visit={history.visit}
    refresh={refresh} close={() => {
      setHistory(undefined);
      if (history.opener?.isConnected) history.opener.focus();
      else selectionHeading.current?.focus();
    }} />;
  const linkState = result?.status === "ready" ? result.value.kind : undefined;
  return <>
    {(products.length > 0 || draft) && <div className="flex flex-wrap items-end gap-3">
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Edition</span>
        <select className="fm-field block" value={app ?? ""} onChange={event => {
          const value = event.target.value;
          filter(value === "estio" || value === "substo" ? value : undefined);
        }}>
          <option value="">All editions</option>
          {editions.map(edition => <option key={edition} value={edition}>{editionName[edition]}</option>)}
        </select>
      </label>
      {products.length > 0 && <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        submit();
      }}>
        <label className="block min-w-0 space-y-1 text-sm">
          <span className="font-medium">Name, alias or subject link</span>
          <input type="search" ref={searchField} className="fm-field block w-full" value={input} onChange={event => {
            clear();
            setInvalidLink(false);
            setInput(event.target.value);
          }} />
        </label>
        <FormButton type="submit" size="sm">Find product</FormButton>
      </form>}
    </div>}
    {invalidLink && <p role="alert">Enter a product name, alias or link that begins with #!subject/.</p>}
    {result?.status === "loading" && <p role="status">Finding product…</p>}
    {result?.status === "error" && <p role="alert">Couldn’t find a confirmed product for this link. Check the entry and try again.</p>}
    {linkState === "choose-app" && <div className="flex flex-wrap items-center gap-2">
      <p role="status">Choose an edition to find this product.</p>
      {editions.map(edition => <FormButton key={edition} size="sm" onClick={() => {
        searchField.current?.focus();
        filter(edition);
        submit(edition);
      }}>Find in {editionName[edition]}</FormButton>)}
    </div>}
    {linkState === "review" && <p role="status">This link needs review before DearBuild can identify a product.</p>}
    {linkState === "unknown" && <p role="status">
      {matches.length ? "No approved alias matches this entry." : "No confirmed product matches this entry."}
    </p>}
    {matches.length > 0 && <p role="status" className="text-sm font-medium">
      {matches.length} current name {matches.length === 1 ? "match" : "matches"}.
    </p>}
    {listed.length ? <ul aria-label="Confirmed products" className="divide-y divide-form-line rounded-lg border border-form-line">
      {rows.map(({ item, nameMatch }) => <li key={item.id} className={nameMatch ? "bg-form-soft" : undefined}>
        <FormButton size="sm" variant="ghost" className="!h-auto min-h-11 w-full !justify-start !whitespace-normal rounded-none !px-3 !py-2 text-left"
          ref={element => { if (element) listRows.current.set(item.id, element); else listRows.current.delete(item.id); }}
          aria-expanded={product === item} aria-controls={product === item ? "lookup-product-details" : undefined}
          onClick={() => {
            if (result?.status === "loading") clear();
            if (product === item) {
              setProduct(undefined);
              setHistory(undefined);
            } else chooseProduct(item);
          }}>
          <span className="min-w-0">
            <span className="block font-medium">{item.name}</span>
            <span className="block text-xs text-muted-foreground">{item.primaryArea} · {scopeName[item.app]} · {item.kind}</span>
            {nameMatch && <span className="block text-xs text-muted-foreground">ID {item.id}</span>}
          </span>
        </FormButton>
      </li>)}
    </ul> : <p>{products.length ? "No confirmed products in this edition." : "No confirmed products yet."}</p>}

    {!products.length && <p className="text-sm text-muted-foreground">
      Search and guidance are available after the first feature or process is confirmed. This view cannot create or approve records.
    </p>}

    {product && <section id="lookup-product-details" aria-labelledby="lookup-selection-title" className="space-y-3 rounded-lg border border-form-line p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          {(input.trim() || invalidLink) && <p className="text-xs text-muted-foreground">Open product</p>}
          <h3 id="lookup-selection-title" ref={selectionHeading} tabIndex={-1} className="text-base font-semibold">{product.name}</h3>
          <p className="text-muted-foreground">{scopeName[product.app]} · Product revision {product.revision}</p>
        </div>
        <FormButton size="sm" variant="ghost" onClick={() => {
          if (result?.status === "loading") clear();
          listRows.current.get(product.id)?.focus();
          setProduct(undefined);
          setHistory(undefined);
        }}>Close product</FormButton>
      </div>
      {selectionEdition ? <LookupOverview key={`${product.id}:${product.revision}:${selectionEdition}`}
        product={product} app={selectionEdition} refresh={refresh} openCitation={citation => openCitation(citation, product)} /> :
        <div className="flex flex-wrap items-center gap-2">
          <p>Choose an edition for this shared product.</p>
          {editions.map(edition => <FormButton key={edition} size="sm" onClick={() => {
            selectionHeading.current?.focus();
            filter(edition);
          }}>{editionName[edition]}</FormButton>)}
        </div>}
      <div className="flex flex-wrap gap-2">
        {selectionEdition && <FormButton size="sm" onClick={() => openHistory(product, { scope: selectionEdition })}>
          Decisions and feedback
        </FormButton>}
        {product.app === "both" && <FormButton size="sm" onClick={() => openHistory(product, { scope: "both" })}>
          Shared decisions and feedback
        </FormButton>}
      </div>
      {historyPanel}
    </section>}

    {(products.length > 0 || draft) && <LookupPreview key={`${product?.id ?? ""}:${product?.revision ?? ""}:${app ?? ""}`}
      app={selectionEdition ?? app} product={product} products={products} draft={draft} setDraft={setDraft}
      refresh={refresh} clearPreviewHistory={clearPreviewHistory}
      openCitation={(citation, item) => openCitation(citation, item, true)}
      selectSuggestion={item => {
        if (isDenied()) return;
        if (result?.status === "loading") clear();
        chooseProduct(item);
      }} />}
    {!product && historyPanel}
  </>;
}
