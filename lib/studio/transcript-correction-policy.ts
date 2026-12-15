import { z } from "zod";

export interface SpeechPosition {
  chunkIndex: number;
  segment: number;
  start: number;
  end: number;
  text: string;
}

export interface VocabularySource {
  kind: "slide" | "title" | "description" | "channel";
  key: string;
  version: string;
  text: string;
  ranges: Array<{ start: number; end: number }>;
}

const span = z.object({
  chunkIndex: z.number().int().nonnegative(), segment: z.number().int().positive(),
  from: z.number().int().nonnegative(), through: z.number().int().positive(),
});
const choice = z.object({
  id: z.string().regex(/^[a-f0-9]{32}$/), replacement: z.string(), confidence: z.number().min(0).max(1),
  evidence: z.object({
    kind: z.enum(["slide", "title", "description", "channel"]), key: z.string(), version: z.string(), excerpt: z.string(),
    from: z.number().int().nonnegative(), through: z.number().int().positive(),
    ranges: z.array(z.object({ start: z.number(), end: z.number() })),
  }),
  frames: z.number().int().nonnegative(), distanceSeconds: z.number().nullable(),
});
export const correctionGroup = span.extend({ line: z.number().int().nonnegative(), original: z.string(), context: z.string(), choices: z.array(choice).min(1).max(3) });
export type CorrectionGroup = z.infer<typeof correctionGroup>;
export const correctionIds = z.array(choice.shape.id).max(60);
export const correctionPlan = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  route: z.unknown(),
  groups: z.array(correctionGroup).max(60),
});
export const correctionAnswer = z.object({ ids: correctionIds }).strict();
export const correctionCheck = z.object({
  fingerprint: correctionPlan.shape.fingerprint, ids: correctionIds,
  provider: z.enum(["codex", "claude"]).optional(),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/).optional(),
}).strict().refine(v => Boolean(v.provider) === Boolean(v.model) && (!v.ids.length || Boolean(v.provider)));
export type CorrectionCheck = z.infer<typeof correctionCheck>;

export function resolveCorrectionIds(groups: CorrectionGroup[], ids: string[]) {
  const wanted = new Set(ids);
  if (wanted.size !== ids.length) return null;
  const changes = groups.flatMap(({ choices, context: _context, ...position }) =>
    choices.filter(option => wanted.has(option.id)).map(change => ({ ...position, ...change })));
  if (changes.length !== ids.length || changes.some((change, i) => changes.slice(0, i).some(prior =>
    prior.chunkIndex === change.chunkIndex && prior.segment === change.segment && prior.from < change.through && prior.through > change.from))) return null;
  return changes;
}

export type TranscriptCorrectionView = {
  id: string;
  transcript: string;
  changes: Array<Pick<CorrectionGroup, "line" | "from" | "through" | "original">
    & Pick<CorrectionGroup["choices"][number], "id" | "replacement">
    & { evidence: CorrectionGroup["choices"][number]["evidence"] & { capture: string } }>;
};
