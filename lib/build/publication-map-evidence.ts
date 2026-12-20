import "server-only";
import { z } from "zod";
import { id } from "./contract";
import { pageRoute } from "./experience";
import { inventoryRepository } from "./inventory-evidence";
import { impactRowEvidence, instant } from "./release-impact-associations";
import { verifyImpactInventory } from "./release-impact-preview";
import { publication } from "./release-publication";
import { scanSpec } from "./scanner";

export const observationId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const count = z.number().int().min(0).max(5000);
const text = z.string().min(1).max(4000).refine(value => !!value.trim());
const link = z.object({
  projectId: id, id, fromId: id, toId: id, kind: z.literal("contains"),
  evidence: z.object({ source: text, revision: text, coverage: z.enum(["unknown", "inferred", "confirmed", "stale"]) }).strict(),
}).strict();

// Counts come from the same SQL statement as the arrays, before projection.
// A page without links is positive evidence of an empty set at read time.
const record = z.object({
  version: z.literal(1), scanner: z.literal("dearbuild-v1"), validation: z.literal(1),
  projectId: z.literal("estio-pilot"), environment: z.literal("production"),
  repository: z.object({ id: z.literal(inventoryRepository.id), identity: z.literal(inventoryRepository.identity) }).strict(),
  generation: z.string().regex(/^[0-9a-f]{32}$/), previous: publication, current: publication,
  observedAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/), scannedAt: z.string(),
  scan: scanSpec, evidence: z.string().max(512),
  complete: z.object({ pages: count, nodes: count, edges: count }).strict(),
  nodes: z.array(impactRowEvidence).min(1).max(5000), edges: z.array(link).max(5000),
}).strict();

export type PublicationRecord = z.infer<typeof record>;

export function validatePublicationRecord(projectId: string, value: unknown): PublicationRecord {
  const data = record.parse(value);
  const { previous, current, scan, evidence, nodes, edges, complete } = data;
  if (data.projectId !== projectId || previous.slot === current.slot || instant(previous.at) >= instant(current.at) ||
      instant(current.at) > instant(data.observedAt) || instant(data.scannedAt) > instant(data.observedAt) ||
      complete.nodes !== nodes.length || complete.edges !== edges.length) throw new Error();

  const { files } = verifyImpactInventory(projectId, { publication: current, scan, evidence, product: null }, current);
  const pages = new Set(scan.files.filter(f => pageRoute(f.path)).map(f => f.id));
  const required = new Set(pages);
  const seen = new Set<string>();
  for (const edge of edges) {
    if (edge.projectId !== projectId || seen.has(edge.id) ||
        !(pages.has(edge.fromId) || pages.has(edge.toId))) throw new Error();
    seen.add(edge.id);
    required.add(edge.fromId);
    required.add(edge.toId);
  }
  if (complete.pages !== pages.size || required.size !== nodes.length) throw new Error();
  for (const { id, spec, projectId: scope } of nodes) {
    if (scope !== projectId || !required.delete(id)) throw new Error();
    if (!pages.has(id)) continue;
    const file = files.get(id)!;
    if (spec.kind !== "page" || spec.observed !== "Tracked source; " ||
        spec.sourceRefs.length !== 1 || spec.sourceRefs[0] !== file.path ||
        !/^[a-f0-9]{40}:[a-f0-9]{64}$/.test(spec.sourceRevision) ||
        !spec.sourceRevision.endsWith(":" + file.hash)) throw new Error();
  }
  return data;
}
