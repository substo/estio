import { platformPageMoves } from "../platform/page-moves";

const pageMoves = new Map([
  ...platformPageMoves,
  ["/admin/platform/build", "/dearbuild"],
  ["/admin/platform/build/design", "/dearbuild/design"],
]);

/** Scanner tombstones are persisted in observed. Stale evidence alone does not retire a page. */
export const removedObservation = "Removed from tracked inventory";

type PageRecord = { id: string; spec: { kind: string; observed?: string; route?: string; sourceRefs?: string[] } };

export function removedSource(node: PageRecord) {
  return node.id.startsWith("file-") && node.spec.observed === removedObservation;
}

export function activePage(node: PageRecord) {
  return node.spec.kind === "page" && !removedSource(node);
}

/** Navigation only. Never copy intent, evidence, edges or review eligibility across a move. */
export function previousPages<T extends PageRecord>(nodes: T[]) {
  const pages = nodes.filter(n => n.spec.kind === "page");
  const previous = new Map<string, T>();
  for (const [before, after] of pageMoves) {
    const old = pages.filter(n => n.spec.route === before);
    const current = pages.filter(n => n.spec.route === after && activePage(n));
    if (old.length !== 1 || current.length !== 1 || !removedSource(old[0])) continue;
    const matches = (n: T, route: string) => n.id.startsWith("file-") &&
      n.spec.sourceRefs?.length === 1 && n.spec.sourceRefs[0] === `app/(main)${route}/page.tsx`;
    if (matches(old[0], before) && matches(current[0], after)) previous.set(current[0].id, old[0]);
  }
  return previous;
}
