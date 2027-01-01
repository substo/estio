"use client";

import {conversationLink,type Destination} from "@/lib/build/conversation-links";
import {ConversationLinks} from "./conversation-links";
import {RecentThreads,T3Chats} from "./thread-evidence";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Markdown from "react-markdown";
import { ArrowLeft, ArrowUp, ChevronRight, Cpu, MessageSquare, Radio, RefreshCw, Sparkles, X } from "lucide-react";
import { Chip, EmptyState, FormButton, ListRowButton } from "@/components/form";
import type { PlanningOffer } from "@/lib/build/routing-clarification-api";
import { LibraryPickerLink, LibraryTargetDraft, libraryDraftProducts, matchesLibraryChat } from "./library-target-draft";
import type { SavedCommentDraft } from "./saved-comment-draft";
import { LibrarySample } from "./library-sample";
import { matchesLibraryRule } from "@/lib/build/library-check-api";
import { askLaunchTitle, chatRequest, researchExcerpt, taskWording, type TaskDefaults } from "@/lib/build/owner-chat-api";
import { advance, pushCheck, completedPush, taskBranch, failedExecutionChecks, conversationLimit, defaults, delayedTaskLabel, labels, routeLabel, routes, taskLaunchTitle, taskText, type Command, type Preferences } from "@/lib/build/chat-task";
import { PlanRuleCheck } from "./owner-plan-rules";
import { UpdatedTaskProduct } from "./owner-task-product";
import { planRules } from "./plan-rule-comparison";
import { OwnerInquiry, useInquiryDraft } from "./owner-chat-inquiry";
import { libraryDraftLabel, libraryHeading, libraryQuestionTarget, type LibraryTargetKey } from "@/lib/build/library-draft";
import { OwnerPanels } from "./owner-panels";
import type {WorkRow} from "./work-pipeline";
import {WorkTaskReader} from "./work-task";
import {WorkVisibility,type FindKnowledge} from "./thread-product";
import { ThreadRecall } from "./thread-recall";
import { TrackedThreads } from "./tracked-threads";
import { LatestRelease, RecentChanges } from "./owner-change-history";
import { ModelGrid, TaskAction, TaskReport, TaskSettings } from "./owner-chat-tasks";
import { ProductRuleEditor } from "./owner-product-rule";
import { LookupHistory, type HistoryVisit } from "./owner-lookup-history";
import type { LookupProduct } from "./owner-lookup-read";
import { type ChatSummary, type ChatTurn, isOngoing, useOwnerChatSession } from "./owner-chat-session";
import { useChatPages, type ProductTaskAccess } from "./owner-chat-pages";
import { useCommittedCallback } from "./use-committed-callback";

type Edition = ChatSummary["app"];
const accessLabel = { "full-access":"Full access", "approval-required":"Supervised" } as const;
type OwnerChatProps = {
  direct?:Destination|"chats"|"t3";
  libraryWork?: (item: LookupProduct) => ReactNode;
  selectDraftProduct?: (item: LookupProduct, app: Edition) => void;
  findKnowledge?: FindKnowledge;
  attentionHost?: HTMLDivElement | null;
  ruleRecorded?: () => void;
  commentDraft?: SavedCommentDraft;
  updateCommentDraft?: (draft?: SavedCommentDraft) => void;
  commentAvailable?: boolean;
  planning?: PlanningOffer;
  cancelPlanning?: ()=>void;
  recheckPlanning?: ()=>Promise<boolean>;
  visible?: boolean;
  onAttention?: (needed:boolean) => void;
  onAvailable?: (access:ProductTaskAccess | undefined) => void;
  linked?: { product: LookupProduct; app: Edition; initial?: ChatSummary };
  returnProduct?: () => void;
  openProduct?: (item: LookupProduct, app: Edition) => void;
  allChats?: () => void;
  products?: LookupProduct[];
  refreshProducts?: () => void;
  refreshingProduct?: "loading" | "failed" | "done";
  contextRequest?: number;
  navigate?: (view: "home" | "chats" | "settings" | "work") => void;
  view: "home" | "chats" | "settings" | "work";
  app?: Edition;
  product?: LookupProduct;
  draft: string;
  // undefined follows Product, null is an explicit choice of no feature.
  libraryProduct?: LookupProduct | null;
  setDraft: (value: string, libraryProduct?: LookupProduct | null) => void;
};

const editionName = { estio: "Estio", substo: "Substo" };
function chatStatus(chat: ChatSummary) {
  if(chat.settled) return chat.task ? chat.task.label+" · Settled" : "Settled";
  if (chat.task && chat.t3Status) return chat.task.label + " · " + ({
    pinned:"Pinned in T3", snoozed:"Snoozed in T3", waiting:"T3 needs input", busy:"Other work in progress",
    pending:"Waiting for the Mac", available:"No settlement recorded", review:"Settlement unconfirmed",
  })[chat.t3Status];
  if (chat.task) return chat.task.label;
  if (chat.askWaiting === "answer") return "Answer in DearBuild";
  if (chat.askWaiting === "native") return "Check T3 for input";
  if (chat.askWaiting === "submitted") return "Answer submitted";
  if (chat.pending === "delayed") return delayedTaskLabel;
  if (chat.pending === "active") return "Waiting for a reply";
  return chat.model;
}

const modelKey = "dearbuild.ask-ai.model";
const questionLimit = 8000;
const panel = "min-w-0 rounded-2xl bg-form-surface p-3 sm:p-5";
const heading = "text-lg font-semibold tracking-tight text-form-ink";
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function isInEdition(product: LookupProduct, app?: Edition) {
  return product.app === "both" || product.app === app;
}

