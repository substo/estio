"use client";
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { activePage } from "@/lib/build/pages";
import type { ProductMap } from "@/lib/build/features";
import { ownerIdentityReceipt, type OwnerIdentityRequest as Command } from "@/lib/build/product-identity-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import type { ProductNavigation } from "./product-navigation";
import type { Job } from "./progress";
import type { PastTalk, TalkDraft } from "./talk";

type Snapshot = {
  nodes: WorkspaceNode[]; jobs: Job[]; talks?: PastTalk[];
  edges: { fromId: string; toId: string; kind: string }[];
};
export type IdentityRefresh = { current: () => boolean; receive: (snapshot: Snapshot) => void };
type Options = {
  data: Snapshot; map: ProductMap; navigation: ProductNavigation; failed: boolean; talking: boolean;
  refresh: (review: IdentityRefresh) => Promise<WorkspaceNode[] | undefined>;
  currentNode: (id: string) => WorkspaceNode | undefined;
  draft: TalkDraft | null;
};
type Attempt = { command: Command; filter?: "estio" | "substo"; outcome: "unknown" | "conflict" | "received" };
type Saved = { nodes: WorkspaceNode[]; id: string; revision: number };

function useSession(options: Options) {
  const { filters, target } = options.navigation;
  const [active, select] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [message, setMessage] = useState("");
  const attempts = useRef(new Map<string, Attempt>()).current;
  useLayoutEffect(() => () => attempts.clear(), [attempts]);
  useLayoutEffect(() => { select(null); setMessage(""); }, [filters, target, options.talking]);
  function disable() {
    attempts.clear();
    select(null);
    setDisabled(true);
  }
  function leaveEditor(event: { target: EventTarget }) {
    if (active && event.target instanceof Element && !event.target.closest("[data-identity-editor]")) select(null);
  }
  return { ...options, leaveEditor, active, select, saved, setSaved, attempts, disabled, disable, message, setMessage };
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
      edges.some(e => e.kind === "contains" && e.fromId === command.pageId && e.toId === command.id));
}

export function useIdentitySubmission(node?: WorkspaceNode) {
  const session = useIdentity();
  const { productIdentity, isDenied } = useBuildRequests();
  // A new revision needs its own review. A page assignment, however, must
  // keep its UUID even when the page moves on and recovery requires help.
  const key = !node ? "new process" : node.spec.kind === "page" ? node.id : JSON.stringify([node.id, node.revision]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  const attempt = session.attempts.get(key);
  const live = useRef(false);
  const sending = useRef(false);
  const [hash] = useState(() => location.hash);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const current = () => live.current && !isDenied() && location.hash === hash &&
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
  const retryBlocked = !sameFilter || changedPage || occupied;

  async function submit(command?: Command) {
    if (sending.current || !current() || session.disabled || !sameFilter) return;
    if (command && (session.failed || (attempt && (command !== attempt.command || retryBlocked || !checked || attempt.outcome !== "unknown")))) return;
    sending.current = true;
    setBusy(true);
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
          setError("Check the name, edition and technical details before sending again.");
          return;
        }
        if (e instanceof BuildRequestError && e.status === 409) intent.outcome = "conflict";
      }
      await check(intent);
    } finally {
      sending.current = false;
      if (current()) setBusy(false);
    }
  }

  const hold = !sameFilter ? "Return to the original app filter to retry." :
    retryBlocked ? "The page or assignment changed. Reconcile this request before continuing." : "";
  return { attempt, checked, error, busy, submit, hold, sameFilter };
}
