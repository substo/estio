import { z } from "zod";
import { catalogSpec, edgeSpec, featureId, id, nodeSpec, primaryArea, processId, usageSpec } from "./contract";
import { decisionsOf } from "./playbook";
import { storyFrom } from "./story";

// Browser contracts are allowlists. In particular a new worker admission field,
// a daily grant, or an attempt receipt must never become public by default.
type Stored = z.infer<typeof nodeSpec>;
type Area = z.infer<typeof primaryArea>;
type NodeView = Pick<Stored, "name" | "purpose" | "app" | "product" | "naming" | "section" | "route"> & {
  sourceRefs?: string[];
  observed?: string;
  coverage?: Stored["coverage"];
  journey?: string;
  intent?: string;
  draft?: { purpose: string; features: { name: string }[] };
  watch?: Pick<NonNullable<Stored["watch"]>, "status" | "url" | "latest" | "seen">;
} & (
  | { kind: "process"; primaryArea: Area }
  | { kind: "feature"; primaryArea?: Area }
  | { kind: Exclude<Stored["kind"], "feature" | "process"> }
);
export type WorkspaceNode = { id: string; revision: number; spec: NodeView };

// Validate the full record first. Returning Zod issues through the operator
// route could disclose private keys. A partial map could imply false ownership.
export function workspaceNode(row: { id: string; revision: number; spec: unknown }): WorkspaceNode {
  const parsed = nodeSpec.safeParse(row.spec);
  if (!parsed.success || !id.safeParse(row.id).success || !Number.isInteger(row.revision) || row.revision < 1)
    throw new Error("Invalid workspace node");
  const { kind, name, purpose, app, product, naming, section, route, sourceRefs, observed, coverage,
    journey, intent, draft, watch, productIdentity } = parsed.data;
  if (productIdentity && (productIdentity.confirmations.at(-1)!.revision > row.revision ||
      !(kind === "process" ? processId : featureId).safeParse(row.id).success))
    throw new Error("Invalid workspace node");
  if ((draft && kind !== "page") || (watch && kind !== "reference"))
    throw new Error("Invalid workspace node");

  const base = { name, purpose, app, product, naming };
  const node = (spec: NodeView): WorkspaceNode => ({ id: row.id, revision: row.revision, spec });
  switch (kind) {
    case "process":
      return node({ ...base, kind, primaryArea: productIdentity!.primaryArea });
    case "feature":
      return node({ ...base, kind, section, route, sourceRefs, observed, coverage, primaryArea: productIdentity?.primaryArea });
    case "page":
      return node({ ...base, kind, section, route, sourceRefs, observed, journey,
        draft: draft && { purpose: draft.purpose, features: draft.features.map(f => ({ name: f.name })) } });
    case "resource":
      return node({ ...base, kind, section, route, sourceRefs, observed });
    case "reference":
      return node({ ...base, kind, intent, observed,
        watch: watch && { status: watch.status, url: watch.url, latest: watch.latest, seen: watch.seen } });
    case "rule":
      return node({ ...base, kind });
  }
}

export function workspaceEdge({ id, fromId, toId, kind, evidence }: {
  id: string; fromId: string; toId: string; kind: string; evidence: unknown;
}) {
  const edge = edgeSpec.safeParse({ fromId, toId, kind, evidence });
  if (!edge.success) throw new Error("Invalid workspace edge");
  return { id, fromId, toId, kind: edge.data.kind };
}

const text = z.string();
const edit = z.object({ text, at: text, previous: text.optional() }).optional();
export const guidanceFiles = z.object({
  at: text.optional(), files: z.array(z.object({ path: text, text })).default([]),
});
export const reviewFiles = z.array(z.object({
  path: text, text: text.optional(), change: text.optional(), truncated: z.boolean().optional(),
}));

const workerView = z.object({
  id: text, lastSeenAt: text, scannedAt: text, head: text, catalogAt: text,
  catalog: catalogSpec, usage: usageSpec,
  memory: z.array(z.object({ id: text, kind: text, at: text, text, pinned: z.boolean().optional() })),
  playbook: z.object({ talk: edit, task: edit, review: edit }),
  quotaBuckets: z.record(z.object({ observedAt: text, reset: text.optional() })),
  autoApprove: z.object({ mode: text }),
  daily: z.object({ enabled: z.boolean(), profileId: text.optional(), lastRunDate: text.nullish(),
    gap: z.object({app:z.enum(["estio","substo"]), page:id, feature:featureId, source:id}).optional(),
  }),
  docs: guidanceFiles,
}).partial();

export function workspaceWorker(value: unknown) {
  const parsed = workerView.safeParse(value);
  if (!parsed.success) throw new Error("Invalid workspace settings");
  const { docs, ...worker } = parsed.data;
  return { ...worker, docs: { at: docs?.at, files: (docs?.files ?? []).map(f => ({ path: f.path, size: f.text.length })) } };
}

const report = z.object({ status: text, at: text, note: text });
const checkpointView = z.object({
  reason: text.nullable(), nextStep: text, talkId: text,
  t3: z.object({ threadId: text, branch: text }).partial(),
  workflow: z.object({ kind: text, state: text, reason: text, sha: text, stopped: z.boolean() }).partial(),
  merge: z.object({ state: text, at: text, sha: text, reason: text, branch: text, local: text }).partial(),
  // Retain the marker across JSON transport even when a restored report is incomplete.
  // Omitting it would make a mixed task appear eligible for history and action controls.
  external: report.extend({ threadId: text, evidence: z.array(text), history: z.array(report).optional() }).nullable().catch(null),
  feedback: z.array(z.object({ at: text, decision: text, note: text, sentAt: text.optional() })),
  auto: z.object({ mode: text, wouldApprove: z.boolean(), reasons: z.array(text), at: text }),
  evidence: z.object({ ok: z.boolean(), files: z.array(text), errors: z.array(text) }).partial(),
  review: reviewFiles,
  result: z.object({ status: text, text, needsAnswer: z.boolean() }).partial(),
  independentReview: z.object({ status: text, text }).partial(),
}).partial();

export function workspaceCheckpoint(value: unknown, worker: unknown) {
  const parsed = checkpointView.safeParse(value ?? {});
  if (!parsed.success) throw new Error("Invalid workspace checkpoint");
  const { review, result, independentReview, ...fields } = parsed.data;
  const candidate = (worker as { canonicalHead?: unknown } | undefined)?.canonicalHead;
  return { ...fields, story: storyFrom(value), releaseCandidate: typeof candidate === "string" ? candidate : undefined,
    review: review?.map(f => ({ path: f.path, change: f.change, size: f.text?.length ?? 0, truncated: f.truncated })),
    result: result && { ...result, text: result.text?.slice(0, 6000), decisions: decisionsOf(result.text ?? "") },
    independentReview: independentReview && { ...independentReview, text: independentReview.text?.slice(0, 2000) },
  };
}

export const attemptView = z.object({ profile: z.object({ model: text }) }).nullable().catch(null);
