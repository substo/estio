import { createRoot } from "react-dom/client";
import { FormScope } from "@/components/form";
import { productMap } from "@/lib/build/features";
import type { PublicationEdition } from "@/lib/build/publication-summary-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { DearBuildAccess } from "./access-boundary";
import { IdentityProvider } from "./identity-session";
import { useProductMemory } from "./product-memory";
import { useProductNavigation } from "./product-navigation";
import { ProductList } from "./product";
import type { PublicationSummaryReader } from "./publication-summary";

type Result = Awaited<ReturnType<PublicationSummaryReader>>;
declare global {
  interface Window {
    publicationFixture: {
      editions: PublicationEdition[];
      settle: (index: number, reply: Result | "error") => void;
    };
  }
}
const pending: ((reply: Result | "error") => void)[] = [];
const fixture = window.publicationFixture = {
  editions: [] as PublicationEdition[],
  settle(index: number, reply: Result | "error") { pending[index](reply); },
};
const read: PublicationSummaryReader = edition => {
  fixture.editions.push(edition);
  return new Promise((resolve, reject) => {
    pending.push(reply => reply === "error" ? reject(new Error("Fixture transport failed")) : resolve(reply));
  });
};

const node: WorkspaceNode = {
  id: "feature-library-fixture", revision: 3,
  spec: { kind: "feature", name: "Library search", purpose: "Find saved sources", product: "studio",
    app: "both", primaryArea: "Studio", naming: "owner" },
};
const data = { nodes: [node], edges: [], jobs: [] };
const map = productMap(data);
const refresh = async () => undefined;
const currentNode = () => node;
const noop = () => {};

function ProductFixture() {
  const navigation = useProductNavigation({ ...data, map }, 0, false, false);
  const memory = useProductMemory(refresh, currentNode, { open: () => noop, reviews: new Set(), requireReview: noop });
  return <IdentityProvider data={data} map={map} navigation={navigation} failed={false} talking={false}
    refresh={refresh} currentNode={currentNode} currentSnapshot={() => data} draft={null}>
    <ProductList map={map} jobs={data.jobs} nodes={data.nodes} release={null} profiles={[]} busy={false}
      send={async () => { throw new Error("Unexpected Product write"); }} ask={noop} navigation={navigation}
      memory={memory} talkOf={() => null} jobNeedsSubjectReview={() => false} openTalk={noop}
      readPublicationSummary={location.search === "?reader" ? read : undefined} />
  </IdentityProvider>;
}

createRoot(document.getElementById("root")!).render(
  <DearBuildAccess current="Workspace" showNavigation={false}>
    <FormScope className="p-3" reduceMotion><ProductFixture /></FormScope>
  </DearBuildAccess>,
);
