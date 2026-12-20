import { isDeepStrictEqual } from "node:util";
import { pageRoute } from "./experience";
import { inventoryEvidence, inventoryRepository } from "./inventory-evidence";
import { projectIdOf, type BuildProjectContext } from "./project-access";
import type { LocalReleaseEvidence } from "./release-evidence";
import { impactPages, instant, type ImpactAssociations } from "./release-impact-associations";
import { publication, type Publication } from "./release-publication";
import { isScanSource, scanSpec, sourceFileId, type Scan } from "./scanner";

type Snapshot = {
  publication: Publication;
  scan: Scan;
  evidence: string;
  product: ImpactAssociations | null;
};

export type ReleaseImpactInput = {
  project: BuildProjectContext;
  repository: { projectId: string; id: string; identity: string };
  release: LocalReleaseEvidence;
  previous: Snapshot;
  current: Snapshot;
};

const limits = { changes: 64, imports: 16, depth: 12, visits: 50_000, paths: 64 };

export function verifyImpactInventory(projectId: string, snapshot: Snapshot, expected: Publication) {
  const identity = publication.parse(snapshot.publication);
  if (!isDeepStrictEqual(identity, publication.parse(expected))) throw new Error();
  const scan = scanSpec.parse(snapshot.scan);
  if (scan.head !== identity.revision || !scan.files.some(file => pageRoute(file.path)) ||
      Buffer.byteLength(JSON.stringify({ action: "reconcile", scan })) > 4 * 1024 * 1024) throw new Error();

  const files = new Map(scan.files.map(file => [file.id, file]));
  const consumers = new Map<string, string[]>();
  for (const file of files.values()) {
    if (!isScanSource(file.path) || sourceFileId(file.path) !== file.id ||
        file.imports.length !== new Set(file.imports).size) throw new Error();
    for (const dependency of file.imports) {
      if (!consumers.has(dependency)) consumers.set(dependency, []);
      consumers.get(dependency)!.push(file.id);
    }
  }
  if (inventoryEvidence(projectId, scan) !== snapshot.evidence) throw new Error();
  for (const ids of consumers.values()) ids.sort();
  return { scan, head: scan.head, files, consumers, identity, product: snapshot.product };
}

type Inventory = ReturnType<typeof verifyImpactInventory>;
type Change = {
  fileId: string;
  kind: "added" | "removed" | "modified" | "resolution";
  removedImports: string[];
  addedImports: string[];
  importsTruncated: boolean;
};

function diff(previous: Inventory, current: Inventory) {
  const changes: Change[] = [];
  let total = 0;
  const ids = new Set([...previous.files.keys(), ...current.files.keys()]);
  for (const fileId of [...ids].sort()) {
    const before = previous.files.get(fileId), after = current.files.get(fileId);
    if (before && after && before.path !== after.path) throw new Error();
    const oldImports = new Set(before?.imports), newImports = new Set(after?.imports);
    const removed = [...oldImports].filter(id => !newImports.has(id)).sort();
    const added = [...newImports].filter(id => !oldImports.has(id)).sort();
    if (before?.hash === after?.hash && before?.uncertain === after?.uncertain && !removed.length && !added.length) continue;
    total++;
    if (changes.length < limits.changes) changes.push({
      fileId, kind: !before ? "added" : !after ? "removed" : before.hash !== after.hash ? "modified" : "resolution",
      removedImports: removed.slice(0, limits.imports), addedImports: added.slice(0, limits.imports),
      importsTruncated: removed.length > limits.imports || added.length > limits.imports,
    });
  }
  return { changes, total };
}

type Gap = "change-limit" | "import-limit" | "path-limit" | "depth-limit" | "work-limit" |
  "uncertain-imports" | "stylesheet" | "no-page-path" | "page-unknown" | "association-unknown" |
  "association-limit" | "ambiguous";

// Never splice two generations of edges together. For each changed file retain
// one shortest witness per consumer, with separate room for page witnesses.
function trace(projectId: string, side: Inventory, delta: ReturnType<typeof diff>, previous?: Inventory) {
  const gaps = new Set<Gap>();
  const pagePaths: string[][] = [], consumerPaths: string[][] = [];
  if (delta.total > delta.changes.length) gaps.add("change-limit");
  if (delta.changes.some(change => change.importsTruncated)) gaps.add("import-limit");
  if (delta.total && [...side.files.values()].some(file => file.uncertain)) gaps.add("uncertain-imports");
  let remaining = limits.visits;
  roots: for (const { fileId } of delta.changes) {
    const root = side.files.get(fileId);
    if (!root) continue;
    if (root.path.endsWith(".css")) gaps.add("stylesheet");
    const queue = [[fileId]], seen = new Set([fileId]);
    let reachedPage = false;
    for (const path of queue) {
      const id = path.at(-1)!;
      const isPage = !!pageRoute(side.files.get(id)!.path);
      if (isPage) reachedPage = true;
      if (isPage || path.length > 1) {
        const paths = isPage ? pagePaths : consumerPaths;
        if (paths.length < limits.paths) paths.push(path);
        else gaps.add("path-limit");
      }
      for (const consumer of side.consumers.get(id) ?? []) {
        if (--remaining < 0) {
          gaps.add("work-limit");
          break roots;
        }
        if (seen.has(consumer)) continue;
        if (path.length > limits.depth) {
          gaps.add("depth-limit");
          continue;
        }
        seen.add(consumer);
        queue.push([...path, consumer]);
      }
    }
    if (!reachedPage) gaps.add("no-page-path");
  }

  const pageIds = [...new Set(pagePaths.map(path => path.at(-1)!))].sort();
  const { findings, unknownPages } = impactPages(projectId, side.identity, side.files, pageIds, side.product, previous);
  if (unknownPages.length) gaps.add("page-unknown");
  for (const { state } of findings) {
    if (state === "limit") gaps.add("association-limit");
    if (state === "unknown") gaps.add("association-unknown");
    if (state === "ambiguous") gaps.add("ambiguous");
  }
  return { publication: side.identity, pagePaths, consumerPaths, findings, unknownPages, gaps: [...gaps].sort() };
}

/**
 * Private offline comparison. The authorized reader supplies independent pins,
 * publication identities and historical Product projections. No job attribution,
 * Git inference, traffic, behavior or owner decision follows from a static path.
 */
export function previewReleaseImpact(input: ReleaseImpactInput) {
  try {
    const projectId = projectIdOf(input.project);
    const { repository, release } = input;
    if (repository.projectId !== projectId || repository.id !== inventoryRepository.id ||
        repository.identity !== inventoryRepository.identity || release.status !== "local-match" ||
        release.environment !== "production") throw new Error();
    const previous = verifyImpactInventory(projectId, input.previous, release.previous);
    const current = verifyImpactInventory(projectId, input.current, release.current);
    if (previous.identity.slot === current.identity.slot || instant(previous.identity.at) >= instant(current.identity.at) ||
        (previous.head === current.head && input.previous.evidence !== input.current.evidence)) throw new Error();

    const delta = diff(previous, current);
    const before = trace(projectId, previous, delta);
    const after = trace(projectId, current, delta, previous);
    return {
      status: "source-comparison", projectId, repository: inventoryRepository, environment: "production",
      deployment: "unknown", behavior: "unknown", ownerIntent: "unassessed",
      partial: !!(before.gaps.length || after.gaps.length), ...delta, previous: before, current: after,
    } as const;
  } catch {
    return { status: "unknown" } as const;
  }
}
