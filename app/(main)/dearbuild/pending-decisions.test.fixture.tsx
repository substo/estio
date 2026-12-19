import { useId, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FormPage, FormScope } from "@/components/form";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { BuildRequestError, DearBuildAccess, useBuildRequests } from "./access-boundary";
import { changeKey, changeRequest, canSend, matchChange, resultMessage, validReceipt, type Change, type Choice } from "./memory-review";
import { MemoryReviewForm, SavedChange } from "./memory-review-form";
import { PendingDecisions, type PendingDecisionReview } from "./pending-decisions";
import { useProductMemory, type ProductMemorySession } from "./product-memory";

type Request = { url: string; method: string; input: unknown; cache?: RequestCache; signal?: AbortSignal | null };
declare global {
  interface Window {
    pendingFixture: {
      calls: Request[];
      reply: (index: number, status: number, value: unknown, plain?: boolean) => void;
      disconnect: (index: number) => void;
      product: (nodes: WorkspaceNode[]) => void;
    };
  }
}

const pending: { resolve: (value: Response) => void; reject: (error: Error) => void }[] = [];
const fixture: Window["pendingFixture"] = window.pendingFixture = {
  calls: [],
  reply(index, status, value, plain) {
    pending[index].resolve(new Response(plain ? String(value) : JSON.stringify(value), { status }));
  },
  disconnect(index) { pending[index].reject(new TypeError("Fixture request failed")); },
  product: () => { throw new Error("Missing fixture mount"); },
};
// Leave calls resolvable even after abort to exercise the actual access and stale-result guards.
window.fetch = (url, options) => {
  if (url !== "/api/build" && url !== "/api/build/product-memory") throw new Error("Unexpected request");
  fixture.calls.push({ url, method: options?.method ?? "GET", input: options?.body ? JSON.parse(String(options.body)) : null,
    cache: options?.cache, signal: options?.signal });
  return new Promise((resolve, reject) => pending.push({ resolve, reject }));
};

function FixtureReview({ selection, session }: { selection: PendingDecisionReview; session: ProductMemorySession }) {
  const { page, change: initial, current, close } = selection;
  const key = changeKey(initial);
  const [change, setChange] = useState(() => {
    const saved = session.changes.get(key);
    return (saved && matchChange(page, saved)) ?? initial;
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const running = useRef(false);
  function update(next: Change) {
    session.changes.set(key, next);
    setChange(next);
  }
  // Exercise the real form and protocol helpers. Product history owns production recovery.
  async function send(choice: Choice) {
    if (!current() || running.current || !canSend(change, choice) || !matchChange(page, change)) return;
    const intent = changeRequest(change, choice);
    running.current = true;
    setBusy(true);
    session.changes.set(key, { ...change, intent });
    try {
      const value = await session.request(intent);
      if (!current()) return;
      if (validReceipt(value, intent.command)) {
        session.changes.delete(key);
        setNotice(resultMessage(intent.command.action));
      } else setChange({ ...change, intent });
    } catch (error) {
      if (!current()) return;
      if (error instanceof BuildRequestError && error.status === 409) {
        session.changes.set(key, change);
        selection.refreshAfterConflict();
      } else setChange({ ...change, intent });
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }

  if (notice || change.intent) return <div id={selection.id} className="space-y-2">
    {notice ? <p role="status">{notice}</p> : <SavedChange change={change} />}
    <button className="fm-chip" type="button" onClick={close}>Return to proposals</button>
  </div>;
  return <MemoryReviewForm id={selection.id} edition={selection.edition} change={change} originals={[]} busy={busy}
    update={update} close={close} send={choice => void send(choice)} />;
}

function FixtureWorkspace() {
  const { read, isDenied } = useBuildRequests();
  const [nodes, setNodes] = useState<WorkspaceNode[]>([]);
  const latest = useRef(nodes);
  const heading = useId();
  fixture.product = next => {
    latest.current = next;
    setNodes(next);
  };
  const session = useProductMemory(async () => {
    const snapshot = await read<{ nodes: WorkspaceNode[] }>().catch(() => undefined);
    if (!Array.isArray(snapshot?.nodes) || isDenied()) return;
    fixture.product(snapshot.nodes);
    return snapshot.nodes;
  }, id => latest.current.find(node => node.id === id), {
    open: () => { throw new Error("The fixture must never open Talk"); },
    reviews: new Set(),
    requireReview: () => { throw new Error("The fixture must never change Talk"); },
  });
  return <FormScope frame className="min-h-dvh">
    <FormPage width="page" frame={false} className="grid-cols-1">
      <section aria-labelledby={heading} className="min-w-0 space-y-2">
        <h2 id={heading}>Needs you</h2>
        <PendingDecisions session={session} nodes={nodes}
          renderReview={selection => <FixtureReview selection={selection} session={session} />} />
      </section>
    </FormPage>
  </FormScope>;
}

createRoot(document.querySelector("#root")!).render(
  <DearBuildAccess current="Workspace"><FixtureWorkspace /></DearBuildAccess>,
);
