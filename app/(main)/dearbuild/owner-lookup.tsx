"use client";

import {destination,type Destination} from "@/lib/build/conversation-links";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCommittedCallback } from "./use-committed-callback";
import { ClipboardCheck, Search, Sparkles } from "lucide-react";
import { FormButton } from "@/components/form";
import type { LibraryDifference } from "@/lib/build/owner-panels-api";
import type { OwnerLookup } from "@/lib/build/owner-lookup-api";
import { parseProductHash, productLinkQuery, productLinkResult, type ProductLinkQuery, type ProductLinkResult } from "@/lib/build/product-links";
import type { OverviewCitation } from "@/lib/build/product-overview-api";
import { UnexpectedBuildStatus, useBuildRequests } from "./access-boundary";
import { scopeName } from "./memory-citation";
import { PublicationSummaryView, type PublicationSummaryReader } from "./publication-summary";
import type { GuidanceCapability } from "./review-note-guidance";
import { LocateHost, usePilotPins } from "./locate-saved-comment";
import { FiledComments } from "./filed-comments";
import { planningOffer, type PlanningOffer } from "@/lib/build/routing-clarification-api";
import { useRouteComment } from "./review-note-delivery";
import type { SavedCommentDraft } from "./saved-comment-draft";
import { SavedComments } from "./saved-comments";
import { ProductTasks, type ProductTaskAccess } from "./owner-chat-pages";
import type { ChatSummary } from "./owner-chat-session";
import { OwnerChat } from "./owner-chat";
import { OwnerDashboardShell, ownerEditions, type OwnerView } from "./owner-dashboard-shell";
import { PlaybookSource } from "./playbook-source";
import { ThreadRecall } from "./thread-recall";
import { OwnerPanels } from "./owner-panels";
import { OwnerProductMap } from "./owner-product-map";
import { ArchitectureView } from "./architecture-view";
import { LookupOverview, LookupPreview } from "./owner-lookup-evidence";
import { LookupHistory, type HistoryVisit } from "./owner-lookup-history";
import { parseLookup, useLookupRead, type LookupEdition, type LookupProduct } from "./owner-lookup-read";
import { ProductRuleEditor } from "./owner-product-rule";
import { OwnerLibraryLinks } from "./owner-library-links";
import { AtlasReviewPanel } from "./atlas-review";
import { PilotSetup } from "./pilot-setup";
import { editionName } from "./talk-selection";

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

