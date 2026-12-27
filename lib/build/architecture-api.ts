import { z } from "zod";

const edition = z.enum(["estio", "substo"]);
export type MapEdition = z.infer<typeof edition>;
export const architectureRequest = z.object({ view: z.literal("architecture"), app: edition.optional() }).strict();
export const layers = ["Screen", "UI", "API", "Server", "Module", "Worker", "Data"] as const;
const file = z.string().max(400).regex(/^(?:middleware\.ts|(?:app|lib|components|utils|scripts\/build)\/[.a-zA-Z0-9_()\[\]@+/-]+\.tsx?|(?:studio|Prisma|public)\/\w+)$/)
  .refine(p => !p.split("/").some(part => !part || part === "." || part === ".."));
const edge = z.tuple([file, z.enum(["import","type","lazy","fetch","model","sql"]), z.number().int().positive()]);
const node = z.object({
  file, heading:z.string().min(1).max(100).regex(/^[^<>\x00-\x1f]+$/).optional(), layer: z.enum(layers), partial: z.boolean(), edges: z.array(edge).max(500),
}).strict();
const entry = z.object({
  id: z.string().regex(/^(?:pilot-20261220-[a-z0-9-]+|page-feature-(?:estio|substo|both)-[a-f0-9]{32})$/), name: z.string().min(1).max(160),
  app: z.enum(["estio","substo","both"]), area: z.enum(["CRM","Studio","Platform","Website"]),
  files: z.array(file).max(4),
}).strict();
export const architecture = z.object({
  version: z.literal(1), digest: z.string().regex(/^[a-f0-9]{64}$/), app: edition.nullable(),
  entries: z.array(entry).max(500), nodes: z.array(node).max(10000),
}).strict().refine(value => {
  const keys = new Set(value.nodes.map(n => n.file));
  return keys.size === value.nodes.length && new Set(value.entries.map(e => e.id)).size === value.entries.length &&
    value.entries.every(e => (!value.app || e.app === "both" || e.app === value.app) &&
      (!e.id.startsWith("page-feature-") || e.id.startsWith("page-feature-"+e.app+"-") && e.files.length===1) &&
      e.files.every(p => keys.has(p))) &&
    value.nodes.every(n => n.edges.every(([p]) => keys.has(p)));
}, "Inconsistent source links");

export type Architecture = z.infer<typeof architecture>;
// Only the authorized projection may append owner records. Never take
// them from the bundled snapshot or use them as source-graph CLI keys.
export const sourceArchitecture = architecture.refine(graph=>graph.entries.every(e=>e.id.startsWith("pilot-20261220-")));
export type SourceNode = Architecture["nodes"][number];
export type Edge = z.infer<typeof edge>;

export function scopeArchitecture(graph: Architecture, app?: MapEdition): Architecture {
  if (graph.app !== null) throw Error("Expected project source graph");
  if (!app) return graph;
  const entries = graph.entries.filter(e => e.app === app || e.app === "both");
  const files = new Set(entries.flatMap(e => e.files));
  const index = new Map(graph.nodes.map(n => [n.file,n]));
  for (const file of files) for (const [to] of index.get(file)!.edges) files.add(to);
  return { ...graph, app, entries, nodes: graph.nodes.filter(n => files.has(n.file)) };
}
