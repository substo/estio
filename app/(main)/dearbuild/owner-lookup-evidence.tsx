"use client";

import { useCallback, useEffect, type ReactNode } from "react";
import { FormButton } from "@/components/form";
import { ownerBriefingPreview, ownerBriefingPreviewRequest, type OwnerBriefingPreview } from "@/lib/build/briefing-preview-api";
import { differences } from "@/lib/build/library-check-api";
import { readWithLibraryCheck, type CheckedRead } from "@/lib/build/library-owner-check-api";
import { briefingLimits } from "@/lib/build/briefing-query";
import { ownerOverview, ownerOverviewRequest, type OverviewCitation, type OwnerOverview } from "@/lib/build/product-overview-api";
import { useBuildRequests } from "./access-boundary";
import { matchesProduct, useLookupRead, type LookupEdition, type LookupProduct } from "./owner-lookup-read";
import { OverviewSections } from "./product-overview";
import { PreviewEvidence } from "./talk-preview";
import { editionName } from "./talk-selection";

export function LookupOverview({ product, askWork, savedIdeas, app, refresh, openCitation, clearPreview, reviewingDifference }: {
  askWork?: ReactNode;
  savedIdeas?: ReactNode;
  reviewingDifference?: boolean;
  clearPreview: () => void;
  product: LookupProduct; app: LookupEdition; refresh: () => void; openCitation: (citation: OverviewCitation) => void;
}) {
  const { productEvidence } = useBuildRequests();
  const { result, run } = useLookupRead<CheckedRead<OwnerOverview>>(refresh);
  const load = useCallback(() => run(async () => {
    const request = ownerOverviewRequest.parse({ action: "overview", target: { id: product.id, revision: product.revision, app } });
    const overview = readWithLibraryCheck(ownerOverview, await productEvidence(request));
    if (!matchesProduct(overview.guidance.subject, product, app)) throw new Error("Unusable Product overview");
    return overview;
  }), [app, product, productEvidence, run]);
  useEffect(() => { void load(); }, [load]);

  return <section aria-label="Product overview" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">Product overview · {editionName[app]}</h4>
      {(askWork || product.id === "pilot-20261220-studio-source-import") && <FormButton size="sm" variant="ghost"
        aria-disabled={result?.status === "loading"} onClick={() => {
          if (result?.status === "loading") return;
          clearPreview();
          void load();
        }}>Refresh overview</FormButton>}
    </div>
    {result?.status === "loading" && <p role="status">Loading product overview…</p>}
    {result?.status === "error" && <>
      <p role="alert">Couldn’t load the product overview.</p>
      <FormButton size="sm" onClick={() => void load()}>Retry overview</FormButton>
    </>}
    {reviewingDifference && result?.status === "ready" &&
      (!result.value.check || !differences(result.value.check).length) &&
      <p role="status">The latest check does not confirm the earlier difference.</p>}
    {result?.status === "ready" && <OverviewSections savedIdeas={savedIdeas} askWork={askWork} overview={result.value.guidance} check={result.value.check} openCitation={openCitation} />}
  </section>;
}

export function LookupPreview({ app, product, products, draft, setDraft, refresh, clearPreviewHistory, openCitation, selectSuggestion }: {
  app: LookupEdition | undefined; product?: LookupProduct; products: LookupProduct[];
  draft: string; setDraft: (draft: string) => void; refresh: () => void; clearPreviewHistory: () => void;
  openCitation: (citation: OverviewCitation, product: LookupProduct) => void; selectSuggestion: (product: LookupProduct) => void;
}) {
  const { productEvidence } = useBuildRequests();
  const { result, run, clear } = useLookupRead<CheckedRead<OwnerBriefingPreview>>(refresh);
  const request = ownerBriefingPreviewRequest.safeParse({
    action: "preview", app, question: draft,
    ...(product && { selection: { id: product.id, revision: product.revision, app } }),
  });
  const current = result?.status === "ready" ? result.value : undefined;
  const evidence = current?.guidance;
  const suggestion = app && !product && evidence?.match === "advisory" ?
    products.find(item => matchesProduct(evidence.subject, item, app)) : undefined;
  const citedProduct = product ?? suggestion;

  function preview() {
    if (!app || !request.success || result?.status === "loading") return;
    clearPreviewHistory();
    void run(async () => {
      const response = readWithLibraryCheck(ownerBriefingPreview, await productEvidence(request.data));
      const evidence = response.guidance;
      if (evidence.match === "none") {
        if (product && evidence.status !== "unavailable") throw new Error("Unusable guidance preview");
      } else {
        const subject = product ?? products.find(item => item.id === evidence.subject.id);
        if (!subject || evidence.match !== (product ? "explicit" : "advisory") || !matchesProduct(evidence.subject, subject, app))
          throw new Error("Unusable guidance preview");
      }
      return response;
    });
  }

  return <section aria-labelledby="lookup-question-title" className="space-y-2 rounded-lg border border-form-line p-4 text-sm">
    <h2 id="lookup-question-title" className="text-base font-semibold">Ask a question</h2>
    <label className="block space-y-1">
      <span className="font-medium">Question</span>
      <textarea className="fm-field block w-full" rows={3} value={draft} aria-describedby="lookup-question-edition"
        onChange={event => { clear(); clearPreviewHistory(); setDraft(event.target.value); }} />
    </label>
    <p id="lookup-question-edition" className="text-muted-foreground">
      {app ? `Preview for ${editionName[app]}${product ? ` · ${product.name}` : ""}` : "Choose Estio or Substo to preview guidance."}
    </p>
    {draft.length > briefingLimits.questionCodeUnits && <p role="status">
      Shorten the question to {briefingLimits.questionCodeUnits} characters to preview guidance.
    </p>}
    <FormButton size="sm" aria-disabled={!request.success || result?.status === "loading"}
      onClick={preview}>Preview guidance</FormButton>
    {result?.status === "loading" && <p role="status">Checking guidance…</p>}
    {result?.status === "error" && <p role="alert">Couldn’t load the guidance preview. Try again.</p>}
    {app && evidence && <PreviewEvidence preview={evidence} check={current?.check} app={app}
      openCitation={citedProduct && (citation => openCitation(citation, citedProduct))} />}
    {suggestion && <FormButton size="sm" onClick={() => selectSuggestion(suggestion)}>Select suggested product</FormButton>}
  </section>;
}
