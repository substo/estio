"use client";
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { activePage } from "@/lib/build/pages";
import type { ProductMap } from "@/lib/build/features";
import { ownerIdentityReceipt, pageFeatureReview, pageFeatureReviewRequest,
  type OwnerIdentityRequest as Command, type PageFeatureReview } from "@/lib/build/product-identity-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import { pageCreationIsCurrent, reviewScope, sameProposal, type PageCreation, type PageGraph } from "./page-feature-review";
import type { ProductNavigation } from "./product-navigation";
import type { Job } from "./progress";
import type { PastTalk, TalkDraft } from "./talk";

type Snapshot = PageGraph & { jobs: Job[]; talks?: PastTalk[] };
export type IdentityRefresh = { current: () => boolean; receive: (snapshot: Snapshot) => void };
type Options = {
  data: Snapshot; map: ProductMap; navigation: ProductNavigation; failed: boolean; talking: boolean;
  refresh: (review: IdentityRefresh) => Promise<WorkspaceNode[] | undefined>;
  currentNode: (id: string) => WorkspaceNode | undefined;
  currentSnapshot: () => PageGraph | null;
  draft: TalkDraft | null;
};
type Attempt = { command: Command; filter?: "estio" | "substo"; outcome: "unknown" | "conflict" | "received" };
type Saved = { nodes: WorkspaceNode[]; id: string; revision: number };

