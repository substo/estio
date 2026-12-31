import { z } from "zod";
import type { BusinessProfile } from "../business-profile/schema";
import { replySkills, type ReplyRealm } from "../conversations/reply-rules";

export const replyOperation = z.enum(["style", "rehearsal"]);
export type ReplyOperation = z.infer<typeof replyOperation>;
export const replyPrompt = "conversations.setup.v1";
export const replyStart = z.object({
  requestId: z.string().uuid(), operation: replyOperation, consent: z.literal(true), token: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

const positiveVersion = z.number().int().positive();
const model = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/);
const provider = z.enum(["codex", "claude"]);
const style = z.string().trim().min(1).max(650);
const example = z.string().trim().min(1).max(500);
export const proposal = z.object({ style, example }).strict();
export const rehearsal = z.object({ example }).strict();
const profile = z.object({
  business: z.string().max(400).optional(), audience: z.string().max(250).optional(),
  tone: z.string().max(180).optional(), savedStyle: style.optional(),
}).strict();

// Only these displayable, confirmed fields can cross the device boundary. No notes, contact channels or chat history.
export function reviewedReplyProfile(source: BusinessProfile | null, savedStyle?: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, fact, limit] of [
    ["business", source?.identity?.summary, 400], ["audience", source?.audienceMarket?.audience, 250],
    ["tone", source?.brandVoice?.tone, 180],
  ] as const) {
    if (fact?.status === "known" && fact.confirmedAt) values[key] = fact.value.slice(0, limit);
  }
  if (savedStyle) values.savedStyle = savedStyle;
  return profile.parse(values) as Record<string, string>;
}

export function stockReplyCase(app: ReplyRealm, role?: string) {
  const skills = replySkills(app);
  const preferred = role === "product" ? "product_help" : role === "creator" ? "partnership" : role === "business" ? "enquiry" : undefined;
  return skills.find(item => item.id === preferred) ?? skills[0];
}

export const replyPayload = z.object({
  requestId: z.string().uuid(), operation: replyOperation, consent: z.literal(true),
  promptVersion: z.literal(replyPrompt), app: z.enum(["estio", "substo"]), deviceId: z.string().uuid(),
  configVersion: positiveVersion, profileVersion: z.number().int().nonnegative(), rulesVersion: z.number().int().nonnegative(),
  routingVersion: z.number().int().nonnegative(), profile, sampleId: z.string().min(1).max(80),
  provider, model: model.nullable(), expiresAt: z.string().datetime({ offset: true }),
}).strict();

const count = z.number().int().min(0).max(1_000_000);
export const replyCompletion = z.object({
  replySetupVersion: z.literal(1), requestId: z.string().uuid(), operation: replyOperation,
  promptVersion: z.literal(replyPrompt), output: z.union([proposal, rehearsal]),
  executionUsage: z.object({ provider, model, funding: z.literal("subscription"), elapsedMs: count,
    inputTokens: count.nullable(), outputTokens: count.nullable(), cachedTokens: count.nullable() }).strict(),
}).strict().refine(value => (value.operation === "style") === ("style" in value.output));