export function OwnerLookupView({ initial, libraryFeedback, pageFeatures, atlas, libraryLinks, pilotSetup, productRules, review, guidance }: { initial: OwnerLookup; libraryFeedback?: boolean; pageFeatures?: boolean; atlas?: boolean; libraryLinks?: boolean; productRules?: boolean; pilotSetup?: boolean; review?: ReactNode; guidance?: GuidanceCapability }) {
  const { filedComments, productMemory, readWorkspace, readProductLink, invalidateWorkspace, isDenied, routing } = useBuildRequests();
  const routeComment = useRouteComment();
  const { capability, connect } = usePilotPins({ productMemory, isDenied });
  const [catalog, setCatalog] = useState(initial);
  const [reload, setReload] = useState<"loading" | "failed" | "done">();
  const [draft, setDraft] = useState("");
  // Browsing another product can change the guidance preview, never a prepared Library request.
  const [libraryDraft, setLibraryDraft] = useState<{text:string; product:LookupProduct | null}>();
  const [previewVersion, setPreviewVersion] = useState(0);
  const [differenceVisit, setDifferenceVisit] = useState<{ edition: LookupEdition; version: number }>();
  const [ruleVersion, setRuleVersion] = useState(0);
  const [app, setApp] = useState<LookupEdition>();
  const [direct,setDirect]=useState<Destination|"t3"|"chats">();
  const [view, setView] = useState<OwnerView>("home");
  const [taskAttention, setTaskAttention] = useState(false);
  const [attentionHost, setAttentionHost] = useState<HTMLDivElement | null>(null);
  const [commentDraft, setCommentDraft] = useState<SavedCommentDraft>();
  const [planning, setPlanning] = useState<{offer:PlanningOffer;eventId:string}>();
  const [chatAccess, setChatAccess] = useState<ProductTaskAccess>();
  const chatAvailable = !!chatAccess;
  const [linked, setLinked] = useState<{ product: LookupProduct; app: LookupEdition; initial?: ChatSummary }>();
  const [chatView, setChatView] = useState<"home" | "chats" | "settings" | "work">("home");
  const [input, setInput] = useState("");
  const [sourceThread, setSourceThread] = useState<{id:string;topic?:string}>();
  const [invalidLink, setInvalidLink] = useState(false);
  const [product, setProduct] = useState<LookupProduct>();
  const [history, setHistory] = useState<{
    visit: HistoryVisit; product: LookupProduct; fromPreview: boolean; opener: HTMLElement | null; version: number;
  }>();
  const reloading = useRef(false);
  // Inspecting a feature must not reassign the owner's unsent Home task.
  const [chatChoice, setChatChoice] = useState<{item:LookupProduct; request:number}>();
  function attach(item:LookupProduct) {
    setChatChoice(previous=>({item,request:(previous?.request??0)+1}));
  }
  const composer = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const selectionHeading = useRef<HTMLHeadingElement>(null);
  const previewRegion = useRef<HTMLDivElement>(null);
  const lastProduct = useRef<LookupProduct | undefined>(undefined);
  const listRows = useRef(new Map<string, HTMLButtonElement>());

  const revealConfirmed = useCommittedCallback((item: LookupProduct) => {
    if (view === "product" && !product && visibleIn(item,app)) setProduct(item);
  });
  const refresh = useCommittedCallback(async (confirmedId?:string) => {
    if (reloading.current || isDenied()) return;
    reloading.current = true;
    setLinked(undefined);
    if (view === "product") heading.current?.focus();
    clear();
    setSourceThread(undefined);
    setInput("");
    setInvalidLink(false);
    setProduct(undefined);
    setHistory(undefined);
    setReload("loading");
    try {
      const lookup = parseLookup(await readWorkspace());
      if (isDenied()) return;
      if (!lookup) return invalidateWorkspace();
      setCatalog(lookup);
      const confirmed=confirmedId && lookup.products.find(item=>item.id===confirmedId);
      if(confirmed) revealConfirmed(confirmed);
      setReload("done");
    } catch (error) {
      if (isDenied()) return;
      if (error instanceof SyntaxError || error instanceof UnexpectedBuildStatus) invalidateWorkspace();
      else setReload("failed");
    } finally {
      reloading.current = false;
    }
  });
  const { result, clear, run } = useLookupRead<ProductLinkResult>(refresh);

  const compare = useCallback<PublicationSummaryReader>(async (edition,signal) => {
    if (isDenied() || !catalog.publicationComparison) return {kind:"denied"};
    signal.throwIfAborted();
    try {
      const value = await productMemory({action:"publication-summary",edition});
      signal.throwIfAborted();
      return isDenied() ? {kind:"denied"} : {kind:"summary",value};
    } catch (error) {
      if (isDenied()) return {kind:"denied"};
      throw error;
    }
  },[catalog,isDenied,productMemory]);

  const products = catalog.products;
  const selectionEdition = product && (product.app === "both" ? app : product.app);
  const filedNavigation = useRef(Symbol()).current;
  const targetIsCurrent = useCommittedCallback((target: { subjectId: string; nodeRevision: number; app: string }) =>
    view === "product" && !!catalog.savedComments && selectionEdition === "estio" && target.app === "estio" &&
    product?.kind === "feature" && product.primaryArea === "Studio" &&
    product.id === target.subjectId && product.revision === target.nodeRevision);
  const mapVisible = view === "home" || view === "product";
  const chatVisible = view === "work" || view === "home" || view === "chats" || view === "settings";
  const mapReady = !reload || reload === "done";
  const query = lookupQuery(input);
  const name = query && "alias" in query ? nameText(query.alias) : "";
  const historyQuery = name || (!query && !/^(?:#|\/|\w+:\/\/)/.test(input.trim()) ? input.trim() : "");
  const listed = products.filter(item => visibleIn(item, app)).map(item => ({
    item, nameMatch: !!name && nameText(item.name).includes(name),
  }));
  const matches = listed.filter(row => row.nameMatch);
  const rows = matches.length ? [...matches, ...listed.filter(row => !row.nameMatch)] : listed;

  useLayoutEffect(() => {
    if (view === "product" && product !== lastProduct.current && !history) selectionHeading.current?.focus();
    lastProduct.current = view === "product" ? product : undefined;
  }, [product, history, view]);

  // Only the filing API receives the private event ID. A refreshed offer
  // cannot move unsent wording to another feature or a corrected filing.
  async function recheckPlanning() {
    if (!planning || !catalog.conditionalRouting || isDenied()) return false;
    const {eventId,offer}=planning;
    const reply=await routeComment().compare({action:"preview-review-note-routing",eventId,
      classificationRevision:offer.classificationRevision});
    const result=planningOffer.safeParse(reply);
    if (!result.success || isDenied() || result.data.offer===offer.offer ||
        result.data.classificationRevision!==offer.classificationRevision ||
        result.data.product.id!==offer.product.id || result.data.product.revision!==offer.product.revision) return false;
    setPlanning(current=>current===planning ? {eventId,offer:result.data} : current);
    return true;
  }

  function navigate(next: OwnerView) {
    setDirect(undefined);
    if(next==="work" || next==="chats" || /^#!(?:work|chats)(?:\/|$)/.test(window.location.hash)) {
      window.history.replaceState(window.history.state,"",next==="work"||next==="chats"?"#!"+next:location.pathname+location.search);
    }
    setView(next);
    if (next !== "chats") setLinked(undefined);
    if (next === "work" || next === "home" || next === "chats" || next === "settings") setChatView(next);
    if (next !== "home" && next !== "product" && result?.status === "loading") clear();
  }

  function checkDifference(hint: LibraryDifference) {
    const item = products.find(row => row.kind === "feature" && row.id === hint.feature &&
      row.revision === hint.revision && visibleIn(row, hint.edition));
    filter(hint.edition);
    if (!item || !mapReady) {
      navigate("product");
      void refresh();
      return;
    }
    chooseProduct(item);
    // Product can remain mounted while hidden. Never reuse that earlier read.
    setDifferenceVisit({ edition: hint.edition, version: (differenceVisit?.version ?? 0) + 1 });
  }

  function chooseProduct(item: LookupProduct) {
    setSourceThread(undefined);
    setDifferenceVisit(undefined);
    navigate("product");
    setHistory(undefined);
    setProduct(item);
    if (view === "product" && product === item) selectionHeading.current?.focus();
  }

  function selectProduct(item: LookupProduct) {
    if (result?.status === "loading") clear();
    if (view !== "product" || product !== item) chooseProduct(item);
    else {
      setProduct(undefined);
      setHistory(undefined);
    }
  }

  function filter(edition?: LookupEdition) {
    setSourceThread(undefined);
    if (linked && edition && visibleIn(linked.product, edition)) setLinked({ product: linked.product, app: edition });
    else if (linked) navigate("product");
    setDifferenceVisit(undefined);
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
    const target=destination(hash);
    if(target || hash==="#!work" || hash==="#!chats" || hash==="#!chats/t3") {
      const section=target?.view??(hash==="#!work"?"work":"chats");
      setLinked(undefined);
      setView(section);
      setChatView(section);
      setDirect(target??(hash==="#!chats/t3"?"t3":section==="chats"?"chats":undefined));
      return;
    }
    if(!hash && (direct || view==="work" || view==="chats")){navigate("home");return;}
    if (mapReady && products.length && parseProductHash(hash)?.kind === "subject") {
      navigate("product");
      setSourceThread(undefined);
      setInput(hash);
      void find({ hash }, app);
    }
  });
  useEffect(() => {
    followHash();
    const onHashChange = () => followHash();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [followHash]);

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

  const refreshRules = pilotSetup && productRules ? () => {
    setRuleVersion(v=>v+1);
    setPreviewVersion(v=>v+1);
    setHistory(undefined);
  } : undefined;
  const ruleRecorded = refreshRules ? () => {
    refreshRules();
    requestAnimationFrame(()=>selectionHeading.current?.focus());
  } : undefined;
  const historyPanel = history && <LookupHistory key={history.version} product={history.product} visit={history.visit}
    ruleRecorded={history.fromPreview ? undefined : ruleRecorded} refresh={refresh} close={() => {
      setHistory(undefined);
      if (history.opener?.isConnected) history.opener.focus();
      else selectionHeading.current?.focus();
    }} />;
  const linkState = result?.status === "ready" ? result.value.kind : undefined;
  // Only the combined search can declare an empty result for a service or previous name.
  const searchHistory = !!(mapReady && mapVisible && chatAccess?.snapshot.routes && historyQuery);
  const workView = view === "home" || view === "playbook" || view === "settings" ? view : undefined;

  function filedControl(ideasOnly = false) {
    if (view !== "product" || !catalog.savedComments || selectionEdition !== "estio" ||
        product?.kind !== "feature" || product.primaryArea !== "Studio") return null;
    return <FiledComments feedback={libraryFeedback} node={{ id: product.id, revision: product.revision, spec: product }} app="estio"
      ideasOnly={ideasOnly} discussTarget={!!chatAccess?.snapshot.routes} navigation={filedNavigation} delivery={!!catalog.commentRouting}
      session={{ disabled: false, filedComments, canRequest: () => !isDenied(), request: productMemory,
        refreshProduct: refresh, targetIsCurrent }} />;
  }

  function linkedHistory(item: LookupProduct, edition: LookupEdition) {
    return <FormButton type="button" size="sm" disabled={chatAccess?.busy} onClick={() => {
      setLinked({ product: item, app: edition });
      navigate("chats");
    }}>Linked chats and changes</FormButton>;
  }

  return <OwnerDashboardShell taskAttention={taskAttention} view={view} setView={navigate} app={app} setApp={filter}>
    <div className={view === "home" ? "grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(21rem,1fr)] lg:gap-6" : "contents"}>
      <div ref={composer} hidden={!chatVisible} className="min-w-0 empty:hidden">
        <OwnerChat direct={direct} libraryWork={mapReady && chatAccess?.snapshot.routes ? item=><>
          <ProductTasks access={chatAccess} product={item} app="estio" open={initial=>{
            setLinked({product:item,app:"estio",initial});
            navigate("chats");
          }}/>
          {linkedHistory(item, "estio")}
        </> : undefined} selectDraftProduct={mapReady ? (item, edition) => {
          filter(edition);
          setProduct(item);
          attach(item);
        } : undefined} findKnowledge={(text,threadId,edition,topic)=>{
          if(edition && edition!==app) filter(edition);
          setSourceThread({id:threadId,topic});
          setHistory(undefined);
          clear();
          setInvalidLink(false);
          setProduct(undefined);
          setInput(text);
          navigate("product");
          if(!topic) requestAnimationFrame(()=>searchField.current?.focus());
        }} commentDraft={commentDraft} updateCommentDraft={setCommentDraft}
          commentAvailable={!!catalog.savedComments && mapReady && !isDenied()}
          planning={planning?.offer} recheckPlanning={recheckPlanning} cancelPlanning={()=>setPlanning(undefined)} visible={chatVisible} onAttention={setTaskAttention} onAvailable={setChatAccess} refreshingProduct={reload}
          attentionHost={attentionHost} ruleRecorded={mapReady ? refreshRules : undefined}
          openProduct={mapReady ? (item, edition) => {
            filter(edition);
            chooseProduct(item);
          } : undefined}
          linked={linked} allChats={() => setLinked(undefined)} returnProduct={() => {
            if (linked && mapReady && products.includes(linked.product) &&
                (product !== linked.product || selectionEdition !== linked.app)) {
              filter(linked.app);
              chooseProduct(linked.product);
            } else navigate("product");
          }} products={products} refreshProducts={refresh} contextRequest={chatChoice?.request} navigate={navigate} view={chatView} app={app}
          product={chatChoice && products.includes(chatChoice.item) && visibleIn(chatChoice.item,app) ? chatChoice.item : undefined}
          libraryProduct={libraryDraft?.product} draft={libraryDraft?.text ?? draft} setDraft={(value, selected = libraryDraft?.product) => {
          if (selected !== undefined) {
            // The Library draft owns its own selection. Never transfer it
            // to a new question after sending or discarding this draft.
            if (!value) setChatChoice(undefined);
            setLibraryDraft(value ? {text:value, product:selected} : undefined);
            return;
          }
          if (value === draft) return;
          clearPreviewHistory();
          setPreviewVersion(version => version + 1);
          setDraft(value);
        }} />
      </div>

      <div hidden={!workView} className="min-w-0">
        <div className="space-y-2 rounded-form-block border border-form-line bg-form-surface p-3 sm:space-y-3 sm:p-4">
          <section aria-labelledby={view === "home" ? "owner-needs-you" : undefined} className="space-y-2">
            {view === "home" && <div className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-form-notice-bg text-form-notice">
                <ClipboardCheck className="size-4" aria-hidden="true" />
              </span>
              <h2 id="owner-needs-you" className="text-base font-semibold">Needs you</h2>
            </div>}
            {view === "home" && <div ref={setAttentionHost} className="empty:hidden" />}
            {workView && <OwnerPanels key={workView==="playbook" || workView==="home" ? ruleVersion : 0}
              view={workView} app={app} reviewDifference={checkDifference} tools={{
              inventory: view==="settings" && mapReady && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{listed.length} confirmed {listed.length===1?"record":"records"}</span>
                <ArchitectureView key={app ?? "all"} app={app} products={products}/>
              </div>,
              source: rule => <PlaybookSource rule={rule} products={products} refresh={refresh} />,
              feedback: !!libraryFeedback && !!catalog.savedComments, history: !!catalog.savedComments, filing: !!catalog.savedComments && !!catalog.commentFiling,
              delivery: !!catalog.savedComments && !!catalog.commentRouting, review: !!catalog.savedComments && !!review,
              guidance: !!catalog.savedComments && !!catalog.commentFiling && guidance?.authority === "owner",
              comparison: !!catalog.publicationComparison, productRules: !!ruleRecorded, pageFeatures: !!pageFeatures,
            }} />}
          </section>
          {view === "settings" && pilotSetup && atlas && <AtlasReviewPanel/>}
          {pilotSetup && <div role="region" aria-label="Product guidance" hidden={view !== "home" && view !== "settings" && view !== "playbook"}>
            <div className="rounded-form-field border border-form-line bg-form-soft px-3 py-2 has-[section>button:only-child]:flex has-[section>button:only-child]:flex-wrap has-[section>button:only-child]:items-center has-[section>button:only-child]:justify-between has-[section>button:only-child]:gap-2">
              <h3 className="text-sm font-medium">{products.length ? "Product rules" : "Pilot setup"}</h3>
              <PilotSetup populated={!!products.length} onFeaturesConfirmed={() => void refresh()} onDecisionRecorded={()=>{
                setRuleVersion(v=>v+1);
                setPreviewVersion(v=>v+1);
                clearPreviewHistory();
              }} />
              {view === "settings" && app !== "substo" && catalog.commentFiling && libraryLinks &&
                <OwnerLibraryLinks products={products} />}
            </div>
          </div>}
        </div>
      </div>
    </div>

    <div hidden={!mapVisible} className="min-w-0">
      <section aria-labelledby="lookup-products-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            <h2 id="lookup-products-title" ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight">Product</h2>
            {mapReady && listed.length > 0 && <p className="text-sm text-form-muted">
              {listed.length} confirmed {listed.length === 1 ? "record" : "records"}
            </p>}
          </div>
          {view === "product" && mapReady && <ArchitectureView key={app ?? "all"} app={app} product={product} products={products}/>}
          {view === "product" && mapReady && catalog.publicationComparison && <PublicationSummaryView read={compare} />}
          {catalog.savedComments && mapReady && review &&
            <LocateHost.Provider value={connect}><div hidden={app === "substo"}>{review}</div></LocateHost.Provider>}
          {catalog.savedComments && mapReady && app !== "substo" &&
            <SavedComments historyOnly feedback={libraryFeedback} products={products} visible={mapVisible} discussTarget={!!chatAccess?.snapshot.routes}
              work={catalog.commentFiling && chatAccess?.snapshot.routes ? {
                access: chatAccess, products,
                findPlan: catalog.conditionalRouting && catalog.commentRouting
                  ? input => routing({operation:"find-plan",input}) : undefined,
                open: (product, initial) => {
                  setLinked({ product, app: "estio", initial });
                  navigate("chats");
                },
              } : undefined}
              prepareDraft={chatAccess?.snapshot.routes && !planning && !commentDraft ? next => {
                setCommentDraft(next);
                navigate("home");
                requestAnimationFrame(() => composer.current?.querySelector<HTMLTextAreaElement>("[data-comment-draft] textarea")?.focus());
              } : undefined}
              draftPlan={chatAvailable && !planning && !commentDraft ? (offer,eventId)=>{
              setPlanning({offer,eventId});
              navigate("home");
              requestAnimationFrame(()=>composer.current?.querySelector("textarea")?.focus());
            } : undefined} clarification={catalog.conditionalRouting && catalog.commentRouting && catalog.commentFiling ? routeComment : undefined}
              pinCorrections={catalog.commentPins} savedPin={review ? capability : undefined} routing={catalog.commentRouting ? filedComments : undefined}
              ownerFiling={catalog.commentFiling ? filedComments : undefined} guidance={catalog.commentFiling ? guidance : undefined}
              session={{disabled:false, canRequest:() => !isDenied(), request: productMemory}} />}
          {view === "product" && mapReady && (products.length > 0 || draft) &&
            <FormButton size="sm" variant="ghost" onClick={() => previewRegion.current?.focus()}>Go to guidance preview</FormButton>}
          {mapReady && (products.length > 0 || chatAccess?.snapshot.routes) && <form className="flex w-full min-w-0 items-center gap-2 sm:w-auto"
            role="search" aria-label="Product" onSubmit={event => {
              event.preventDefault();
              submit();
            }}>
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Name, alias or subject link</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-form-muted" aria-hidden="true" />
              <input type="search" ref={searchField} placeholder={chatAccess?.snapshot.routes ? "Search products and decisions" : "Name, alias or subject link"}
                className="fm-field block min-h-11 w-full !rounded-lg !pl-9 text-sm sm:w-64" value={input} onChange={event => {
                  clear();
                  setInvalidLink(false);
                  setSourceThread(undefined);
                  setInput(event.target.value);
                }} />
            </label>
            <FormButton type="submit" size="sm" className="min-h-11 shrink-0">Find product</FormButton>
          </form>}
        </div>
        {reload === "loading" && <p role="status">Product changed. Refreshing records…</p>}
        {reload === "failed" && <>
          <p role="alert">Couldn’t refresh Product.</p>
          <FormButton size="sm" onClick={() => void refresh()}>Retry Product refresh</FormButton>
        </>}
        {reload === "done" && <p role="status">Product refreshed.{!product && " Select the current record to check its guidance."}</p>}
        {mapReady && mapVisible && chatAccess?.snapshot.routes && (historyQuery || view==="product" && !product) &&
          <ThreadRecall key={app} app={app} showEmpty={searchHistory && linkState==="unknown" && !matches.length}
            confirmPage={view==="product" && pageFeatures ? id=>void refresh(id) : undefined} sourceThread={sourceThread?.id} sourceTopic={sourceThread?.topic} query={historyQuery} products={products}
            openProduct={target=>{
              clear();
              setInvalidLink(false);
              setInput("");
              chooseProduct(target);
            }}/>}
        {invalidLink && <p role="alert">Enter a product name, alias or link that begins with #!subject/.</p>}
        {result?.status === "loading" && <p role="status">Finding product…</p>}
        {result?.status === "error" && <p role="alert">Couldn’t find a confirmed product for this link. Check the entry and try again.</p>}
        {linkState === "choose-app" && <div className="flex flex-wrap items-center gap-2">
          <p role="status">Choose an edition to find this product.</p>
          {ownerEditions.map(edition => <FormButton key={edition} size="sm" onClick={() => {
            searchField.current?.focus();
            filter(edition);
            submit(edition);
          }}>Find in {editionName[edition]}</FormButton>)}
        </div>}
        {linkState === "review" && <p role="status">This link needs review before DearBuild can identify a product.</p>}
        {linkState === "unknown" && (!searchHistory || matches.length > 0) && <p role="status">
          {matches.length ? "No approved alias matches this entry." : "No confirmed product matches this entry."}
        </p>}
        {mapReady && matches.length > 0 && <p role="status" className="text-sm font-medium">
          {matches.length} current name {matches.length === 1 ? "match" : "matches"}.
        </p>}

        <div hidden={view !== "product"} className="space-y-3">
          {product && <section id="lookup-product-details" aria-labelledby="lookup-selection-title" className="space-y-3 rounded-form-block border border-form-line bg-form-surface p-4 text-sm">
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
            {view==="product" && mapReady && chatAccess?.snapshot.routes && !historyQuery &&
              <ThreadRecall key={selectionEdition} app={selectionEdition} query="" product={product.name}
                productId={product.id} productRevision={product.revision} products={products}/>}
            {selectionEdition ? <LookupOverview key={`${product.id}:${product.revision}:${selectionEdition}:${differenceVisit?.version ?? 0}:${ruleVersion}`}
              savedIdeas={filedControl(true)}
              askWork={view === "product" && mapReady && chatAccess?.snapshot.routes &&
                <ProductTasks access={chatAccess} product={product} app={selectionEdition} open={initial => {
                  setLinked({ product, app: selectionEdition, initial });
                  navigate("chats");
                }} />}
              reviewingDifference={differenceVisit?.edition === selectionEdition}
              clearPreview={() => { setHistory(undefined); setPreviewVersion(version=>version+1); }}
              product={product} app={selectionEdition} refresh={refresh} openCitation={citation => openCitation(citation, product)} /> :
              <div className="flex flex-wrap items-center gap-2">
                <p>Choose an edition for this shared product.</p>
                {ownerEditions.map(edition => <FormButton key={edition} size="sm" onClick={() => {
                  selectionHeading.current?.focus();
                  filter(edition);
                }}>{editionName[edition]}</FormButton>)}
              </div>}
            <div className="flex flex-wrap gap-2">
              <FormButton size="sm" icon={<Sparkles aria-hidden="true" />} onClick={() => {
                if (!libraryDraft) {
                  attach(product);
                  if (selectionEdition) setApp(selectionEdition);
                }
                navigate("home");
                requestAnimationFrame(() => composer.current?.querySelector("textarea")?.focus());
              }}>{libraryDraft ? "Return to Library draft" : "Ask AI about this"}</FormButton>
              {filedControl()}
              {selectionEdition && chatAvailable && linkedHistory(product, selectionEdition)}
              {selectionEdition && <FormButton size="sm" onClick={() => openHistory(product, { scope: selectionEdition })}>
                Decisions and feedback
              </FormButton>}
              {ruleRecorded && selectionEdition && <ProductRuleEditor
                key={JSON.stringify([product.id,product.revision,selectionEdition])}
                product={product} app={selectionEdition} onRecorded={ruleRecorded} />}
              {product.app === "both" && <FormButton size="sm" onClick={() => openHistory(product, { scope: "both" })}>
                Shared decisions and feedback
              </FormButton>}
            </div>
            {historyPanel}
          </section>}
        </div>
        {mapReady && (listed.length
          ? <OwnerProductMap rows={rows} selected={view === "product" ? product : undefined} compact={view === "home"}
            select={selectProduct} registerRow={(id, element) => {
              if (element) listRows.current.set(id, element);
              else listRows.current.delete(id);
            }} showArea={area => {
              navigate("product");
              requestAnimationFrame(() => document.getElementById(`owner-product-${area}`)?.focus());
            }} />
          : <p className="rounded-form-block border border-form-line bg-form-surface p-4 text-sm text-form-muted">
            {products.length ? "No confirmed products in this edition." : "No confirmed products yet."}
          </p>)}

        <div hidden={view !== "product"} className="min-w-0 scroll-mt-4" ref={previewRegion} tabIndex={-1}>
          {mapReady && (products.length > 0 || draft) && <LookupPreview key={JSON.stringify([product?.id, product?.revision, app, previewVersion])}
            app={selectionEdition ?? app} product={product} products={products} draft={draft} setDraft={setDraft}
            refresh={refresh} clearPreviewHistory={clearPreviewHistory}
            openCitation={(citation, item) => openCitation(citation, item, true)}
            selectSuggestion={item => {
              if (isDenied()) return;
              if (result?.status === "loading") clear();
              chooseProduct(item);
            }} />}
          {!product && historyPanel}
        </div>
      </section>
    </div>
  </OwnerDashboardShell>;
}
