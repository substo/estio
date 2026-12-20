import { createHash } from "node:crypto";
import type { Scan } from "./scanner";

// The pilot has exactly one source repository. Use its migration identity, never a worker URL.
export const inventoryRepository = Object.freeze({ id: "estio-repository", identity: "github.com/substo/estio" });

// Both sides use scanSpec. Keep multiplicity, ignore file/import order and use
// fixed tuple positions and ordinal comparison so neither JSON key order nor locale matters.
export function inventoryEvidence(projectId: string, scan: Scan) {
  const { id, identity } = inventoryRepository;
  const scope = ["dearbuild-v1", projectId, id, identity, scan.head];
  const files = scan.files.slice().sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map(f => [f.path, f.id, f.hash, [...f.imports].sort(), f.uncertain]);
  const digest = createHash("sha256").update(JSON.stringify([scope, files])).digest("hex");
  return [...scope, digest].join(":");
}
