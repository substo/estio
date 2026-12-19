import { activePage } from "@/lib/build/pages";
import type { OwnerIdentityRequest, PageFeatureReview } from "@/lib/build/product-identity-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";

export type PageCreation = Extract<OwnerIdentityRequest, { action: "create-feature-from-page" }>;
export type PageGraph = {
  nodes: WorkspaceNode[];
  edges: { id?: string; fromId: string; toId: string; kind: string }[];
};

export function pageFeatures({ nodes, edges }: PageGraph, pageId: string) {
  const targets = new Map(nodes.map(node => [node.id, node]));
  return edges.flatMap(edge => {
    if (edge.fromId !== pageId || edge.kind !== "contains") return [];
    const node = targets.get(edge.toId);
    if (node?.spec.kind !== "feature") return [];
    const { app, primaryArea, name, purpose } = node.spec;
    return [{ id: node.id, revision: node.revision, edgeId: edge.id, app, primaryArea,
      name: name.trim(), purpose: purpose.trim() }];
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function reviewScope(graph: PageGraph, { pageId, app, id }: PageCreation) {
  return pageFeatures(graph, pageId).filter(f => f.id !== id && (app === "both" || f.app === "both" || f.app === app));
}

export function sameProposal({ action, distinctPurpose, ...proposal }: PageCreation, review: PageFeatureReview) {
  return Object.entries(proposal).every(([key, value]) => review.proposal[key as keyof typeof proposal] === value);
}

// The workspace can veto a comparison when visible evidence changes. Only the
// server comparison carries the private evidence needed to authorize the write.
export function pageCreationIsCurrent(graph: PageGraph | null, command: PageCreation, reviewed = command.distinctPurpose?.review) {
  if (!graph?.nodes.some(n => n.id === command.pageId && n.revision === command.pageRevision && activePage(n))) return false;
  const scope = reviewScope(graph, command);
  if (!reviewed) return scope.length === 0;
  return sameProposal(command, reviewed) && scope.length === reviewed.features.length && scope.every((feature, i) => {
    const candidate = reviewed.features[i];
    return Object.entries(feature).every(([key, value]) => candidate[key as keyof typeof candidate] === value);
  });
}
