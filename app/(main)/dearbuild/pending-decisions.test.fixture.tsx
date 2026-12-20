import { useId, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FormPage, FormScope } from "@/components/form";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { DearBuildAccess, useBuildRequests } from "./access-boundary";
import { PendingDecisions } from "./pending-decisions";
import { PendingReview, useProductMemory } from "./product-memory";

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
          renderReview={selection => <PendingReview selection={selection} session={session} />} />
      </section>
    </FormPage>
  </FormScope>;
}

createRoot(document.querySelector("#root")!).render(
  <DearBuildAccess current="Workspace"><FixtureWorkspace /></DearBuildAccess>,
);
