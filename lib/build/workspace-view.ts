import { z } from "zod";
import { catalogSpec, usageSpec } from "./contract";
import { decisionsOf } from "./playbook";
import { storyFrom } from "./story";

// Browser contracts are allowlists. In particular a new worker admission field,
// a daily grant, or an attempt receipt must never become public by default.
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
  daily: z.object({ enabled: z.boolean(), profileId: text.optional(), lastRunDate: text.nullish() }),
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
  external: report.extend({ threadId: text, evidence: z.array(text), history: z.array(report).optional() }),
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
export const approvalView = z.object({ actor: text, auto: z.boolean(), at: text, revision: z.number() }).partial().nullable().catch(null);
