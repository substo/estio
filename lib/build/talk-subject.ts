import { z } from "zod";
import { featureId, id, nodeSpec, processId, proposalDraft, type JobSpec } from "./contract";

// A concrete selection, never a lookup hint. No confirmation history travels with it.
export const talkSubject = z.object({
  id, app: z.enum(["estio", "substo"]), revision: z.number().int().positive().max(2147483647),
}).strict();
export type TalkSubject = z.infer<typeof talkSubject>;
export const subjectConflict = "Review the selected product record and start a new discussion before starting work.";

export const historySize = z.number().int().min(1).max(1000);
export const savedPlan = z.object({
  runId: z.string().max(200), items: z.array(proposalDraft.strict()).max(8), started: z.array(z.string()).max(8),
  at: z.string(), archived: z.object({ at: z.string(), by: z.enum(["owner", "auto"]), reason: z.string() }).strict().optional(),
  reopened: z.string().optional(), approvals: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(2000).optional(),
  executionJobId: id.optional(), historyLimit: historySize.optional(), historyBaseline: historySize.optional(),
  historyMore: z.boolean().optional(), historyShortened: z.boolean().optional(),
  subject: talkSubject.optional(), subjectReview: z.literal(true).optional(),
}).strict().refine(p => (!p.subjectReview || !!p.subject) && !(p.subject && p.executionJobId)).nullable();

type Node = { id: string; spec: unknown; revision: number };

// Paths may add source context only. They never select a feature or a process.
export function talkSource(raw: unknown, scope: string[], subject?: TalkSubject) {
  const spec = raw as { kind?: string; app?: string; sourceRefs?: string[] } | null;
  return (spec?.kind === "resource" || spec?.kind === "page")
    && (!subject || spec.app === subject.app || spec.app === "both")
    && Array.isArray(spec.sourceRefs) && spec.sourceRefs.some(path => typeof path === "string" &&
      scope.some(entry => entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}

// The caller supplies only rows from the authorised project. Additional affected
// rows must still be source context, even after an individual card was edited.
export function matchesTalkSubject(subject: TalkSubject, nodes: Node[], tasks: JobSpec[]) {
  const row = nodes.find(n => n.id === subject.id);
  if (!row || row.revision !== subject.revision) return false;
  const parsed = nodeSpec.safeParse(row.spec);
  if (!parsed.success) return false;
  const { kind, productIdentity, app } = parsed.data;
  if (!productIdentity || productIdentity.confirmations.at(-1)!.revision > row.revision ||
      !(kind === "process" ? processId : featureId).safeParse(row.id).success ||
      (app !== "both" && app !== subject.app)) return false;
  const byId = new Map(nodes.map(n => [n.id, n.spec]));
  return tasks.every(({ nodeIds, scope }) => nodeIds.includes(subject.id) && new Set(nodeIds).size === nodeIds.length &&
    nodeIds.every(key => key === subject.id || talkSource(byId.get(key), scope, subject)));
}