function useSession(options: Options) {
  const { filters, target } = options.navigation;
  const [active, select] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const identityDisabled = useRef(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [message, setMessage] = useState("");
  const attempts = useRef(new Map<string, Attempt>()).current;
  const inFlight = useRef(new Set<string>()).current;
  const [, updatePending] = useState(0);
  useLayoutEffect(() => () => attempts.clear(), [attempts]);
  useLayoutEffect(() => { select(null); setMessage(""); }, [filters, target, options.talking]);
  function disable() {
    identityDisabled.current = true;
    attempts.clear();
    select(null);
    setDisabled(true);
  }
  function leaveEditor(event: { target: EventTarget }) {
    if (active && event.target instanceof Element && !event.target.closest("[data-identity-editor]")) select(null);
  }
  return { ...options, leaveEditor, active, select, saved, setSaved, attempts, inFlight, updatePending, disabled,
    isDisabled: () => identityDisabled.current, disable, message, setMessage };
}

const Session = createContext<ReturnType<typeof useSession> | null>(null);

export function IdentityProvider({ children, ...options }: Options & { children: ReactNode }) {
  const session = useSession(options);
  return <Session.Provider value={session}>{children}</Session.Provider>;
}

export function useIdentity() {
  const session = useContext(Session);
  if (!session) throw new Error("Missing Product identity session");
  return session;
}

const nextRevision = (command: Command) => command.action === "create-feature-from-page" ? 1 : command.revision + 1;

// A receipt is not a substitute for the authorized map. In particular a refreshed
// name alone cannot establish the ID, revision or directed page association.
function matchesReceipt({ nodes, edges }: Snapshot, command: Command) {
  const records = nodes.filter(n => n.id === command.id);
  if (records.length !== 1 || records[0].revision !== nextRevision(command)) return false;
  const spec = records[0].spec;
  const kind = command.action === "assign-process" || command.action === "edit-process" ? "process" : "feature";
  if (spec.kind !== kind || spec.primaryArea !== command.primaryArea || spec.name !== command.name ||
      spec.app !== command.app || ("purpose" in command && spec.purpose !== command.purpose)) return false;
  return command.action !== "create-feature-from-page" ||
    (nodes.some(n => n.id === command.pageId && n.revision === command.pageRevision && activePage(n)) &&
      edges.some(e => e.kind === "contains" && e.fromId === command.pageId && e.toId === command.id &&
        (!command.distinctPurpose || e.id === "contains-" + command.id)));
}

export function useIdentitySubmission(node?: WorkspaceNode) {
  const session = useIdentity();
  const { productIdentity, isDenied } = useBuildRequests();
  // A new revision needs its own review. A page assignment, however, must
  // keep its UUID even when the page moves on and recovery requires help.
  const key = !node ? "new process" : node.spec.kind === "page" ? node.id : JSON.stringify([node.id, node.revision]);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  const attempt = session.attempts.get(key);
  const live = useRef(false);
  const [hash] = useState(() => location.hash);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const current = () => live.current && !isDenied() && !session.isDisabled() && location.hash === hash &&
    (!node || session.currentNode(node.id)?.revision === node.revision);

  async function check(intent: Attempt) {
    await session.refresh({ current, receive(snapshot) {
      if (intent.outcome === "unknown") {
        setChecked(true);
        return;
      }
      const { command } = intent;
      if (intent.outcome === "received" && !matchesReceipt(snapshot, command)) {
        setError("The saved revision does not match the current map. Check the record before continuing.");
        return;
      }
      session.attempts.delete(key);
      session.select(null);
      if (intent.outcome === "conflict") {
        session.setMessage("Product changed or a name or link conflicts. Review the refreshed records before trying again.");
      } else {
        session.setSaved({ nodes: snapshot.nodes, id: command.id, revision: nextRevision(command) });
      }
    } });
  }

  const sameFilter = !attempt || attempt.filter === session.navigation.filters.app;
  const original = attempt?.command;
  const reviewedPage = original?.action === "create-feature-from-page" ? original : undefined;
  const changedPage = reviewedPage && node?.revision !== reviewedPage.pageRevision;
  const occupied = original && "purpose" in original && session.data.nodes.some(n => n.id === original.id) &&
    !matchesReceipt(session.data, original);
  const changedComparison = reviewedPage && !pageCreationIsCurrent(session.data, reviewedPage);
  const retryBlocked = !sameFilter || changedPage || occupied || changedComparison;

  async function submit(command?: Command) {
    if (session.inFlight.has(key) || !current() || session.disabled || !sameFilter) return;
    if (session.attempts.get(key) !== attempt) return;
    if (command && (session.failed || (attempt && (command !== attempt.command || retryBlocked || !checked || attempt.outcome !== "unknown")))) return;
    if (command?.action === "create-feature-from-page" && !pageCreationIsCurrent(session.currentSnapshot(), command)) return;
    session.inFlight.add(key);
    session.updatePending(n => n + 1);
    setError("");
    setChecked(false);
    try {
      if (!command) {
        if (attempt) await check(attempt);
        return;
      }
      // Retain the immutable intent before sending. Leaving this view can't
      // turn a lost response into a new assignment with another UUID.
      const intent: Attempt = { command, filter: session.navigation.filters.app, outcome: "unknown" };
      session.attempts.set(key, intent);
      try {
        const receipt = ownerIdentityReceipt.safeParse(await productIdentity(command));
        if (!current()) return;
        if (receipt.success && receipt.data.id === command.id && receipt.data.revision === nextRevision(command))
          intent.outcome = "received";
      } catch (e) {
        if (e instanceof BuildRequestError && e.status === 404 && !isDenied()) return session.disable();
        if (!current()) return;
        if (e instanceof BuildRequestError && e.status === 400 && e.message === "Invalid product identity request") {
          session.attempts.delete(key);
          setError(command.action === "create-feature-from-page" && command.distinctPurpose ?
            "Check the proposed details and compare the purposes again." :
            "Check the name, edition and technical details before sending again.");
          return;
        }
        if (e instanceof BuildRequestError && e.status === 409) intent.outcome = "conflict";
      }
      await check(intent);
    } finally {
      session.inFlight.delete(key);
      if (!isDenied()) session.updatePending(n => n + 1);
    }
  }

  const hold = !sameFilter ? "Return to the original app filter to retry." :
    retryBlocked ? "The page or assignment changed. Reconcile this request before continuing." : "";
  return { attempt, checked, error, clearError: () => setError(""), busy: session.inFlight.has(key), submit, hold, sameFilter };
}

type Comparison = { command: PageCreation; scope: string } & (
  | { kind: "loading" | "refreshing" | "unavailable" | "invalid" | "stale" | "changed" }
  | { kind: "ready"; review: PageFeatureReview; confirmed: boolean }
);

export function usePageFeatureComparison() {
  const session = useIdentity();
  const { productIdentity, isDenied } = useBuildRequests();
  const [comparison, setComparison] = useState<Comparison>();
  const pending = useRef<symbol | undefined>(undefined);
  const live = useRef(false);
  const [hash] = useState(() => location.hash);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const current = (command: PageCreation, token: symbol) => {
    const page = session.currentNode(command.pageId);
    return pending.current === token && live.current && !isDenied() && !session.isDisabled() && location.hash === hash &&
      page?.revision === command.pageRevision && activePage(page);
  };
  const scopeOf = (graph: PageGraph, command: PageCreation) => JSON.stringify(reviewScope(graph, command));
  const obsolete = comparison && comparison.scope !== scopeOf(session.data, comparison.command);
  useLayoutEffect(() => {
    if (obsolete && comparison.kind !== "changed") {
      pending.current = undefined;
      setComparison({ command: comparison.command, scope: comparison.scope, kind: "changed" });
    }
  }, [obsolete, comparison]);

  async function refresh(command: PageCreation, scope: string, token: symbol) {
    setComparison({ command, scope, kind: "refreshing" });
    let received = false;
    await session.refresh({ current: () => current(command, token), receive: () => {
      received = true;
    } });
    if (current(command, token)) setComparison({ command, scope, kind: received ? "changed" : "stale" });
  }

  async function compare(command: PageCreation) {
    const graph = session.currentSnapshot();
    if (!graph || pending.current || session.failed || session.disabled) return;
    const token = Symbol();
    pending.current = token;
    if (!current(command, token)) {
      pending.current = undefined;
      return;
    }
    const scope = scopeOf(graph, command);
    const state = { command, scope };
    const request = pageFeatureReviewRequest.parse({ ...command, action: "review-page-features" });
    setComparison({ ...state, kind: "loading" });
    try {
      const result = pageFeatureReview.safeParse(await productIdentity(request));
      const latest = session.currentSnapshot();
      if (!current(command, token) || !latest || scopeOf(latest, command) !== scope) return;
      if (!result.success || !sameProposal(command, result.data)) {
        setComparison({ ...state, kind: "unavailable" });
      } else if (!pageCreationIsCurrent(latest, command, result.data)) {
        await refresh(command, scope, token);
      } else {
        setComparison(previous => previous?.kind === "loading" && previous.command === command ?
          { ...state, kind: "ready", review: result.data, confirmed: false } : previous);
      }
    } catch (e) {
      if (e instanceof BuildRequestError && e.status === 404 && !isDenied()) return session.disable();
      const latest = session.currentSnapshot();
      if (!current(command, token) || !latest || scopeOf(latest, command) !== scope) return;
      if (e instanceof BuildRequestError && e.status === 409) await refresh(command, scope, token);
      else setComparison({ ...state, kind: e instanceof BuildRequestError && e.status === 400 ? "invalid" : "unavailable" });
    } finally {
      if (pending.current === token) pending.current = undefined;
    }
  }
  return { comparison, compare,
    async refresh() {
      if (comparison?.kind !== "stale" || pending.current) return;
      const token = Symbol();
      pending.current = token;
      try {
        if (current(comparison.command, token)) await refresh(comparison.command, comparison.scope, token);
      } finally {
        if (pending.current === token) pending.current = undefined;
      }
    },
    reset() {
      pending.current = undefined;
      setComparison(undefined);
    },
    confirm: (confirmed: boolean) => setComparison(previous => previous?.kind === "ready" ? { ...previous, confirmed } : previous),
  };
}
