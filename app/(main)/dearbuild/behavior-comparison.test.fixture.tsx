import { useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FormScope } from "@/components/form";
import { productMap } from "@/lib/build/features";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { DearBuildAccess } from "./access-boundary";
import type { BehaviorComparisonReader } from "./behavior-comparison-reader";
import { IdentityProvider } from "./identity-session";
import { ProductList } from "./product";
import { useProductMemory } from "./product-memory";
import { useProductNavigation } from "./product-navigation";

type Reader = BehaviorComparisonReader["read"];
type Reply = Awaited<ReturnType<Reader>> | "transport-error";
declare global {
  interface Window {
    measuredProduct?: { node: WorkspaceNode; subjectId: string };
    importComparisonFixture: {
      calls: { edition: Parameters<Reader>[0]; revision: number; signal: AbortSignal }[];
      settle: (index: number, reply: Reply) => void;
      revise: (revision: number, render?: boolean) => void;
      replaceReader: (enabled: boolean) => void;
    };
  }
}

const pending: ((reply: Reply) => void)[] = [];
const fixture = window.importComparisonFixture = {
  calls: [] as Window["importComparisonFixture"]["calls"],
  settle(index: number, reply: Reply) { pending[index](reply); },
  revise: (_revision: number, _render?: boolean) => {},
  replaceReader: (_enabled: boolean) => {},
};
const read: Reader = (edition, revision, signal) => {
  fixture.calls.push({ edition, revision, signal });
  return new Promise((resolve, reject) => {
    pending.push(reply => reply === "transport-error" ? reject(new Error("Fixture transport failed")) : resolve(reply));
  });
};
const replacement: Reader = (...args) => read(...args);
const mode = location.search.slice(1);
const importVideo: WorkspaceNode = window.measuredProduct?.node ?? {
  id: "feature-import-video", revision: 3,
  spec: { name: "Import video", purpose: "Save a video to Library", app: mode === "fixed" ? "estio" : "both",
    kind: "feature", product: "studio", primaryArea: mode === "unconfirmed" ? undefined : "Studio", naming: "owner" },
};
const decoy: WorkspaceNode = {
  ...importVideo, id: "feature-decoy",
  spec: { ...importVideo.spec, purpose: "Record a separate video import feature" },
};
const refresh = async () => undefined;
const noop = () => {};
const unexpected = () => { throw new Error("Unexpected Product action"); };

function ProductFixture() {
  const [node, setNode] = useState(importVideo);
  const latest = useRef(node);
  fixture.revise = (revision, render = true) => {
    latest.current = { ...latest.current, revision };
    if (render) setNode(latest.current);
  };
  const [reader, setReader] = useState<Reader | undefined>(() => mode === "absent" ? undefined : read);
  fixture.replaceReader = enabled => setReader(() => enabled ? replacement : undefined);
  const data = useMemo(() => ({ nodes: [node, decoy], edges: [], jobs: [] }), [node]);
  const map = useMemo(() => productMap(data), [data]);
  const navigation = useProductNavigation({ ...data, map }, 0, false, false);
  const currentNode = (id: string) => id === node.id ? latest.current : data.nodes.find(item => item.id === id);
  const memory = useProductMemory(refresh, currentNode, { open: () => noop, reviews: new Set(), requireReview: noop });
  return <IdentityProvider data={data} map={map} navigation={navigation} failed={false} talking={false}
    refresh={refresh} currentNode={currentNode} currentSnapshot={() => data} draft={null}>
    <ProductList map={map} jobs={data.jobs} nodes={data.nodes} release={null} profiles={[]} busy={false}
      send={unexpected} ask={unexpected} navigation={navigation}
      memory={memory} talkOf={() => null} jobNeedsSubjectReview={() => false} openTalk={unexpected}
      behaviorComparisonReader={reader && { subjectId: window.measuredProduct?.subjectId ?? importVideo.id, read: reader }} />
  </IdentityProvider>;
}

createRoot(document.getElementById("root")!).render(
  <DearBuildAccess current="Workspace" showNavigation={false}>
    <FormScope className="p-3" reduceMotion><ProductFixture /></FormScope>
  </DearBuildAccess>,
);