// A pasted app link can suggest scope for this draft. Never read hosts from query
// strings, credentials, lookalike domains or links to both editions.
function linkedEdition(question: string): Edition | undefined {
  let found: Edition | undefined;
  for (const token of question.split(/\s+/)) {
    if (!/^https:\/\/(estio\.co|substo\.com)(?:[/?#]|$)/i.test(token)) continue;
    const edition = new URL(token).hostname === "estio.co" ? "estio" : "substo";
    if (found && found !== edition) return;
    found = edition;
  }
  return found;
}

function canSubmit(question: string) {
  return question.length <= questionLimit && !!question.trim() && !/[\0\uD800-\uDFFF]/u.test(question);
}

type Mode = "ask" | "review" | "auto";
function ModeOptions() {
  return <><option value="ask">Ask only</option><option value="review">Review plan</option><option value="auto">Autonomous</option></>;
}

const libraryQuestionHint = "Describe your question below the Library target.";

function libraryReplyHint(question:string, app:Edition) {
  if (!libraryQuestionTarget(question)) return;
  if (app!=="estio") return "Remove the Estio Library target before sending.";
  if (!question.trim().includes("\n")) return libraryQuestionHint;
}

function LibraryReturn({target}:{target:LibraryTargetKey}) {
  return <a className="inline-block py-2 text-sm font-medium text-form-accent underline" target="_blank"
    rel="noopener noreferrer" href={"/studio/library?dearbuild=plan#locate-"+target}>Find in Library</a>;
}

export function OwnerChat({ direct, libraryWork, libraryProduct, selectDraftProduct, findKnowledge, attentionHost, ruleRecorded, commentDraft, updateCommentDraft, commentAvailable, planning, cancelPlanning, recheckPlanning, visible = true, onAttention, onAvailable, linked, returnProduct, openProduct, allChats, products, refreshProducts, refreshingProduct, contextRequest = 0, navigate, view, app, product, draft, setDraft }: OwnerChatProps) {
  const separateDraft = !!planning || !!commentDraft;
  const [checkingPlan, setCheckingPlan] = useState<"checking"|"held">();
  const [planningDraft, setPlanningDraft] = useState("");
  const [homeThread, setHomeThread] = useState<string>();
  const [deliveryReview,setDeliveryReview]=useState<string>();
  useEffect(()=>{if(view!=="work") setDeliveryReview(undefined);},[view]);
  const changeOpener = useRef<HTMLElement | null>(null);
  const changeHeading = useRef<HTMLHeadingElement>(null);
  const workView = useRef<HTMLDivElement>(null);
  const jumpToChanges = useRef(false);
  useEffect(() => {
    const work = workView.current;
    if (!work || !visible || view !== "work" || !jumpToChanges.current) return;
    jumpToChanges.current = false;

    const listeners = new AbortController();
    const { signal } = listeners;
    let focused = false;
    function alignHeading() {
      const heading = changeHeading.current;
      if (!heading || !heading.getClientRects().length) return;
      if (!focused) {
        focused = true;
        heading.focus({ preventScroll: true });
      }
      if (document.activeElement === heading) {
        heading.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }
    const observer = new ResizeObserver(alignHeading);
    function stop() {
      observer.disconnect();
      listeners.abort();
    }
    alignHeading();
    // Work and release history can finish loading separately.
    observer.observe(work);
    window.addEventListener("focusin", event => {
      if (event.target !== changeHeading.current) stop();
    }, { signal });
    for (const event of ["wheel", "pointerdown", "touchmove"] as const) {
      window.addEventListener(event, stop, { capture: true, passive: true, signal });
    }
    window.addEventListener("keydown", event => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) stop();
    }, { capture: true, signal });
    return stop;
  }, [app, view, visible]);
  const [picked, setPicked] = useState<{ chat: ChatSummary; scope?: OwnerChatProps["linked"] }>();
  const targetChat=typeof direct==="object" && direct.source==="chat" && direct.view===view ? direct : undefined;
  const [resolved,setResolved]=useState<{target:Destination;chat?:ChatSummary}>();
  const directChat=targetChat && resolved?.target===targetChat ? resolved.chat:undefined;
  const selection = targetChat ? directChat : picked?.scope === linked ? picked?.chat : undefined;
  const setSelection = (chat?: ChatSummary) => setPicked(chat && { chat, scope: linked });
  const [showChanges, setShowChanges] = useState<OwnerChatProps["linked"]>();
  const [workTask,setWorkTask] = useState<string>();
  const displayed = view === "home" ? homeThread : view === "chats" ? selection?.id : view === "work" ? workTask : undefined;
  const session = useOwnerChatSession(displayed,
    !visible ? undefined : view === "work" || (view === "home" && !displayed) ? app ?? "all" : "task",
    visible && view === "work");
  const inquiryDraft=useInquiryDraft(session.threads);
  const started=useRef<Destination|undefined>(undefined);
  useEffect(()=>{if(direct) setPicked(undefined);},[direct]);
  useEffect(()=>{
    if(!direct) {started.current=undefined;return;}
    if(!targetChat || started.current===targetChat || session.availability!=="ready" || session.busy) return;
    started.current=targetChat;
    focusDetail.current=true;
    void session.read(targetChat.id,chat=>setResolved({target:targetChat,chat}));
  },[direct,targetChat,session.availability,session.busy,session.read]);
  useEffect(()=>{
    if(!visible || view!=="chats" || direct || !navigate) return;
    const hash=selection?conversationLink({source:"chat",id:selection.id},"chats"):"#!chats";
    if(location.hash===hash) return;
    if(selection && location.hash==="#!chats") window.history.pushState(window.history.state,"",hash);
    else window.history.replaceState(window.history.state,"",hash);
  },[visible,view,direct,selection?.id,navigate]);
  // Another device may have advanced the task while this tab was in Chats.
  // Refresh once on entering Work, independently of the slower T3 inventory.
  const checkWorkTasks = useCommittedCallback(() => {
    // An existing publication watch already refreshes the same list.
    if (!session.busy && !session.recovery && !session.watching && !session.releaseNotice &&
        session.snapshot?.threads.some(t => t.task && t.task.state !== "done")) {
      void session.refresh();
    }
  });
  useEffect(() => {
    if (visible && view === "work") checkWorkTasks();
  }, [visible, view, checkWorkTasks]);
  const staleDetail = !!displayed && session.interrupted === displayed;
  const [mode, setMode] = useState<Mode>("ask");
  const [defaultMode, setDefaultMode] = useState<Mode>("ask");
  const [maxSteps, setMaxSteps] = useState(6);
  const [independent, setIndependent] = useState(false);
  const [push, setPush] = useState(false);
  const [savedModels, saveModels] = useState<Preferences>(defaults);
  const choices = session.snapshot?.routes ?? [];
  const task = mode !== "ask";
  const plannerAvailable = choices.includes(savedModels.plan);
  const [chosenModel, setChosenModel] = useState("");
  const [localEdition, setLocalEdition] = useState<Edition>();
  const [removedProduct, setRemovedProduct] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const latestStep = useRef<HTMLElement>(null);
  const chatList = useRef<HTMLUListElement>(null);
  const returnRow = useRef<string>(null);
  const focusDetail = useRef(false);

  const [loadedVersion,setLoadedVersion]=useState<string>();
  const profile=session.defaults;
  const settings:TaskDefaults={mode:defaultMode,models:savedModels,independent,maxSteps,chatModel:chosenModel || null};
  const matches=profile?.settings && JSON.stringify(profile.settings)===JSON.stringify(settings);
  const stale=!!profile && loadedVersion!==profile.version && !matches;
  const staleStart=mode==="auto" && stale;
  const supported=Object.values(savedModels).every(r=>choices.includes(r)) &&
    (!chosenModel || !!session.snapshot?.models.includes(chosenModel));
  const loadDefaults=useCommittedCallback((account:NonNullable<typeof profile>)=>{
    const value=account.settings;
    setLoadedVersion(account.version);
    if (!value) {
      setDefaultMode("ask");
      setMode("ask");
      setPush(false);
      setMaxSteps(6);
      setIndependent(false);
      saveModels(defaults);
      setChosenModel("");
      return;
    }
    setDefaultMode(value.mode);
    setMode(value.mode);
    setPush(false);
    setMaxSteps(value.maxSteps);
    setIndependent(value.independent);
    saveModels(value.models);
    setChosenModel(value.chatModel ?? "");
  });

  // Refreshes from another device cannot silently change a plan in progress.
  // Never restore autonomous mode or push from an unscoped browser key.
  useEffect(()=>{
    if (!profile || profile.version===loadedVersion) return;
    setPush(false);
    if (loadedVersion===undefined || !profile.settings) loadDefaults(profile);
    else if (matches) setLoadedVersion(profile.version);
  },[profile,loadedVersion,loadDefaults,matches]);
  const browserOnly=!!session.snapshot && !profile;
  useEffect(()=>{
    if (!browserOnly) return;
    try { setChosenModel(window.localStorage.getItem(modelKey) ?? ""); } catch { /* Tab only. */ }
  },[browserOnly]);

  const [target,setTarget]=useState<string>();
  // The target survives a visit to a related chat. Only retain the selected
  // ID and revision. Reopen decisions with a fresh read on return.
  const [librarySelection,selectLibraryFeature]=useState("");
  const draftField = useRef<HTMLTextAreaElement>(null);
  const replyField = useRef<HTMLTextAreaElement>(null);
  function dismissTarget() {
    selectLibraryFeature("");
    setTarget(undefined);
    if (libraryDraftLabel(window.location.hash) === target)
      window.history.replaceState(window.history.state,"",location.pathname+location.search);
    draftField.current?.focus();
  }
  useEffect(()=>{
    const pick=()=>{
      selectLibraryFeature("");
      setTarget(libraryDraftLabel(window.location.hash));
    };
    pick();
    window.addEventListener("hashchange",pick);
    return ()=>window.removeEventListener("hashchange",pick);
  },[]);
  const clearHomeDraft = useCommittedCallback((sent: string) => {
    if (draft === sent) setDraft("");
  });
  const productKey = product ? `${contextRequest}:${product.id}:${product.revision}` : "";
  const libraryActive = libraryProduct !== undefined;
  const currentFeature = libraryProduct && products?.find(item => item.id === libraryProduct.id &&
    item.app === libraryProduct.app && item.kind === libraryProduct.kind && item.primaryArea === libraryProduct.primaryArea);
  const context = libraryActive
    ? currentFeature && currentFeature.revision === libraryProduct?.revision ? currentFeature : undefined
    : product && productKey !== removedProduct ? product : undefined;
  const staleLibrary = !!libraryProduct && (!context || !selectDraftProduct);
  const linkApp = linkedEdition(draft);
  const edition = app ?? localEdition ?? (context && context.app !== "both" ? context.app : linkApp);
  const models = session.snapshot?.models ?? [];
  const plannerModel = routes[savedModels.plan][0];
  const preferredModel = chosenModel || (models.length === 1 ? models[0] : routes[defaults.plan][0]);
  const chatModel = models.includes(preferredModel) ? preferredModel : "";
  const currentModel = task ? (plannerAvailable ? plannerModel : "") : chatModel;
  const online = session.availability === "ready" && session.snapshot?.online === true;
  const newTaskAccess = online && choices.length ? session.snapshot?.newTaskAccess : undefined;
  const directOnly = online && !!session.snapshot?.directOnly;
  const reviewerIssue = directOnly && independent
    ? "T3 cannot start your fresh reviewer. Check the connection or change the preference in Settings." : null;
  const upgrade = online && session.snapshot?.relayIssue === "upgrade"
    ? "Questions work. Update or enable tasks on the Mac relay." : null;
  // Reading Estio guidance or preparing a local draft needs no model.
  // Sending still requires a current route and an available Mac.
  const libraryDraftAvailable = session.availability==="ready" && !!session.snapshot?.routes && app!=="substo";
  const analyzing = !online && session.snapshot?.relayIssue==="analysis";
  const occupied = online && !!session.snapshot?.busy;
  const canSend = (!profile || loadedVersion!==undefined) && online && !occupied && !session.busy && !session.recovery;
  const readingSelection = session.busy?.action === "read" && session.busy.threadId === selection?.id;
  const thread = selection ? session.threads[selection.id] : undefined;
  const latest = thread?.turns.at(-1);
  const canReply = !!thread && thread.turns.length < conversationLimit && latest?.status === "answered";
  const homeLatest = homeThread ? session.threads[homeThread]?.turns.at(-1) : undefined;
  const homeSummary = session.snapshot?.threads.find(t => t.id === homeThread);
  const replacement = homeSummary?.productRevision ? products?.find(item => item.id === homeSummary.productId &&
    isInEdition(item,homeSummary.app) && item.revision > homeSummary.productRevision!) : undefined;
  const homeOutdated = !!(homeThread && session.threads[homeThread]?.productOutdated) || !!replacement;
  const changedProduct = <div role="alert" className="space-y-2 text-sm">
    <p>The original Product revision is no longer current.</p>
    {refreshingProduct === "failed" && <p>Couldn’t refresh Product. Try again.</p>}
    {view === "home" && homeSummary && replacement && openProduct ?
      <>
        <FormButton size="sm" disabled={!!session.busy} onClick={() => openProduct(replacement,homeSummary.app)}>
          <span className="min-w-0 truncate">Open in Product · {replacement.name}</span>
        </FormButton>
        {!libraryActive && draft.trim() && <p>This selects the current product and edition for your unsent question.</p>}
      </> : null}
      {refreshProducts && <FormButton size="sm" disabled={refreshingProduct==="loading" || !!session.busy} onClick={refreshProducts}>
        {refreshingProduct==="loading" ? "Refreshing Product…" : "Refresh Product"}
      </FormButton>}
  </div>;
  const latestInquiry = latest?.workflow?.inquiry ?? latest?.askInput?.inquiry;
  const homeInquiry = homeLatest?.workflow?.inquiry ?? homeLatest?.askInput?.inquiry;
  const summary = session.snapshot?.threads.find(item => item.id === selection?.id) ?? selection;
  const replyModelAvailable = !!summary && models.includes(summary.model);

  useEffect(() => {
    if (view !== "chats") return;
    if (selection && focusDetail.current) {
      focusDetail.current = false;
      headingRef.current?.focus();
    } else if (!selection && returnRow.current) {
      const row = chatList.current?.querySelector<HTMLButtonElement>(`[data-chat-id="${CSS.escape(returnRow.current)}"]`);
      returnRow.current = null;
      if (changeOpener.current?.isConnected && !changeOpener.current.closest("[hidden]")) {
        changeOpener.current.focus();
      } else (row?.disabled ? headingRef.current : row ?? headingRef.current)?.focus();
    }
  }, [selection, view]);

  function chooseModel(model: string) {
    setChosenModel(model);
    if (!profile) try { window.localStorage.setItem(modelKey, model); } catch { /* The preference can stay in this tab. */ }
  }

  const reportedTarget=libraryQuestionTarget(draft);
  const wrongLibraryEdition=!!reportedTarget && edition!=="estio";
  const needsDescription=!!reportedTarget && !draft.trim().includes("\n");
  const needsChoice = mode === "auto" && !staleLibrary && !context && !!edition &&
    session.needsChoice?.app === edition && session.needsChoice.question === draft;
  function start() {
    if (staleLibrary || wrongLibraryEdition || needsDescription || needsChoice || !canSend || staleStart || (task && reviewerIssue) || !edition || !currentModel || !canSubmit(draft) || (context && !isInEdition(context, edition))) return;
    const input = chatRequest.safeParse({
      ...(mode==="auto" && loadedVersion ? {defaultsVersion:loadedVersion} : {}),
      ...(mode === "ask" ? {} : { task: { stage: "plan", planner: true, options: { execution: "adaptive", models: savedModels, mode, ...(maxSteps < 6 ? {maxSteps} : {}), ...(independent ? {independent:true} : {}), push: mode === "auto" && push } } }),
      action: "send", threadId: crypto.randomUUID(), turnId: crypto.randomUUID(), previous: null, question: draft,
      app: edition, product: context ? { id: context.id, revision: context.revision } : null, model: currentModel,
    });
    if (!input.success || input.data.action !== "send") return;
    void session.send(input.data, threadId => {
      setHomeThread(threadId);
      clearHomeDraft(draft);
      if (context && !libraryActive) setRemovedProduct(productKey);
      setMode(defaultMode);
      setPush(false);
    });
  }

  const showOriginal = useCommittedCallback((chat: ChatSummary) => {
    if (!visible || (view !== "home" && view !== "chats") ||
        (linked && (chat.productId !== linked.product.id || chat.app !== linked.app))) return;
    focusDetail.current = true;
    setSelection(chat);
    navigate?.("chats");
  });

  function existingNotice(goal: string, app?: Edition, item?: LookupProduct, source?: ChatTurn) {
    if (!session.duplicate || !navigate) return null;
    const { input, existing } = session.duplicate;
    if (input.fromChat?.turnId !== source?.id || input.app !== app ||
        input.product?.id !== item?.id || input.product?.revision !== item?.revision ||
        taskWording(input.question) !== taskWording(goal)) return null;
    return <div className="space-y-2 rounded-xl bg-form-soft p-3 text-sm">
      <p role="status">This {editionName[existing.app]} request already exists. It started in {existing.mode === "review" ? "Review plan" : "Autonomous"} mode. No new task was created.</p>
      <FormButton type="button" size="sm" disabled={!!session.busy}
        onClick={() => void session.openExisting(showOriginal)}>Open existing task</FormButton>
    </div>;
  }

  function commentRequest(request: SavedCommentDraft) {
    if (app === "substo" || !visible) return <p role="status">Select Estio to return to your saved comment draft.</p>;
    const review = request.mode === "review";
    const model = review ? plannerModel : chatModel;
    const unavailable = !commentAvailable || !libraryDraftAvailable ? "Saved comments are unavailable. Check access before sending."
      : !online ? "Check the Mac connection in Settings."
      : occupied ? "The Mac is busy. Wait for the current step to finish."
      : review ? (!plannerAvailable ? "Check the planning model in Settings." : reviewerIssue)
      : !model ? "Choose an available Ask AI model in Settings." : null;
    return <section data-comment-draft aria-label="Saved comment draft" className="space-y-2">
      <h3 className="font-medium">{review ? "Review plan" : "Ask only"} · Estio</h3>
      <p className="fm-meta">{review ? "Planner · " + routeLabel(savedModels.plan) : model}</p>
      <p className="text-sm">Review the text below. Sending saves it in a new chat and shares it with T3.
        {review && " You must approve the plan before edits start."}</p>
      <CommentComposer request={request} update={updateCommentDraft} ready={canSend && !unavailable}
        busy={!!session.busy || session.recovery} hint={unavailable ?? undefined}
        model={model} send={() => {
          const input = chatRequest.safeParse({
            action: "send", threadId: crypto.randomUUID(), turnId: crypto.randomUUID(), previous: null,
            app: "estio", model, product: null, question: request.text,
            ...(review && { task: { stage: "plan", planner: true, options: {
              execution: "adaptive", models: savedModels, mode: "review", push: false,
              ...(maxSteps < 6 && { maxSteps }), ...(independent && { independent: true }),
            } } }),
          });
          if (input.success && input.data.action === "send") void session.send(input.data, id => {
            updateCommentDraft?.();
            setHomeThread(id);
          });
        }} />
      {review && existingNotice(request.text, "estio")}
    </section>;
  }

  function filingPlan(offer:PlanningOffer) {
    const recheck=session.failedFiling===offer.offer;
    async function checkAgain() {
      if (!recheck || checkingPlan==="checking" || !recheckPlanning) return;
      setCheckingPlan("checking");
      const renewed=await recheckPlanning().catch(()=>false);
      setCheckingPlan(renewed ? undefined : "held");
    }
    const source=products?.find(item=>item.kind==="feature" && item.id===offer.product.id &&
      item.revision===offer.product.revision && isInEdition(item,"estio"));
    const unavailable = app==="substo" ? "Select Estio to continue."
      : !source ? "Refresh Product and check the filing again."
      : !online ? "Check the Mac connection in Settings."
      : occupied ? "The Mac is busy. Wait for the current step to finish."
      : !plannerAvailable ? "Check the planning model in Settings." : reviewerIssue;
    function closeDraft() {
      setCheckingPlan(undefined);
      setPlanningDraft("");
      cancelPlanning?.();
    }
    return <div className="space-y-2">
      <h3 className="font-medium">Review plan · Estio{source && " · " + source.name}</h3>
      <p className="fm-meta">Planner · {routeLabel(savedModels.plan)}</p>
      <p className="fm-meta">Only include details you want to share with T3. The comment and goal stay private. Review the plan before edits start.</p>
      <Composer label="New planning request" actionName="Create plan" placeholder="Describe the change to plan"
        value={planningDraft} setValue={setPlanningDraft} ready={canSend && !unavailable && !recheck}
        busy={session.busy?.action==="send"} hint={unavailable ?? undefined} submit={()=>{
          if (recheck || !canSend || unavailable || !canSubmit(planningDraft)) return;
          const input=chatRequest.safeParse({
            action:"send", threadId:crypto.randomUUID(), turnId:crypto.randomUUID(), previous:null,
            app:"estio", model:plannerModel, product:offer.product, question:planningDraft, fromFiling:offer.offer,
            task:{stage:"plan",planner:true,options:{execution:"adaptive",models:savedModels,
              ...(maxSteps<6 ? {maxSteps} : {}), ...(independent ? {independent:true} : {}), mode:"review", push:false}},
          });
          if (input.success && input.data.action==="send") void session.send(input.data,id=>{
            closeDraft();
            setHomeThread(id);
          });
        }}>
        <FormButton type="button" size="sm" disabled={checkingPlan==="checking" || !!session.busy || !!session.recovery} onClick={closeDraft}>Discard request</FormButton>
      </Composer>
      {recheck && <div className="space-y-2">
        <p role="status" className="text-sm">{checkingPlan==="held"
          ? "Routing is unavailable or the filing changed. Your draft is still here."
          : "No new plan was found. Recheck routing without sending your draft."}</p>
        <FormButton size="sm" loading={checkingPlan==="checking"} disabled={!!session.busy || app==="substo"}
          onClick={checkAgain}>Recheck routing</FormButton>
      </div>}
      {existingNotice(planningDraft,"estio",source)}
    </div>;
  }

  function planRuleEditor(chat?: ChatSummary, turn?: ChatTurn) {
    const plan = turn?.workflow;
    if (!ruleRecorded || !visible || !chat?.productId || !chat.productRevision || !turn || staleDetail ||
        turn.status !== "answered" || plan?.stage !== "plan" || !plan.result || plan.declined ||
        plan.guidanceChanged || plan.guidance?.match !== "explicit" || session.threads[chat.id]?.productOutdated) return null;
    const record = products?.find(item => item.id === chat.productId && item.revision === chat.productRevision &&
      item.name === plan.guidance?.label && isInEdition(item,chat.app));
    if (!record || turn.guidance && (turn.guidance.match !== "explicit" || turn.guidance.app !== chat.app ||
        turn.guidance.id !== record.id || turn.guidance.name !== record.name || turn.guidance.revision !== record.revision)) return null;
    return <ProductRuleEditor key={"plan-rule-" + turn.id} product={record} app={chat.app} fromPlan
      onRecorded={() => {
        ruleRecorded();
        void session.read(chat.id);
      }} />;
  }

  function comparePlan(chat?: ChatSummary) {
    if (!chat || !visible || !products || !refreshProducts || staleDetail || refreshingProduct === "loading" ||
        refreshingProduct === "failed" || session.busy) return null;
    const current = session.threads[chat.id];
    if (!current || current.productOutdated) return null;
    const baseline = planRules(chat,current.turns,products);
    return baseline && <PlanRuleCheck key={current.turns.at(-1)?.id} baseline={baseline} refresh={refreshProducts} />;
  }

  function suggestedProduct(chat?: ChatSummary, turn?: ChatTurn) {
    const source = turn?.guidance;
    if (!chat || chat.productId || !openProduct || staleDetail || turn?.workflow || turn?.status !== "answered" ||
        source?.match !== "advisory" || source.app !== chat.app) return null;
    const match = products?.find(item => item.id === source.id && item.name === source.name &&
      item.revision === source.revision && isInEdition(item,source.app));
    if (!match) return null;
    return <div className="space-y-1 text-sm">
      <FormButton size="sm" disabled={!!session.busy} onClick={() => openProduct(match,source.app)}>
        <span className="min-w-0 truncate">Select suggested product · {match.name}</span>
      </FormButton>
      <p className="text-form-muted">Opens {editionName[source.app]} in Product. This chat stays unlinked.</p>
      {!libraryActive && draft.trim() && <p>This selects the product and edition for your unsent question.</p>}
    </div>;
  }

  function planFromAnswer(chat?: ChatSummary, turn?: ChatTurn) {
    if (!chat || !turn?.answer || turn.workflow || turn.status !== "answered" || !choices.length) return null;
    const source = chat.productId ? products?.find(item => item.id === chat.productId && isInEdition(item,chat.app)) : undefined;
    const excerpt = researchExcerpt(turn.answer);
    const unavailable = chat.productId && !source ? "Refresh Product to check the original feature."
      : reviewerIssue ? reviewerIssue
      : !plannerAvailable ? "Choose an available planning model in Settings."
      : staleDetail ? "Check the latest answer before planning."
      : occupied ? "The Mac is busy. Wait for the current step to finish."
      : !online ? "Check the Mac connection in Settings." : undefined;
    return <ResearchPlan key={turn.id} planner={routeLabel(savedModels.plan)} edition={editionName[chat.app]} product={source?.name}
      turn={turn} excerpt={excerpt} disabled={!canSend} unavailable={unavailable}
      existing={goal => existingNotice(goal, chat.app, source, turn)}
      submit={question => {
        if (!canSend || unavailable || !canSubmit(question)) return;
        const input = chatRequest.safeParse({
          action: "send", threadId: crypto.randomUUID(), turnId: crypto.randomUUID(), previous: null, question,
          app: chat.app, model: plannerModel, product: source ? {id:source.id,revision:source.revision} : null,
          fromChat:{threadId:chat.id,turnId:turn.id,excerpt},
          task:{stage:"plan",planner:true,options:{execution:"adaptive",models:savedModels,
            ...(maxSteps < 6 ? {maxSteps} : {}), ...(independent ? {independent:true} : {}), mode:"review", push:false}},
        });
        if (!input.success || input.data.action !== "send") return;
        void session.send(input.data, (id, created) => {
          if (view === "home" || !created) setHomeThread(id);
          else {
            focusDetail.current = true;
            setSelection(created);
          }
        });
      }} />;
  }

  function reviewUpdatedProduct(chat?:ChatSummary, current?:LookupProduct) {
    if (!chat?.productRevision || !current || current.id!==chat.productId || current.revision<=chat.productRevision ||
        !isInEdition(current,chat.app)) return;
    const turns=session.threads[chat.id]?.turns;
    const last=turns?.at(-1);
    const w=last?.workflow;
    if (!turns || last?.status!=="answered" || !w || w.guidance?.match!=="explicit" || !w.guidance.label ||
        turns.some(t=>t.workflow?.stage!=="plan")) return;
    return <UpdatedTaskProduct key={JSON.stringify([last.id,current])} app={chat.app}
      w={w} choices={choices} profile={profile}
      previous={{name:w.guidance.label,revision:chat.productRevision}} product={current} question={w.result?.question}
      disabled={!canSend || staleDetail || refreshingProduct==="loading" || refreshingProduct==="failed"}
      submit={(command,message)=>proceed(command,chat.id,message,current)} />;
  }

  function settlementControl(id:string,latest:ChatTurn) {
    const thread=session.threads[id];
    if(!latest.workflow || !thread || staleDetail || thread.turns.at(-1)?.id!==latest.id) return null;
    if(thread.reopen) {
      return <div className="flex flex-wrap items-center gap-2 text-sm text-form-muted">
        <span role="status">{({
          available:"T3 marked this thread as settled. Reopen it here to continue. This sends no prompt and starts no work.",
          pending:"The Mac will check the original T3 thread. This task stays paused.",
          open:"The Mac confirmed the original T3 thread is open. Choose the next step when ready.",
          review:"The Mac could not confirm the thread is open. Check its status in T3 before continuing.",
        })[thread.reopen]}</span>
        {thread.reopen==="available" && <FormButton size="sm" disabled={!!session.busy || session.recovery || !session.snapshot?.online}
          onClick={()=>void session.settleTask(id,latest.id,"reopen-thread")}>Reopen in T3</FormButton>}
        {thread.reopen==="pending" && <FormButton size="sm" disabled={!!session.busy}
          onClick={()=>void session.read(id)}>Check thread status</FormButton>}
      </div>;
    }
    if(!thread.settlement) return null;
    const reason = thread.settlementHold && ({
      pinned:"The Mac found a pinned T3 thread. Keep it pinned to leave it open. To settle it, unpin it in T3 first.",
      snoozed:"The Mac found a snoozed T3 thread. Wait for the snooze to end before checking again.",
      waiting:"A T3 thread was waiting for input. Resolve the request before checking again.",
      busy:"A T3 thread was waiting for other work. Check again when that work finishes.",
    })[thread.settlementHold];
    return <div className="flex flex-wrap items-center gap-2 text-sm text-form-muted">
          <span role="status">{({
            available:"Task closed. Keep this chat and settle its thread in T3.",
            pending:"Waiting for the Mac to settle this T3 thread.",
            settled:"T3 thread settled. This chat stays available.",
            review:reason ? "Task closed. " + reason : "T3 settlement unconfirmed. The task result stays saved.",
          })[thread.settlement]}</span>
          {thread.settlement==="pending" ?
            <FormButton size="sm" disabled={!!session.busy} onClick={()=>void session.read(id)}>Check status</FormButton> :
            thread.settlement!=="settled" && <FormButton size="sm" disabled={!!session.busy || session.recovery}
              onClick={()=>void session.settleTask(id,latest.id)}>
              {thread.settlement==="review"?"Check and settle in T3":"Settle in T3"}
            </FormButton>}
        </div>;
  }

  function endTaskControl(id:string, turn:ChatTurn, outdated?:boolean) {
    const w=turn.workflow;
    if (!w || w.cancelled || w.declined) return null;
    const turns=session.threads[id]?.turns;
    if (turn.status==="answered" && turns?.at(-1)?.id===turn.id && w.head &&
        (w.stage==="implement" || w.stage==="verify") && failedExecutionChecks(turns.slice(0,-1),w,turn.question)) {
      const {head,stage}=w;
      return <FinishTask key={"close-" + turn.id} failed head={head} disabled={staleDetail || !!session.busy || session.recovery}
        finish={()=>void session.closeFailed(id,turn.id,head,stage)} />;
    }
    if (w.stage==="push" && w.head && w.modelPlan && turns?.at(-1)?.id===turn.id && completedPush(turns)?.planned) {
      const head=w.head;
      return <FinishTask key={"branch-"+turn.id} branch={taskBranch(id)} head={head} disabled={staleDetail || !!session.busy || session.recovery}
        finish={()=>void session.finishBranch(id,turn.id,head)} />;
    }
    if (w.stage === "verify" && w.head && w.modelPlan && turns && pushCheck(turns)?.planned) {
      const head=w.head;
      return <FinishTask key={"finish-" + turn.id} head={head} disabled={staleDetail || !!session.busy || session.recovery}
        finish={()=>void session.finishLocal(id,turn.id,head)} />;
    }
    if (!session.snapshot?.routes || w.stage !== "plan") return null;
    const unsent=turn.status==="blocked" && turns?.length===1 && !w.head && !w.result;
    const unsuccessful=turn.status==="answered" && w.head && w.result?.ok===false && !outdated && !w.guidance?.review;
    if (unsent || (unsuccessful && turns?.every(t=>t.workflow?.stage==="plan"))) {
      return <div className="flex flex-wrap items-center gap-2">
        <FormButton size="sm" disabled={staleDetail || !!session.busy || session.recovery}
          onClick={() => void session.closeRequest(id,turn.id,w.head ?? null)}>Close request</FormButton>
        <p className="text-sm text-form-muted">Remove from Needs you and keep this conversation in Chats.</p>
      </div>;
    }
    if (turn.status !== "answered" ||
        (!outdated && !w.guidanceChanged && !w.guidance?.review) || !w.head ||
        !w.result || (!w.guidance?.review && !(outdated && !w.result.ok) && (!w.result.ok || !w.modelPlan))) return null;
    const head=w.head;
    return <FormButton size="sm" disabled={staleDetail || !!session.busy || session.recovery}
      onClick={() => void session.decline(id,turn.id,head)}>
      {outdated || w.guidanceChanged ? "Decline outdated plan" : "Decline held plan"}
    </FormButton>;
  }

  function proceed(command: Command, id = selection?.id, correction?: string, choice?: LookupProduct) {
    const conversation = id && session.threads[id];
    const latest = conversation ? conversation.turns.at(-1) : undefined;
    const summary = session.snapshot?.threads.find(t => t.id === id) ?? (view==="work" && conversation ? conversation.summary : undefined);
    if (!canSend || !summary || !latest?.workflow || (latest.status !== "answered" && !latest.canReplan && !latest.canReapprove)) return;
    const w = advance(command, latest.workflow, false, latest.canReplan || latest.canReapprove);
    if (!choices.includes(w.route)) return;
    void session.send({ action: "send", threadId: summary.id, turnId: crypto.randomUUID(), previous: latest.id,
      app: summary.app, model: routes[w.route][0], task: command, ...(choice ? {chooseProduct:choice} : {}), question: correction ?? taskText(w,command), product: null }, () => {});
  }

  function taskAction(chat:ChatSummary | undefined, turn:ChatTurn, outdated:boolean) {
    if (!chat) return null;
    const current=session.threads[chat.id];
    if (!current || !turn.workflow || current.turns.at(-1)!==turn || !showTaskAction(turn,outdated,!!current.publication)) return null;
    return <TaskAction key={turn.id} thread={current} w={turn.workflow} stopped={turn.canReplan}
      profile={profile} products={products} chooseIn={chat.productId===null ? chat.app : undefined}
      choices={choices} directOnly={directOnly} releaseNotice={session.releaseNotice}
      disabled={staleDetail || !canSend || current.reopen==="pending"}
      decline={head=>void session.decline(chat.id,turn.id,head)}
      submit={(command,note,choice)=>proceed(command,chat.id,note,choice)} />;
  }

  function workControls(chat:ChatSummary) {
    const current=session.threads[chat.id];
    const turn=current?.turns.at(-1);
    if (!visible || !current || !turn?.workflow || staleDetail || (app && app!==chat.app)) return null;
    const listed=session.snapshot?.threads.find(t=>t.id===chat.id);
    if (session.availability!=="ready" || !session.snapshot?.routes ||
        (!listed && session.snapshot.threads.length<50) ||
        (listed && (listed.app!==chat.app || listed.updated>chat.updated || listed.productId!==chat.productId ||
        listed.productRevision!==chat.productRevision || listed.task?.state!==chat.task?.state || listed.task?.label!==chat.task?.label)))
      return <p role="status">Task status changed. Refresh task history before continuing.</p>;
    const record=products?.find(item=>item.id===chat.productId && isInEdition(item,chat.app));
    const earlier=record && !!chat.productRevision && record.revision>chat.productRevision;
    const outdated=!!current.productOutdated || !!earlier;
    const w=turn.workflow;
    const inquiry=w.inquiry;
    return <section aria-label="Task controls" className="space-y-3">
      {current.taskAccess && <p className="text-form-muted">This task · {accessLabel[current.taskAccess]}</p>}
      {outdated && changedProduct}
      {turn.guidance && <GuidanceSources key={turn.id} source={turn.guidance} products={products} refresh={refreshProducts}/>}
      {w.result && (w.stage==="plan" || w.declined || w.guidanceChanged || !w.result.ok) &&
        <TaskReport w={w} change={turn.change} outdated={outdated} retryFullRequest={turn.retryFullRequest}
          comparison={!outdated && comparePlan(chat)}/>}
      {turn.status==="sending" && inquiry &&
        <OwnerInquiry key={inquiry.ref} inquiry={inquiry} draft={inquiryDraft(chat.id,turn.id,inquiry)}
          disabled={!!session.busy} submit={answers=>void session.answer(chat.id,turn.id,inquiry.ref,answers)}/>}
      {settlementControl(chat.id,turn)}
      <PauseTask key={"pause-"+turn.id} turn={turn} disabled={!!session.busy} pause={action=>void session.pause(chat.id,turn.id,action)}/>
      {taskAction(chat,turn,outdated)}
      {earlier && reviewUpdatedProduct(chat,record)}
      {endTaskControl(chat.id,turn,outdated)}
    </section>;
  }

  function reply() {
    if (!canSend || !summary || !latest || !canReply || !replyModelAvailable) return;
    const question = replies[summary.id] ?? "";
    if (!canSubmit(question) || libraryReplyHint(question,summary.app)) return;
    const input = chatRequest.safeParse({
      action: "send", threadId: summary.id, turnId: crypto.randomUUID(), previous: latest.id, question,
      app: summary.app, product: null, model: summary.model,
    });
    if (!input.success || input.data.action !== "send") return;
    void session.send(input.data, () => {
      setReplies(current => current[summary.id] === question ? { ...current, [summary.id]: "" } : current);
    });
  }

  const staleRelay = !online && session.snapshot?.relayRemainingMs===0;
  const status = session.availability === "checking" ? "Checking connection…"
    : session.availability === "disabled" ? "Pilot setup required"
    : session.availability === "error" ? "Connection status unavailable"
    : !online && session.watching ? "Waiting for an answer…"
    : analyzing ? "Analyzing a thread" : occupied ? "Mac busy" : online ? "Mac online" : staleRelay ? "Connection needs a check" : "Mac offline";
  const guidance = session.availability === "checking" ? "Checking whether Ask AI is ready."
    : session.availability === "disabled" ? "Ask AI needs pilot setup. See Settings."
    : !online && session.watching ? "Waiting for the current answer."
    : session.availability === "error" ? "Couldn’t check the Mac connection. Your draft is still here."
    : analyzing ? "DearBuild is analyzing a thread. Your draft will stay here."
    : staleRelay ? "Select Check connection to refresh the Mac status. Your draft is still here."
    : !online ? "The Mac relay is offline. Check again when your Mac is ready."
    : occupied ? "The Mac is working on another step. You can keep writing here."
    : !task && !models.length && choices.length ? "Ask only is unavailable. Choose Review plan or Autonomous."
    : !models.length && !choices.length ? "No pilot models are available. See Settings."
    : staleStart ? "Load saved defaults or switch to Review plan before starting."
    : task && reviewerIssue ? reviewerIssue
    : task && !plannerAvailable && choices.length ? "Choose an available planning model in Settings."
    : task && !plannerAvailable ? "Planning is unavailable. Check your connection and planning model in Settings."
    : wrongLibraryEdition ? "Choose Estio or remove the Library target before sending."
    : needsDescription && !task ? libraryQuestionHint
    : needsDescription && mode === "auto" ? "Describe what should change before starting your task."
    : needsDescription ? "Describe what should change before creating your plan."
    : !edition ? "Choose Estio or Substo, or paste a link to one app."
    : !currentModel ? "Choose a model for this conversation."
    : context && !isInEdition(context, edition) ? "Choose the product’s edition or remove the product context."
    : linkApp && linkApp !== edition ? `This request uses ${editionName[edition]}. The link points to ${editionName[linkApp]}.`
    : task ? "Answer task questions here. Your Mac controls T3 command access."
    : `New chat uses ${currentModel}.`;

  const staleList = session.availability === "error" && session.snapshot && !displayed &&
    (view === "work" || view === "chats") && <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
      <span>Couldn’t update these results. They may have changed.</span>
      <FormButton size="sm" disabled={!!session.busy} onClick={() => void session.refresh()}>Check again</FormButton>
    </div>;
  const notices = <>
    {staleList}
    {staleDetail && view!=="work" && <div role="status" className="space-y-2 rounded-xl bg-form-soft p-3 text-sm">
      <p>{session.watching === displayed ? "Connection interrupted. Checking again shortly." :
        "Couldn’t confirm the latest update. Check again before continuing."}</p>
      {!shouldCheckAnswer(view === "home" ? homeLatest : latest, session.watching === displayed) &&
        <FormButton size="sm" disabled={!!session.busy} onClick={() => void session.read(displayed)}>Check latest update</FormButton>}
    </div>}
    {session.recovery && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-form-soft p-3">
      <p role="status" className="text-sm">{session.taskRecovery
        ? "Couldn’t confirm this task. Checking its status will not send another request."
        : "The send result is unknown. Check the conversation before sending again."}</p>
      <FormButton size="sm" disabled={!!session.busy} onClick={() => void session.checkSend()}>
        {session.taskRecovery ? "Check task status" : "Check sent question"}
      </FormButton>
    </div>}
    {session.notice && <p role="status" className="rounded-xl bg-form-soft p-3 text-sm text-form-body">{session.notice}</p>}
  </>;

  const active = useChatPages(session.snapshot, session.request, "active", app, view === "work");
  // Returning from changes must revalidate the product before showing chats.
  const browsingChanges = linked && showChanges === linked && !!(session.snapshot?.changes || session.snapshot?.routes);
  const [followUp,setFollowUp] = useState(false);
  const [includeSettled,showSettled]=useState(false);
  useEffect(()=>{showSettled(false);},[view,app,linked]);
  const canFollowUp = !linked && !!session.snapshot?.routes;
  const settlement = canFollowUp && followUp;
  useEffect(() => { if (view !== "chats" || !canFollowUp) setFollowUp(false); }, [view,canFollowUp]);
  const preserveFollowUpFocus = useCommittedCallback((rows: ChatSummary[]) => {
    const focused = chatList.current?.querySelector<HTMLElement>("[data-chat-id]:focus");
    if (focused && !rows.some(row => row.id === focused.dataset.chatId)) headingRef.current?.focus();
  });
  const history = useChatPages(session.snapshot, session.request, view === "chats" && visible && !browsingChanges
    ? settlement ? "settlement" : "chats" : undefined,
    settlement ? app : linked?.app, true, linked?.product,
    settlement && !selection ? preserveFollowUpFocus : undefined);
  const previousLink = useRef(linked);
  const reading = !!session.busy;
  useEffect(() => {
    onAvailable?.(session.snapshot && { snapshot: session.snapshot, read: session.request, busy: reading });
  }, [onAvailable, session.snapshot, session.request, reading]);
  useEffect(() => {
    if (previousLink.current === linked) return;
    previousLink.current = linked;
    changeOpener.current = null;
    returnRow.current = null;
    const task = linked?.initial;
    if (linked && task?.task && task.productId === linked.product.id && task.app === linked.app &&
        task.productRevision && task.productRevision <= linked.product.revision && view === "chats") {
      focusDetail.current = true;
      setPicked({ chat: task, scope: linked });
      void session.read(task.id);
      return;
    }
    setPicked(previous => previous?.scope === linked ? previous : undefined);
    if (view === "chats") headingRef.current?.focus();
  }, [linked, view, session.read]);
  const pages = view === "chats" ? history : active;
  const waitingChats = session.snapshot?.threads.filter(item =>
    (!app || app === item.app) && !item.task && (item.askWaiting || item.pending)) ?? [];
  const questions = waitingChats.filter(t => t.askWaiting === "answer" || t.askWaiting === "native");
  const decisions = active.rows.filter(t => (!app || app === t.app) && t.task?.state === "attention")
    .sort((a,b) => b.updated.localeCompare(a.updated));
  const needsOwner = questions.length > 0 || decisions.length > 0;
  useEffect(() => { onAttention?.(needsOwner); }, [needsOwner, onAttention]);
  function openSummary(chat: ChatSummary) {
    focusDetail.current = true;
    setSelection(chat);
    navigate?.("chats");
    void session.read(chat.id);
  }
  // Use the same chat session and read path as Work. The Home shortcuts
  // cannot submit an answer, approve a step or start a second conversation.
  const inbox = view === "home" && visible && navigate && attentionHost && needsOwner;
  const requests = [...questions, ...decisions];
  const inboxMore = inbox && (requests.length > 2 || pages.more);
  const attention = inbox && createPortal(
    <section aria-label="Ask AI requests" className="space-y-2">
      <ul className="space-y-2" aria-live="polite">
        {requests.slice(0, 2).map(chat => <li key={chat.id}>
          <button type="button" disabled={!!session.busy} onClick={() => openSummary(chat)}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-form-soft px-3 py-2.5 text-left text-sm hover:bg-form-soft-hover focus-visible:outline-2">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="block font-semibold text-form-accent">{chatStatus(chat)}</span>
              <span className="block text-xs text-form-muted">Ask AI · {editionName[chat.app]}</span>
              <span className="line-clamp-2">{chat.title}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-form-muted" aria-hidden="true" />
          </button>
        </li>)}
      </ul>
      {inboxMore && <FormButton size="sm" onClick={() => navigate("work")}>
        See all active tasks
      </FormButton>}
    </section>, attentionHost);
  const pendingChats = navigate && waitingChats
    .filter(chat => view !== "home" || (chat.id !== homeThread && !(inbox && questions.includes(chat))))
    .map(chat => <FormButton key={chat.id} size="sm" className="max-w-full" disabled={!!session.busy}
      onClick={() => openSummary(chat)}>
      <span className="truncate">{chatStatus(chat)} · {chat.title}</span>
    </FormButton>);
  const tasks = active.rows.filter(t => t.task && t.task.state !== "done" && !(inbox && t.task.state === "attention") &&
    (!app || t.app === app) && (view !== "home" || t.id !== homeThread))
    .sort((a,b) => Number(b.task?.state==="attention")-Number(a.task?.state==="attention") ||
      b.updated.localeCompare(a.updated));
  const taskList = navigate && (tasks.length > 0 || pages.error || pages.older) && <section aria-label="Active tasks" className="border-t border-form-line pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Active tasks</h3>

    </div>
    <ul className="divide-y divide-form-line" aria-live="polite">
      {tasks.slice(0, view === "home" ? 2 : 50).map(t => <li key={t.id}>
        <button type="button" className="flex w-full flex-wrap items-center justify-between gap-x-3 py-2 text-left text-sm"
          disabled={!!session.busy} onClick={() => openSummary(t)}>
          <span className="min-w-0 grow basis-36 truncate text-left">{t.title}</span>
          <span className={t.task?.state === "attention" ? "font-semibold text-form-accent" : "text-form-muted"}>
            {t.task?.label}
          </span>
        </button>
      </li>)}
    </ul>
    {view === "home" && !inboxMore && (tasks.length > 2 || pages.more) && <FormButton size="sm" onClick={() => navigate("work")}>
      {pages.more || inbox ? "See all active tasks" : `See all ${tasks.length} active tasks`}
    </FormButton>}
    {pages.older && !tasks.length && !pages.checking && !pages.error && <p>No older active tasks.</p>}
    {(view === "work" || pages.error) && pages.controls}
  </section>;

  const refreshLink = linked && returnProduct && refreshProducts ? () => {
    returnProduct();
    refreshProducts();
  } : undefined;
  const changes = session.snapshot && (session.snapshot.changes || (linked && session.snapshot.routes)) && <RecentChanges title={changeHeading} products={products} openProduct={openProduct}
    key={linked ? JSON.stringify([linked.app, linked.product.id, linked.product.revision]) : app ?? "all"}
    product={linked?.product} refreshProduct={refreshLink} app={linked?.app ?? app ?? null} releaseNotice={linked ? undefined : session.releaseNotice}
    snapshot={session.snapshot} read={session.request} refresh={()=>void session.refresh()} busy={!!session.busy}
    open={change => {
      const id = change.thread;
      if (!id) return;
      changeOpener.current = linked ? document.activeElement?.closest("details")?.querySelector("summary") ?? null : null;
      const chat = session.snapshot?.threads.find(t => t.id === id);
      if (chat) {
        if (linked && (chat.productId !== linked.product.id || chat.app !== linked.app)) return;
        focusDetail.current = true;
        setSelection(chat);
        navigate?.("chats");
        void session.read(id);
      }
      else {
        if (change.app === "both" || change.app === "platform") return;
        focusDetail.current = true;
        setSelection({ id, title: change.what, app: change.app, model: "", productId: change.product?.id ?? null, productRevision: change.product?.revision, updated: change.at });
        navigate?.("chats");
        void session.read(id);
      }
    }} />;
  if(targetChat && (!directChat || (app && app!==directChat.app))){
    const unavailable=resolved?.target===targetChat || session.availability==="disabled" || session.availability==="error";
    return <section className="space-y-3 rounded-xl bg-form-surface p-4 text-sm">
      <a className="underline" href={"#!"+view}>Back to {view==="work"?"Work":"Chats"}</a>
      <p role="status">{unavailable?"Conversation unavailable in this view. Check the link, edition and account.":"Opening conversation…"}</p>
    </section>;
  }
  if(view==="chats" && (direct==="t3" || (typeof direct==="object" && direct.source==="t3"))){
    const id=direct==="t3"?undefined:direct.id;
    return <T3Chats key={(app??"all")+":"+(id??"list")} id={id} app={app}/>;
  }
  if (view==="work") {
    const listed=[...tasks,...waitingChats];
    // Closing a task removes it from the active page. Keep its confirmation
    // and settlement receipt on screen until the owner returns to the list.
    const opened=workTask && session.threads[workTask]?.summary;
    if (opened && opened.task && (!app || opened.app===app) && !listed.some(t=>t.id===opened.id)) listed.push(opened);
    // The selected conversation can be older than the first page of active tasks.
    if(deliveryReview && summary?.id===deliveryReview && summary.task?.state==="attention" &&
        (!app || app===summary.app) && !listed.some(t=>t.id===summary.id)) listed.push(summary);
    const rows:WorkRow[]=listed.map(t=>({
      id:t.id,title:t.title,settled:t.settled,source:"DearBuild",at:t.updated,status:chatStatus(t),pending:!t.task,
      taskApp:t.task?t.app:undefined,
      exitDeliveryReview:t.id===deliveryReview?()=>setDeliveryReview(undefined):undefined,
      open:session.busy?undefined:()=>openSummary(t),
      lane:t.task?.state==="done"?"results":t.task?.state==="attention"||t.askWaiting?"attention":"progress",
      content:<FormButton size="sm" disabled={!!session.busy} onClick={()=>openSummary(t)}>Open chat</FormButton>
    }));
    if(directChat && !rows.some(r=>r.id===directChat.id)){
      const chat=directChat;
      const last=session.threads[chat.id]?.turns.at(-1);
      rows.push({id:chat.id,title:chat.title,at:chat.updated,settled:chat.settled,source:"DearBuild",status:chatStatus(chat),detail:true,
        taskApp:chat.task?chat.app:undefined,lane:chat.task?.state==="done"||last?.status==="answered"?"results":"progress",
        content:chat.task?null:<div className="space-y-2"><h3 className="font-medium">Latest answer</h3>
          <p className="whitespace-pre-wrap">{last?.answer||"No answer yet. Open the chat to check progress."}</p></div>});
    } else if(directChat) {
      const row=rows.find(r=>r.id===directChat.id)!;
      row.detail=true;
    }
    const toolbar=<>{tasks.length>3 && session.snapshot?.changes &&
      <button className="underline" onClick={()=>changeHeading.current?.focus()}>Jump to recent changes</button>}
      {pages.controls}</>;
    return <div ref={workView} className="space-y-4 [&:has([data-thread-detail])_.work-history]:hidden">
      {notices}
      {/* A configured workspace can read saved threads even without a live task route. */}
      <WorkTaskReader.Provider value={{session,selected:workTask ?? directChat?.id,select:setWorkTask,controls:workControls}}>
      <WorkVisibility.Provider value={visible}>
      {navigate && session.snapshot?.routes ? <TrackedThreads savedOnly={!choices.length} findKnowledge={findKnowledge} app={app} rows={rows} toolbar={toolbar}
        onSync={()=>{if(!session.busy) void session.refresh();}}
        resume={(id,summary)=>{
          const chat=session.snapshot?.threads.find(t=>t.id===id)??active.rows.find(t=>t.id===id);
          openSummary(chat??{id,...summary,model:"",productId:null});
        }} draftBusy={!!draft || separateDraft}
        prepare={(target,goal)=>{
          if(draft || separateDraft || (app && app!==target)) return;
          setHomeThread(undefined);
          setRemovedProduct(productKey);
          setLocalEdition(target);
          setMode("review");
          setPush(false);
          setDraft(goal);
          navigate("home");
        }}/> : <OwnerPanels view="work" app={app} pipeline={{rows,toolbar}}/>}
      </WorkVisibility.Provider>
      </WorkTaskReader.Provider>
      {session.snapshot?.changes && <div className="work-history">{changes}</div>}
    </div>;
  }

  if (view === "home") return <section aria-label="Ask AI" className={`${panel} space-y-3 border border-form-line sm:space-y-4`}>
    <div className="flex items-start gap-2.5 sm:gap-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-form-tile-blue text-form-accent sm:size-10 sm:rounded-xl">
        <Sparkles aria-hidden="true" className="size-4 sm:size-5" />
      </span>
      <div>
        <h2 className={heading}>Ask AI</h2>
        <p className="text-sm text-form-muted">{analyzing ? "Checking the connection automatically." : upgrade ?? (choices.length && !models.length ? "Start a T3 task." : choices.length || task ? "Ask a question or start a T3 task." : session.snapshot?.routes ? "Task planning is unavailable. Check the Mac connection in Settings." : "Explore product decisions and plans in a read-only chat.")}</p>
      </div>
      {navigate && <button type="button" className="ml-auto flex shrink-0 items-center gap-1.5 rounded-full bg-form-soft px-2.5 py-1 text-xs font-medium text-form-ink hover:underline"
        aria-label="T3 Code connection settings" onClick={() => navigate("settings")}>
        <span aria-hidden="true" className={`size-2 rounded-full ${online ? "bg-form-added" : "bg-form-muted"}`} />
        T3 Code
      </button>}
    </div>
    {target && !separateDraft && libraryDraftAvailable && <LibraryTargetDraft key={target} target={target}
      chats={session.snapshot?.threads} openChat={navigate && !linked ? openSummary : undefined}
      selection={librarySelection} select={selectLibraryFeature} refresh={refreshProducts} relatedWork={libraryWork}
      products={selectDraftProduct && products ? products : []} occupied={!!draft} dismiss={dismissTarget}
      busy={!!session.busy || (!!profile && !loadedVersion) || refreshingProduct==="loading" || refreshingProduct==="failed"}
      askAvailable={!!chatModel}
      prepare={(nextMode,item)=>{
        if (draft || libraryDraftLabel(window.location.hash)!==target || (nextMode==="ask" && !chatModel)) return;
        setMode(nextMode);
        setPush(false);
        setLocalEdition("estio");
        if (item) selectDraftProduct?.(item, "estio");
        setRemovedProduct(item ? "" : productKey);
        setHomeThread(undefined);
        setDraft(libraryHeading(target)+"\n\n", item ?? null);
        dismissTarget();
      }}/>}
    {commentDraft ? commentRequest(commentDraft) : planning ? filingPlan(planning) : <Composer fieldRef={draftField} label="Question" actionName={mode === "auto" ? "Start autonomous task" : task ? "Create plan" : undefined} placeholder={task ? "What would you like to change?" : "What would you like to understand or plan?"} value={draft} setValue={setDraft}
      ready={!staleLibrary && !wrongLibraryEdition && !needsDescription && !needsChoice && canSend && !staleStart && (task ? plannerAvailable && !reviewerIssue : models.length > 0) && (!context || !edition || isInEdition(context, edition))}
      busy={session.busy?.action === "send" && !session.busy.threadId} submit={start} hint={guidance}>
      {app ? <span className="shrink-0 rounded-md bg-form-soft px-2.5 py-1.5 text-sm font-medium">{editionName[app]}</span>
        : <label className="fm-label">
          <span className="sr-only">Chat edition</span>
          <select required className="fm-field max-w-full" value={edition ?? ""} onChange={event => {
            const value = event.target.value;
            setLocalEdition(value === "estio" || value === "substo" ? value : undefined);
          }}>
            <option value="">Choose edition</option>
            <option value="estio">Estio</option>
            <option value="substo">Substo</option>
          </select>
        </label>}
      {(choices.length > 0 || task) && <select aria-label="Task mode" className="fm-field max-w-full !w-auto" value={mode}
        onChange={event => {
          setMode(event.target.value as Mode);
          setPush(false);
        }}>
        <ModeOptions />
      </select>}
      {needsChoice && <div className="w-full min-w-0 space-y-2 text-sm">
        <p role="status">Several products match. No task started. Choose one product or switch to Review plan for changes across products.</p>
        {selectDraftProduct && products && edition && <TaskProductChooser key={edition}
          products={products.filter(item => isInEdition(item, edition))}
          disabled={!!session.busy} choose={item => {
            if (libraryActive) setDraft(draft,item);
            selectDraftProduct(item, edition);
          }} />}
      </div>}
      {task && (independent || maxSteps < 6) && <p className="text-sm text-form-muted">
        Up to {maxSteps} implementation {maxSteps === 1 ? "step" : "steps"}{independent && " · Fresh reviewer requested"}
      </p>}
      {task && <p className="flex flex-wrap gap-x-3 text-sm text-form-muted">
        <span>Planner · {routeLabel(savedModels.plan)}</span>
        {newTaskAccess && <span>Mac at last check · {accessLabel[newTaskAccess]}</span>}
      </p>}
      {staleStart && profile ?
        <FormButton type="button" size="sm" onClick={()=>loadDefaults(profile)}>Load saved defaults</FormButton> :
        task && <TaskSettings directOnly={directOnly} auto={mode === "auto"} push={push} setPush={setPush} />}
      {!task && models.length > 0 && <select required aria-label="Ask AI model" className="fm-field max-w-full !w-auto"
        value={currentModel} onChange={event => chooseModel(event.target.value)}>
        <option value="">Choose model</option>
        {models.map(m => <option key={m} value={m}>{m}</option>)}
      </select>}
      {staleLibrary && <div className="w-full space-y-2 text-sm">
        <p role="alert">The selected revision is unavailable. Your draft is still here.</p>
        {currentFeature && currentFeature.revision > libraryProduct.revision && selectDraftProduct &&
          <FormButton type="button" size="sm" disabled={!!session.busy} onClick={()=>setDraft(draft,currentFeature)}>
            Use {currentFeature.name} · revision {currentFeature.revision}
          </FormButton>}
        <FormButton type="button" size="sm" disabled={!!session.busy} onClick={()=>setDraft(draft,null)}>Remove feature</FormButton>
      </div>}
      {!staleLibrary && context && <Chip className="min-w-0 max-w-full" aria-label={`Remove product context: ${context.name}`}
        onClick={() => libraryActive ? setDraft(draft,null) : setRemovedProduct(productKey)}>
        <span className="min-w-0 truncate">{context.name}</span><X className="size-3.5 shrink-0" aria-hidden="true" />
      </Chip>}
    </Composer>}
    {!separateDraft && reportedTarget && !wrongLibraryEdition && libraryDraftAvailable && <LibraryReturn target={reportedTarget}/>}
    {visible && !separateDraft && !staleLibrary && !wrongLibraryEdition && edition && draft.trim() && session.snapshot?.routes &&
      <ThreadRecall key={"recall-"+edition} app={edition} query={draft} product={context?.name} productId={context?.id} productRevision={context?.revision} preview/>}
    {!separateDraft && !reportedTarget && !target && navigate && libraryDraftAvailable && edition!=="substo" &&
      <LibraryPickerLink />}
    {!separateDraft && task && existingNotice(draft, edition, context)}
    {!session.watching && (session.availability === "error" ||
      session.availability === "ready" && (upgrade || !online || task && (!plannerAvailable || directOnly) || !task && !models.length)) &&
      <FormButton size="sm" icon={<RefreshCw aria-hidden="true" />} disabled={!!session.busy}
        onClick={() => void session.refresh()}>Check connection</FormButton>}
    {notices}
    {attention}
    {pendingChats}
    {taskList}
    {visible && navigate && session.snapshot?.routes && <RecentThreads app={app} key={app??"all"}/>}
    {visible && navigate && session.availability === "ready" && session.snapshot?.changes &&
      <LatestRelease key={"release-"+(app ?? "all")} app={app ?? null} summary={session.snapshot.changes}
        read={session.request} open={() => {
          jumpToChanges.current = true;
          navigate("work");
        }} />}
    {navigate && !inbox && !waitingChats.length && !tasks.length && !homeLatest && session.snapshot?.threads.some(t=>!t.settled && (!app||t.app===app)) &&
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
        <span className="text-form-muted">Recent chats</span>
        {session.snapshot.threads.filter(t => !t.settled && (!app || t.app === app)).slice(0, 3).map(t =>
          <button key={t.id} type="button" disabled={!!session.busy}
            className="max-w-56 truncate rounded-full bg-form-soft px-3 py-1.5 text-left hover:underline"
            onClick={() => openSummary(t)}>
            {t.task?.state === "done" && <span className="font-medium">{t.task.label} · </span>}{t.title}
          </button>)}
      </div>}
    {homeLatest && homeThread && <div className="space-y-2 border-t border-form-line pt-4">
      <h3 className="font-semibold">Latest question</h3>
      <div role="log" aria-label="Latest question and reply" className={homeLatest.workflow?.stage === "plan" ? "min-w-0" : "max-h-80 space-y-3 overflow-auto p-0.5"}>
        <Turn turn={homeLatest} conversation={homeThread} outdated={homeOutdated} comparison={!homeOutdated && comparePlan(homeSummary)}
          progress={homeSummary?.task?.label} products={products} refresh={refreshProducts} />
      </div>
      {homeLatest.status==="sending" && homeInquiry &&
        <OwnerInquiry key={homeInquiry.ref} inquiry={homeInquiry} draft={inquiryDraft(homeThread,homeLatest.id,homeInquiry)}
          disabled={staleDetail || !!session.busy} submit={answers=>void session.answer(homeThread,homeLatest.id,homeInquiry.ref,answers)} />}
      {!homeOutdated && suggestedProduct(homeSummary, homeLatest)}
      {homeOutdated ? changedProduct : planFromAnswer(homeSummary, homeLatest)}
      {homeOutdated && reviewUpdatedProduct(homeSummary,replacement)}
      <PauseTask key={"pause-" + homeLatest.id} turn={homeLatest} disabled={staleDetail || !!session.busy} pause={action => void session.pause(homeThread, homeLatest.id, action)} />
      {settlementControl(homeThread,homeLatest)}
      {taskAction(homeSummary ?? session.threads[homeThread]?.summary,homeLatest,homeOutdated)}
      {endTaskControl(homeThread,homeLatest,homeOutdated)}
      {!homeOutdated && planRuleEditor(homeSummary,homeLatest)}
      {homeLatest.workflow && ((homeLatest.status === "uncertain" && homeLatest.workflow.interrupt!=="stopped") ||
        (homeLatest.workflow.stage === "push" && (homeLatest.workflow.result?.ok || homeLatest.status==="blocked")) ||
        (homeLatest.workflow.stage === "ship" && (homeLatest.workflow.result || homeLatest.status === "blocked"))) &&
        <FormButton size="sm" disabled={!!session.busy} onClick={() => void session.read(homeThread)}>Refresh task</FormButton>}
      {shouldCheckAnswer(homeLatest, session.watching === homeThread) && <FormButton size="sm" disabled={!!session.busy}
        onClick={() => void session.read(homeThread)}>Check for answer</FormButton>}
      {navigate ? <FormButton size="sm" disabled={!!session.busy} onClick={() => {
        const chat = session.snapshot?.threads.find(t => t.id === homeThread);
        if (chat) { focusDetail.current = true; setSelection(chat); void session.read(chat.id); }
        navigate("chats");
      }}>Continue in Chats</FormButton> : <p className="text-sm text-form-muted">Open Chats to continue this conversation.</p>}
    </div>}
  </section>;

  if (view === "settings") return <section aria-label="Ask AI settings" className={`${panel} space-y-4`}>
    <h2 className={heading}>Ask AI settings</h2>
    <div className="grid gap-3 md:grid-cols-2">
      <div className="fm-panel content-start">
        <h3 className="flex items-center gap-2 font-semibold"><Radio className="size-4 shrink-0" aria-hidden="true" /> T3 Code connection</h3>
        <p className="text-sm text-form-muted">Ask AI uses its own Mac relay. Studio Companion handles Studio work. The project reader supplies context to T3.</p>
        <p role="status" className="flex items-center gap-2 text-sm text-form-body">
          <span className={`size-2 shrink-0 rounded-full ${online ? "bg-form-added" : "bg-form-muted"}`} aria-hidden="true" />{status}
        </p>
        {online && choices.length > 0 && !upgrade && <p className="text-sm font-medium">
          New tasks · {newTaskAccess ? accessLabel[newTaskAccess] : "Access unreported"}
        </p>}
        <p className="text-sm text-form-muted">{session.availability === "disabled"
          ? "To launch Ask AI, enable pilot owner chat, set the allowed models, and start the chat relay on the pilot Mac. Then check the connection."
          : upgrade ? upgrade : staleRelay ? "Select Check connection to refresh access. Saved work remains available." : !online ? "Wake the Mac and open T3 Code. Select Check connection to refresh access. Saved work remains available."
          : !choices.length ? "Ask AI uses the Mac for read-only planning."
          : newTaskAccess === "full-access" ? "The Mac allows commands outside the checkout, even during planning. Your plan and release choices still apply."
          : newTaskAccess === "approval-required" ? "T3 can ask you to approve commands on the Mac."
          : "This relay did not report command access. Check the Mac before starting a task."}</p>
        {newTaskAccess && <p className="text-sm text-form-muted">Existing tasks keep their original access. Ask only stays Supervised.</p>}
        <FormButton size="sm" className="justify-self-start" icon={<RefreshCw aria-hidden="true" />}
          disabled={!!session.busy} onClick={() => void session.refresh()}>Check connection</FormButton>
      </div>
      <div className="fm-panel content-start">
        <h3 className="flex items-center gap-2 font-semibold"><Cpu className="size-4 shrink-0" aria-hidden="true" /> Model</h3>
        <label className="fm-label">
          <span>Model for new chats</span>
          <select className="fm-field !w-full" value={chatModel} disabled={!models.length}
            onChange={event => chooseModel(event.target.value)}>
            <option value="">{models.length ? "Choose a model" : "No models available"}</option>
            {models.map(model => <option key={model} value={model}>{model}</option>)}
          </select>
        </label>
        <p className="text-sm text-form-muted">{profile ? "Save this choice with your task defaults." : "This browser remembers your choice."} Ask only conversations keep their original model.</p>
      </div>
    </div>
    {session.snapshot?.routes && <section className="fm-panel">
      <h3 className="font-semibold">Task preferences</h3>
      <label className="fm-label"><span>Default task mode</span>
        <select className="fm-field" value={defaultMode} onChange={event => {
          const value = event.target.value as Mode;
          setDefaultMode(value);
          setMode(value);
          setPush(false);
        }}><ModeOptions /></select>
      </label>
      {defaultMode === "auto" && <p>Starting an autonomous task authorizes edits, local commits and verification. Push stays off unless selected for that task.</p>}
      <h3 className="font-semibold">Model usage</h3>
      <p className="text-sm text-form-muted">The planner chooses steps and models by difficulty. T3 can delegate work when available. Model calls use your subscription allowance.</p>
      {maxSteps < 6 && <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Your saved planning limit still applies.</span>
        <FormButton type="button" size="sm" onClick={()=>setMaxSteps(6)}>Use automatic planning limit</FormButton>
      </div>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1"
        checked={independent} onChange={event => {
          setIndependent(event.target.checked);
        }} />Request a fresh review agent for verification. This uses an extra model call.</label>
      {directOnly && <p role="status" className="text-sm text-form-muted">{reviewerIssue ?? "T3 can work directly. Subagents and fresh reviewers are unavailable."}</p>}
      <p className="text-sm text-form-muted">The planning model reads your request first. It assigns a model to each step by difficulty.</p>
      <ModelGrid choices={choices} models={savedModels} set={saveModels} />
      {Object.keys(defaults).some(key=>savedModels[key as keyof Preferences]!==defaults[key as keyof Preferences]) &&
        <FormButton type="button" size="sm" onClick={()=>saveModels(defaults)}>Use recommended task models</FormButton>}
      {profile && <div className="space-y-2 border-t border-form-line pt-3">
        <p className="text-sm text-form-muted" role="status">{stale ?
          "Another device changed your defaults. Load those settings before saving again." : matches ?
          "Saved for new sessions on your devices." :
          "Save these defaults for your account. Push and deployment permissions are never saved."}</p>
        {!supported && <p className="text-sm">Select available models before saving.</p>}
        <div className="flex flex-wrap gap-2">
          <FormButton size="sm" disabled={!!matches || stale || !supported || !!session.busy}
            onClick={()=>void session.saveDefaults({action:"save-preferences",version:profile.version,settings})}>
            Save defaults for all devices
          </FormButton>
          {profile.settings && !matches && <FormButton size="sm" disabled={!!session.busy}
            onClick={()=>loadDefaults(profile)}>Load saved defaults</FormButton>}
        </div>
      </div>}
    </section>}
    {notices}
  </section>;

  const linkedChanges = browsingChanges && changes;
  let conversation: ReactNode;
  if (selection && summary && session.availability !== "disabled") {
    const originalRevision = summary.productRevision ?? selection.productRevision;
    const record = products?.find(item => item.id === summary.productId && isInEdition(item, summary.app));
    const earlier = !!originalRevision && record && originalRevision < record.revision;
    const outdated = !!earlier || thread?.productOutdated;
    const currentRecord = record && originalRevision && (earlier || !outdated && originalRevision === record.revision) ? record : undefined;
    const originalTarget = summary.app==="estio" && thread?.turns[0] && libraryQuestionTarget(thread.turns[0].question);
    const replyDraft = replies[summary.id] ?? "";
    const replyTarget=libraryQuestionTarget(replyDraft);
    const targetHint=libraryReplyHint(replyDraft,summary.app);
    const canAttach=target && libraryDraftAvailable && !separateDraft && !linked && !outdated && !readingSelection &&
      refreshingProduct!=="loading" && refreshingProduct!=="failed" &&
      !staleDetail && canReply && currentRecord && libraryDraftProducts([currentRecord]).length>0 &&
      librarySelection===currentRecord.id+":"+currentRecord.revision && matchesLibraryChat(summary,currentRecord);
    const replyHint = targetHint || (isOngoing(latest) ? "Wait for the current answer before replying."
      : !online ? "Check the Mac connection in Settings."
      : !replyModelAvailable ? "This conversation’s model is unavailable."
      : !canReply ? "Start a new chat on Home to continue planning."
      : undefined);
    conversation = <section aria-label="Conversation" className={`${panel} space-y-4`}>
      <FormButton variant="ghost" size="sm" icon={<ArrowLeft aria-hidden="true" />} onClick={() => {
        returnRow.current = selection.id;
        setSelection(undefined);
        if(targetChat) location.hash="#!chats";
      }}>{linked && showChanges === linked ? "Back to changes" : "Back to chats"}</FormButton>
      {navigate && <ConversationLinks key={summary.id} source="chat" view="chats" id={summary.id}/>}
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={`${heading} [overflow-wrap:anywhere]`}>{summary.title}</h2>
        <p className="mt-1 text-sm text-form-muted [overflow-wrap:anywhere]">
          {editionName[summary.app]} · {latest?.workflow ? routeLabel(latest.workflow.route) : summary.model}
          {summary.productId && ` · ${currentRecord ? "Product revision " + originalRevision : "Product context"}`}
          {latest?.workflow && thread?.taskAccess && !staleDetail && !readingSelection &&
            <span className="block">This task · {accessLabel[thread.taskAccess]}</span>}
        </p>
      </div>
      {notices}
      {earlier &&
        <p className="text-sm text-form-muted">This conversation used Product revision {originalRevision}. The current revision is {record.revision}.</p>}
      {originalTarget && libraryDraftAvailable && !readingSelection && !staleDetail && <LibraryReturn target={originalTarget}/>}
      {latest && !readingSelection && settlementControl(summary.id,latest)}
      {outdated && changedProduct}
      {thread && !readingSelection && !staleDetail && currentRecord && openProduct && <div className="flex flex-wrap items-center gap-2">
        <FormButton size="sm" disabled={!!session.busy} onClick={() => openProduct(currentRecord, summary.app)}>
          <span className="min-w-0 truncate">Open in Product · {currentRecord.name}</span>
        </FormButton>
        {ruleRecorded && !outdated && latest?.status === "answered" && !latest.workflow &&
          <ProductRuleEditor key={JSON.stringify([summary.id,currentRecord.id,currentRecord.revision,summary.app])}
            product={currentRecord} app={summary.app} onRecorded={ruleRecorded} />}
        {draft.trim() && (context?.id !== currentRecord.id || edition !== summary.app) &&
          <span className="text-xs text-form-muted">This selects the product and edition for your unsent question.</span>}
      </div>}
      {readingSelection && !thread && <p role="status" className="text-sm text-form-muted">Loading conversation…</p>}
      {!thread && !readingSelection && <FormButton size="sm" disabled={!!session.busy}
        onClick={() => void session.read(selection.id)}>Check conversation</FormButton>}
      {thread && <>
        {latest?.workflow && thread.turns.length > 1 && <FormButton size="sm"
          onClick={() => {
            latestStep.current?.focus({preventScroll:true});
            latestStep.current?.scrollIntoView({block:"start"});
          }}>Jump to latest step</FormButton>}
        <div role="log" aria-label="Questions and answers" className="space-y-5">
          {thread.turns.map((turn,index) => <Turn key={turn.id}
            libraryTarget={index>0 && summary.app==="estio" && libraryDraftAvailable && !readingSelection &&
              !staleDetail && !turn.workflow ? libraryQuestionTarget(turn.question) : undefined} turn={turn} conversation={thread.id} outdated={outdated || turn !== latest}
            comparison={turn === latest && !outdated && comparePlan(summary)}
            stepRef={turn === latest && latest.workflow ? latestStep : undefined}
            progress={turn === latest ? summary.task?.label : undefined} products={products} refresh={refreshProducts} />)}
        </div>
        {shouldCheckAnswer(latest, session.watching === selection.id) && <FormButton size="sm" disabled={!!session.busy}
          onClick={() => void session.read(selection.id)}>Check for answer</FormButton>}
        {latest?.status==="sending" && latestInquiry &&
          <OwnerInquiry key={latestInquiry.ref} inquiry={latestInquiry} draft={inquiryDraft(selection.id,latest.id,latestInquiry)}
            disabled={staleDetail || !!session.busy} submit={answers=>void session.answer(selection.id,latest.id,latestInquiry.ref,answers)} />}
        {!outdated && suggestedProduct(summary, latest)}
        {!outdated && planFromAnswer(summary, latest)}
        {latest?.workflow ? <>
          <PauseTask key={"pause-" + latest.id} turn={latest} disabled={staleDetail || !!session.busy} pause={action => void session.pause(selection.id, latest.id, action)} />
          {taskAction(summary,latest,!!outdated)}
          {earlier && reviewUpdatedProduct(summary,record)}
          {endTaskControl(selection.id,latest,outdated)}
          {!outdated && planRuleEditor(summary,latest)}
          {navigate && session.snapshot?.routes && latest.status==="uncertain" && latest.workflow.stage==="plan" &&
            !latest.workflow.declined && latest.workflow.interrupt!=="stopped" && (!app || app===summary.app) &&
            <FormButton size="sm" disabled={staleDetail || !!session.busy}
              onClick={()=>{setDeliveryReview(summary.id);navigate("work");}}>Review delivery in Work</FormButton>}
          {latest.workflow.interrupt!=="stopped" && <FormButton size="sm" disabled={!!session.busy} onClick={() => void session.read(selection.id)}>Refresh task</FormButton>}
        </> : !outdated && !latest?.askInput && <>
          {canAttach && <div className="space-y-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
            <p>Reviewer-reported · {target}</p>
            <FormButton type="button" size="sm" disabled={!!replyDraft || !!session.busy} onClick={()=>{
              // Opening a related chat replaces the Library hash. Only the
              // selected chat may receive the target retained in this tab.
              if (!target || replyDraft || location.hash!==conversationLink({source:"chat",id:summary.id},"chats")) return;
              setReplies(current=>current[summary.id] ? current : {...current,[summary.id]:libraryHeading(target)+"\n\n"});
              dismissTarget();
              replyField.current?.focus();
            }}>Add target to reply</FormButton>
            {replyDraft && <p>Finish your existing reply first.</p>}
          </div>}
          {replyTarget && summary.app==="estio" && libraryDraftAvailable && <LibraryReturn target={replyTarget}/>}
          <Composer fieldRef={replyField} label="Reply" placeholder="Continue this conversation" value={replyDraft}
          setValue={value => setReplies(current => ({ ...current, [summary.id]: value }))}
          ready={!targetHint && !staleDetail && canSend && canReply && replyModelAvailable}
          busy={session.busy?.action === "send" && session.busy.threadId === selection.id} submit={reply} hint={replyHint} /></>}
      </>}
    </section>;
    if (!linkedChanges) return conversation;
  }

  const conversations = pages.rows.filter(t=>includeSettled || !t.settled)
    .sort((a,b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
  // Keep the selected changes page and expanded row mounted during a detail read.
  return <>{conversation}<section hidden={!!conversation} aria-label="Chats" className={`${panel} space-y-3`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 ref={conversation ? undefined : headingRef} tabIndex={-1} className={heading}>{linked ? linked.product.name + " · " + editionName[linked.app] : "Chats"}</h2>
      {!settlement && (includeSettled || pages.rows.some(t=>t.settled)) && <label className="flex items-center gap-2 py-2 text-sm">
        <input type="checkbox" checked={includeSettled} onChange={e=>showSettled(e.target.checked)}/>Show settled</label>}
      {canFollowUp && navigate && <a className="py-2 text-sm text-form-accent underline" href="#!chats/t3">T3 threads</a>}
      {canFollowUp && <FormButton size="sm" onClick={()=>setFollowUp(!settlement)}>
        {settlement ? "All chats" : "T3 follow-up"}
      </FormButton>}
    </div>
    {settlement && <p className="text-sm text-form-muted">
      Closed tasks without confirmed T3 settlement. Open a task to check its last result. Browsing leaves threads unchanged.
    </p>}
    {linked && <div className="space-y-2">
      <p className="text-sm text-form-muted">Only chats and tasks explicitly linked to this product. Earlier revisions are included.</p>
      <div className="flex flex-wrap gap-2">
        <FormButton size="sm" icon={<ArrowLeft aria-hidden="true" />} onClick={returnProduct}>Back to Product</FormButton>
        <FormButton size="sm" onClick={allChats}>All chats</FormButton>
        {changes && <FormButton size="sm" onClick={() => setShowChanges(showChanges === linked ? undefined : linked)}>
          {showChanges === linked ? "View linked chats" : "View linked changes"}
        </FormButton>}
      </div>
    </div>}
    {notices}
    {linkedChanges || <>
    {conversations.length > 0 ? <ul ref={chatList} role="list" className="divide-y divide-form-line">
      {conversations.map(chat => <li key={chat.id}>
        <ListRowButton className="w-full text-left" symbol={<MessageSquare aria-hidden="true" />} title={chat.title}
          sub={`${editionName[chat.app]} · ${chatStatus(chat)}${linked && chat.productRevision ? " · Product revision " + chat.productRevision : ""}`}
          time={<time dateTime={chat.updated} className="hidden sm:inline">{dateFormat.format(new Date(chat.updated))}</time>}
          disabled={!!session.busy}
          onClick={() => {
            focusDetail.current = true;
            if(direct==="chats") {location.hash=conversationLink({source:"chat",id:chat.id},"chats");return;}
            setSelection(chat);
            void session.read(chat.id);
          }} data-chat-id={chat.id} />
      </li>)}
    </ul> : pages.error || pages.checking ? null : !includeSettled && pages.rows.some(t=>t.settled) ?
      <p>Only settled chats on this page.</p> : settlement ?
      <p role="status">{pages.older ? "No older closed tasks need T3 follow-up." : "No closed tasks need T3 follow-up."}</p> :
      pages.older ? <p>No older chats.</p>
      : session.availability === "ready" && linked ? <p role="status">No chats or tasks linked to this product in this edition.</p>
      : session.availability === "ready" ? <EmptyState title="No conversations yet">Ask a question on Home to start a conversation.</EmptyState>
      : <p role="status" className="text-sm text-form-muted">{status} {session.availability !== "checking" && "See Settings for connection details."}</p>}
    {pages.controls}
    {pages.error && refreshLink && <FormButton size="sm" onClick={refreshLink}>Refresh Product</FormButton>}
    </>}
  </section></>;
}

function ResearchPlan({ edition, planner, product, turn, excerpt, disabled, unavailable, submit, existing }: {
  edition: string; planner: string; product?: string; turn: ChatTurn; excerpt: string; disabled: boolean;
  unavailable?: string; submit: (goal:string) => void;
  existing: (goal:string) => ReactNode;
}) {
  const request = "Plan a change to address this request.\n\n" + turn.question;
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState(request.length <= questionLimit ? request : turn.question);
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="rounded-xl border border-form-line p-3 text-sm text-form-body">
    <summary className="cursor-pointer font-medium text-form-ink">Plan from this answer</summary>
    {open && <form className="mt-3 space-y-3" onSubmit={event => {
      event.preventDefault();
      if (!disabled && !unavailable && canSubmit(goal)) submit(goal);
    }}>
      <p className="font-medium">{edition}{product && " · " + product} · Review plan</p>
      <p className="fm-meta">Planner · {planner}</p>
      <p>Start a separate task with this research. Review the plan and models here before edits start.</p>
      <div>
        <p className="mb-1 text-form-muted">{excerpt === turn.answer?.trim() ? "Answer to include" : "First 2,400 characters to include"}</p>
        <blockquote tabIndex={0} className="max-h-36 overflow-auto whitespace-pre-wrap rounded-lg bg-form-soft p-2 [overflow-wrap:anywhere]">{excerpt}</blockquote>
      </div>
      <label className="block font-medium">What should change?
        <textarea className="fm-field mt-1 !min-h-24 !text-base" rows={3} maxLength={questionLimit}
          value={goal} onChange={event => setGoal(event.target.value)} />
      </label>
      {unavailable && <p role="status">{unavailable}</p>}
      {existing(goal)}
      <FormButton type="submit" variant="primary" size="sm"
        disabled={disabled || !!unavailable || !canSubmit(goal)}>Create review plan</FormButton>
    </form>}
  </details>;
}

function TaskProductChooser({ products, disabled, choose }: {
  products: LookupProduct[]; disabled: boolean; choose: (item: LookupProduct) => void;
}) {
  const [filter, setFilter] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const query = filter.trim().toLowerCase();
  const matches = products.filter(item =>
    item.name.toLowerCase().includes(query) || item.primaryArea.toLowerCase().includes(query));
  return <div className="space-y-2">
    <label htmlFor={id} className="fm-label">Search by product name or area</label>
    <div className="flex items-center gap-2">
      <input id={id} ref={searchRef} type="search" className="fm-field min-w-0 flex-1"
        value={filter} disabled={disabled} onChange={event => setFilter(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      <FormButton type="button" size="sm" disabled={disabled || !filter} onClick={() => {
        setFilter("");
        searchRef.current?.focus();
      }}>Clear filter</FormButton>
    </div>
    <label className="fm-label block">Product for this task
      <select aria-label="Product for this task" className="fm-field mt-1 w-full min-w-0 max-w-full"
        value="" disabled={disabled || matches.length === 0} onChange={event => {
          const item = matches.find(product => product.id === event.target.value);
          if (item) choose(item);
        }}>
        <option value="">Choose product</option>
        {matches.map(item => <option key={item.id} value={item.id}>{item.primaryArea} · {item.name}</option>)}
      </select>
    </label>
    <p role="status">{matches.length === 0 && (query
      ? "No matching products. Clear the filter to see all products for this edition."
      : "No products are available for this edition.")}</p>
  </div>;
}

// A late history read cannot send a different draft, or send after the
// owner leaves this composer. Keep denials on the shared access boundary.
function CommentComposer({ request, update, ready, busy, hint, model, send }: {
  request: SavedCommentDraft; update?: (draft?: SavedCommentDraft) => void;
  ready: boolean; busy: boolean; hint?: string; model: string; send: () => void;
}) {
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  useLayoutEffect(() => () => { pending.current = false; }, []);
  const review = request.mode === "review";
  const empty = request.text.trim() === request.heading;
  const finish = useCommittedCallback((original: SavedCommentDraft, selected: string, ok: boolean) => {
    if (!pending.current) return;
    pending.current = false;
    setChecking(false);
    if (!ok || original !== request || selected !== model || !ready) return setFailed(true);
    send();
  });
  async function submit() {
    if (pending.current || !ready || empty || !canSubmit(request.text)) return;
    pending.current = true;
    setChecking(true);
    setFailed(false);
    const ok = await request.recheck().catch(() => false);
    finish(request, model, ok);
  }
  return <Composer label={review ? "Planning request" : "Question"} actionName={review ? "Create plan" : "Send question"}
    placeholder={review ? "Describe the change to plan" : "Ask a question"}
    value={request.text} setValue={text => update?.({ ...request, text })}
    ready={ready && !checking && !empty} busy={checking} privateDraft readOnly={busy || checking} submit={submit}
    hint={hint ?? (checking ? "Checking the saved comment…" : failed ? "Couldn’t verify this draft. Nothing was sent. Check the comment and try again."
      : empty ? "Add your own wording below the target." : undefined)}>
    <FormButton type="button" size="sm" disabled={busy} onClick={() => update?.()}>Discard draft</FormButton>
  </Composer>;
}

function Composer({ fieldRef, privateDraft, readOnly, actionName, label, placeholder, value, setValue, ready, busy, submit, hint, children }: {
  fieldRef?: React.Ref<HTMLTextAreaElement>; privateDraft?: boolean; readOnly?: boolean; actionName?: string; label: string; placeholder: string; value: string; setValue: (value: string) => void; ready: boolean;
  busy: boolean; submit: () => void; hint?: string; children?: ReactNode;
}) {
  const id = useId();
  const invalid = !canSubmit(value) && !!value.trim();
  const isQuestion = label === "Question";
  return <form className={isQuestion ? "fm-panel !gap-2 !p-2.5 sm:!gap-3 sm:!p-4" : "fm-panel !gap-3"}
    onSubmit={event => { event.preventDefault(); submit(); }}>
    <label htmlFor={id} className="sr-only">{label}</label>
    <textarea ref={fieldRef} readOnly={readOnly} autoComplete={privateDraft ? "off" : undefined} id={id} aria-describedby={`${id}-hint ${id}-length`} aria-invalid={invalid || undefined} rows={privateDraft ? 7 : isQuestion ? 2 : 3}
      className={`fm-field !text-base ${isQuestion ? "!min-h-20 sm:!min-h-24" : "!min-h-24"}`} placeholder={placeholder} value={value}
      maxLength={questionLimit} onChange={event => setValue(event.target.value)} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
      <div className="ml-auto flex items-center gap-2">
        <span id={`${id}-length`} className={`text-xs tabular-nums text-form-muted ${isQuestion && value.length < 7200 ? "sr-only sm:not-sr-only" : ""}`}>
          {value.length} / {questionLimit}
        </span>
        <FormButton type="submit" variant="primary" icon={<ArrowUp aria-hidden="true" />}
          disabled={!ready || !canSubmit(value)} loading={busy}>{actionName ?? (label === "Reply" ? "Send reply" : "Send question")}</FormButton>
      </div>
    </div>
    <p id={`${id}-hint`} className="text-sm text-form-muted" hidden={!hint && !invalid}>
      {invalid ? "Use up to 8000 characters of valid text." : hint}
    </p>
  </form>;
}

function showTaskAction(turn: ChatTurn, outdated: boolean, published: boolean) {
  const stage = turn.workflow?.stage;
  if (published || (turn.status === "uncertain" && (stage === "ship" || stage === "push"))) return true;
  if (turn.canReapprove) return !outdated;
  return (!outdated || stage === "ship") && (turn.canReplan || turn.status === "answered");
}

function shouldCheckAnswer(turn: ChatTurn | undefined, watching: boolean) {
  return !watching && (isOngoing(turn) || (turn?.status === "uncertain" && !turn.workflow));
}

const turnStatus: Record<ChatTurn["status"], string> = {
  queued: "Waiting for the Mac…",
  sending: "Waiting for an answer…",
  answered: "Answered",
  uncertain: "The Mac could not confirm delivery.",
  blocked: "This request stopped before delivery to T3.",
};

function FinishTask({head,disabled,finish,failed=false,branch}:{head:string; disabled:boolean; finish:()=>void; failed?:boolean; branch?:string}) {
  const [confirm,setConfirm]=useState(false);
  const open=useRef<HTMLButtonElement>(null);
  const cancel=useRef<HTMLButtonElement>(null);
  useEffect(()=>{ if(confirm) cancel.current?.focus(); },[confirm]);
  const leave=()=>{setConfirm(false);open.current?.focus();};
  return <div className="space-y-2" onKeyDown={event=>{
    if(confirm && event.key==="Escape"){event.preventDefault();leave();}
  }}>
    <FormButton ref={open} size="sm" disabled={disabled} aria-expanded={confirm}
      onClick={()=>setConfirm(!confirm)}>{branch ? "Finish after push" : failed ? "Close failed task" : "Finish locally"}</FormButton>
    {confirm && <div role="group" aria-label={branch ? "Finish without requesting deployment" : failed ? "Close without continuing" : "Finish without pushing"} className="space-y-2 rounded-lg bg-form-soft p-3 text-sm">
      <p>{branch ? <>Close this task at <code>{head.slice(0,12)}</code> without requesting deployment? The pushed branch <code className="[overflow-wrap:anywhere]">{branch}</code> stays on GitHub.</> :
        failed ? <>Close this task after the failure at <code>{head.slice(0,12)}</code>? Any local work stays on the Mac.</> :
        <>Keep commit <code>{head.slice(0,12)}</code> on the Mac and close this task without pushing?</>}
        {" "}The conversation stays in Chats. You cannot resume this task.</p>
      <div className="flex flex-wrap gap-2">
        <FormButton ref={cancel} size="sm" disabled={disabled} onClick={leave}>Keep open</FormButton>
        <FormButton size="sm" disabled={disabled} onClick={()=>{leave();finish();}}>{failed || branch ? "Confirm closure" : "Confirm finish"}</FormButton>
      </div>
    </div>}
  </div>;
}

function PauseTask({ turn, disabled, pause }: { turn: ChatTurn; disabled: boolean; pause: (action:"pause" | "cancel" | "interrupt") => void }) {
  const [confirm,setConfirm]=useState(false);
  const stop=useRef<HTMLButtonElement>(null);
  const keep=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if (turn.workflow?.interrupt!=="available") setConfirm(false);
    else if (confirm) keep.current?.focus();
  },[confirm,turn.workflow?.interrupt]);
  if (turn.status === "queued" && turn.workflow)
    return <FormButton size="sm" disabled={disabled} onClick={() => pause("cancel")}>Cancel queued step</FormButton>;
  if (turn.status !== "sending" || !turn.workflow ||
      !["plan","implement","verify"].includes(turn.workflow.stage)) return null;
  const leave=()=>{setConfirm(false);stop.current?.focus();};
  return <div className="flex flex-wrap items-center gap-2">
    {!turn.workflow.paused && <FormButton size="sm" disabled={disabled} onClick={() => pause("pause")}>Pause after this step</FormButton>}
    {turn.workflow.interrupt==="available" && <>
      <FormButton ref={stop} size="sm" disabled={disabled} aria-expanded={confirm}
        onClick={()=>setConfirm(!confirm)}>Stop current run</FormButton>
      {confirm && <div role="group" aria-label="Confirm stop" className="w-full space-y-2 rounded-lg bg-form-soft p-3 text-sm"
        onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();leave();}}}>
        <p>Stop this T3 run and pause later steps? Changes already made will stay in the task checkout.</p>
        <div className="flex flex-wrap gap-2">
          <FormButton size="sm" ref={keep} disabled={disabled} onClick={leave}>Keep running</FormButton>
          <FormButton size="sm" disabled={disabled} onClick={()=>{leave();pause("interrupt");}}>Confirm stop</FormButton>
        </div>
      </div>}
    </>}
  </div>;
}

type SourceProps = {products?: LookupProduct[]; refresh?: () => void};
function GuidanceSources({source,products,refresh}:SourceProps & {source:NonNullable<ChatTurn["guidance"]>}) {
  const work = source.related;
  const [selected,select] = useState<{visit:HistoryVisit; opener: HTMLButtonElement}>();
  const product = products?.find(p => p.id === source.id && p.revision === source.revision &&
    p.name === source.name && isInEdition(p,source.app));
  return <details className="mt-2 text-sm" onToggle={event => { if (!event.currentTarget.open) select(undefined); }}>
    <summary className="cursor-pointer font-medium">Guidance used · {source.name}</summary>
    <p className="text-form-muted">{source.match === "advisory" ? "Suggested match" : "Selected product"} · At the time of this request</p>
    {work && <div className="my-2 space-y-1 rounded-lg bg-form-soft p-3">
      <p className="font-medium">Other Ask AI tasks · {editionName[source.app]}</p>
      <p>{Object.entries({
        Planning: work.plan, Implementation: work.implement, Verification: work.verify,
        "Branch push": work.push, "Release request": work.ship, "Needs review": work.review,
      }).filter(([,n]) => n).map(([label,n]) => label + " " + n).join(" · ")}</p>
      {work.earlierRevision > 0 && <p>From earlier revisions · {work.earlierRevision}</p>}
      <p className="text-form-muted">AI received counts by stage. Open Product to check current work.</p>
    </div>}
    {source.commits && <div className="my-2 space-y-1 rounded-lg bg-form-soft p-3">
      <p className="font-medium">Earlier commits · {editionName[source.app]}</p>
      <p>In release {source.commits.included} · Previously published and now outside {source.commits.excluded} · Unknown {source.commits.unknown}</p>
      <p className="text-form-muted">These counts cover other linked tasks. A release can include a commit even if the feature changed later.</p>
    </div>}
    {source.rules.map((rule,i) => <div key={i} className="my-2 rounded-lg bg-form-soft p-3">
      <p>{rule.text}</p>
      {source.check && matchesLibraryRule(source.check,rule) && <LibrarySample check={source.check} />}
      <div className="flex flex-wrap items-center gap-2">
        <span>{rule.app === "both" ? "Shared" : editionName[rule.app]}</span>
        {(["decision","feedback"] as const).map(key => {
          const label = key === "feedback" ? "Feedback" : rule.kind === "goal" ? "Goal" : "Decision";
          const citation = {...rule[key],subjectId:source.id,app:rule.app};
          return <FormButton key={key} size="sm" disabled={!product || !refresh}
            onClick={event => select({visit:{scope:rule.app,citation},opener:event.currentTarget})}>
            {label} · revision {citation.revision}
          </FormButton>;
        })}
      </div>
    </div>)}
    {!product && <p>Product details changed. Open Product for current guidance.</p>}
    {product && refresh && selected && <LookupHistory key={JSON.stringify(selected.visit)} product={product}
      visit={selected.visit} refresh={refresh} close={() => { selected.opener.focus(); select(undefined); }} />}
  </details>;
}

function NativeRequest({title}:{title:string}) {
  const [copied,setCopied]=useState<"ready"|"done"|"manual">("ready");
  return <span className="block space-y-2 rounded-xl bg-form-soft p-3 text-form-ink">
    <span className="block font-medium">T3 is waiting for input</span>
    <span className="block">DearBuild can’t answer this request. Open this conversation in T3 Code to check it.</span>
    <strong className="block select-text">{title}</strong>
    <button type="button" className="min-h-10 rounded-lg border px-3 font-medium focus-visible:outline-2"
      onClick={async()=>{
        try { await navigator.clipboard.writeText(title); setCopied("done"); }
        catch { setCopied("manual"); }
      }}>Copy thread title</button>
    <span className="block" role="status">{copied==="done"?"Thread title copied.":copied==="manual"?
      "Select the title above to copy it.":null}</span>
    <span className="block text-form-muted">Only T3 Code can accept command permissions. This chat updates when work resumes.</span>
  </span>;
}

// Model text cannot create navigation, load resources or authorize actions.
// Only the separate product and guidance controls link to trusted records.
function AnswerText({ answer }: { answer: string }) {
  return <div className="space-y-2 whitespace-pre-wrap text-sm leading-relaxed text-form-body [&_code]:text-[0.93em] [&_pre]:whitespace-pre-wrap [&_ol]:list-decimal [&_ul]:list-disc [&_ol]:pl-5 [&_ul]:pl-5">
    <Markdown allowedElements={["p","br","strong","em","code","pre","ul","ol","li","blockquote","a","img"]} unwrapDisallowed
      components={{
        a({ href, children }) {
          if (href?.startsWith("/Users/")) {
            const file = href.split("/").pop();
            if (file) {
              const same = typeof children === "string" &&
                (children === file || file.startsWith(children + ":") || file.startsWith(children + "#"));
              return <>{!same && <>{children} · </>}<code>{file}</code></>;
            }
          }
          return <>{children}{href && href !== children ? " (" + href + ")" : ""}</>;
        },
        img({ alt }) { return <>{alt}</>; },
      }}>{answer}</Markdown>
  </div>;
}

function Turn({ turn, conversation, progress, products, refresh, stepRef, outdated, comparison, libraryTarget }: {
  libraryTarget?: LibraryTargetKey;
  comparison?: ReactNode;
  outdated?:boolean;
  turn: ChatTurn; conversation: string; progress?: string; stepRef?: React.RefObject<HTMLElement | null>;
} & SourceProps) {
  const input = turn.workflow ?? turn.askInput;
  const title = turn.workflow ? taskLaunchTitle(conversation) : askLaunchTitle(conversation);
  return <article ref={stepRef} tabIndex={stepRef ? -1 : undefined}
    aria-label={stepRef ? "Latest task step" : undefined} className="scroll-mt-4 space-y-3 [overflow-wrap:anywhere]">
    <div className="ml-auto w-fit max-w-full rounded-2xl bg-form-soft px-3 py-2 sm:max-w-[85%]">
      <p className="text-xs font-medium text-form-muted">{turn.workflow?.automatic ? "Automatic step" : "You"}</p>
      <p className="whitespace-pre-wrap text-sm text-form-ink">{turn.question}</p>
      {libraryTarget && <LibraryReturn target={libraryTarget}/>}
    </div>
    <div className="flex items-start gap-2.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-form-tile-blue text-form-accent">
        <Sparkles className="size-3.5" aria-hidden="true" />
      </span>
      <div className="min-w-0 space-y-1">
        <p className="text-xs font-medium text-form-muted">Ask AI</p>
        {turn.guidance && <GuidanceSources source={turn.guidance} products={products} refresh={refresh} />}
        {turn.answer === null ? <div className="space-y-1 text-sm text-form-muted">
          {turn.workflow && <p className="font-medium">{labels[turn.workflow.stage]} · {routeLabel(turn.workflow.route)}</p>}
          <p>{turn.workflow?.interrupt==="stopped" ? "T3 stopped this run. No further steps will start. Existing changes remain in the task checkout."
            : turn.workflow?.interrupt==="requested" || turn.workflow?.interrupt==="released"
              ? turn.status==="uncertain" ? "Stop unconfirmed. Further steps are paused." : "Stop requested. Waiting for T3 to confirm."
            : turn.workflow?.interrupt==="expired" ? "The stop request expired. This run may continue. Later steps are paused."
            : turn.status==="uncertain" && turn.workflow?.stage==="plan" && turn.workflow.declined ? "Closed after a replacement was published. Original delivery remains unconfirmed."
            : turn.workflow?.cancelled ? "Cancelled before delivery. No further steps will start." : input?.waiting && turn.status === "sending"
            ? input.inquiry ? (input.inquiry.status === "open" ?
                "Waiting for your answer in this conversation." : "Waiting for T3 to continue.") :
              <NativeRequest key={title} title={title}/>
            : turn.status === "sending" && progress ? progress
            : turn.canReapprove ? (turn.workflow?.stage==="push" ? "T3 did not receive the push request." : "T3 did not receive the deployment request.")
            : turn.status==="blocked" && (turn.workflow?.stage==="push" || turn.workflow?.stage==="ship")
              ? "This request stopped before delivery. Check the latest task and release status."
            : turn.canReplan && turn.workflow?.stage==="verify" ? "T3 did not receive the verification request. The recorded edit has no new check result."
            : turn.canReplan ? "T3 did not receive this step. You can request a new plan in this chat."
            : turn.status==="blocked" && !turn.workflow
              ? "T3 did not receive this question. You can ask again from Home." : turnStatus[turn.status]}</p>
          {turn.status === "sending" && progress === delayedTaskLabel && <p role="status">
            The task may still be running. Do not send it again. This chat checks for updates when the Mac reconnects.
          </p>}
          {turn.workflow?.paused && (!turn.workflow.interrupt || turn.workflow.interrupt==="available") && <p role="status">This step can finish. Further steps are paused.</p>}
          {!turn.workflow?.declined && turn.workflow?.interrupt!=="stopped" && turn.workflow?.stage !== "ship" && turn.workflow?.stage !== "push" && turn.status === "uncertain" && <p>
            {turn.workflow?.stage==="plan" ? "Do not resend this plan. Check its status in Work. If another task delivered the change, you can link the published replacement there." :
              <>{turn.workflow ? "Refresh the task" : "Check for an answer"} here first. If the result is still missing,
              check <strong>{title}</strong> in T3 Code before starting more work.</>}
          </p>}
        </div>
          : turn.workflow ? <TaskReport comparison={comparison} w={turn.workflow} change={turn.change} outdated={outdated} retryFullRequest={turn.retryFullRequest} /> : <AnswerText answer={turn.answer} />}
      </div>
    </div>
  </article>;
}
