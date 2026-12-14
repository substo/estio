import { z } from "zod";

export const conversationLearningScope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("thread"), ref: z.string().min(1).max(512), topicId: z.string().uuid().optional() }).strict(),
  z.object({ kind: z.literal("topic"), topicId: z.string().uuid(), terms: z.array(z.string().max(500)).min(1).max(12), selectionVersion: z.literal(2).optional() }).strict(),
]);
export type ConversationLearningScope = z.infer<typeof conversationLearningScope>;

export const conversationMatch = z.object({
  ref: z.string().min(1).max(512),
  title: z.string().min(1).max(150),
}).strict();

/** Canonical spacing and quote characters for comparing an owner message with its lookup. */
export const conversationReferenceText = (value: string) => value
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

const stripReferenceQuotes = (value: string) => value.replace(/^["'`]+|["'`]+$/g, "").trim();
export function normalizeConversationReference(value: string) {
  let ref = stripReferenceQuotes(conversationReferenceText(value));
  for (let previous = ""; ref !== previous;) {
    previous = ref;
    ref = stripReferenceQuotes(ref.replace(/^(?:t3 code )?thread(?: called| named)?(?: *: +| +)/i, ""));
  }
  return ref;
}

export const THREAD_EXCHANGES_PER_BATCH = 40;
export const conversationThreadRead = z.object({
  exchanges: z.number().int().nonnegative().safe(),
  subagents: z.number().int().nonnegative().safe(),
  skipped: z.number().int().nonnegative().safe(),
}).strict();
export type ConversationThreadRead = z.infer<typeof conversationThreadRead>;

const stopWords = new Set("this that with from into when what where will about your their have been which does page learn topic project feature".split(" "));
const words = (value: string) => value.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
export function exchangeHead(texts: string[]) {
  return texts.slice(0, 8).map(text => text.length <= 550 ? text : text.slice(0, 350) + " " + text.slice(-200)).join(" ").slice(0, 1600);
}

/** Shared by the Mac selection pass and the staleness display. No file or author metadata is used. */
export function relevantExchange(head: string, terms: string[]) {
  const tokens = words(head);
  const haystack = ` ${tokens.join(" ")} `;
  const present = new Set(tokens);
  return terms.some((term, index) => {
    const phrase = words(term);
    if (!phrase.length) return false;
    const meaningful = [...new Set(phrase.filter(word => word.length > 2 && !stopWords.has(word)))];
    if (phrase.length <= 7 && (phrase.length > 1 || meaningful.length > 0) && haystack.includes(` ${phrase.join(" ")} `)) return true;
    const required = index === 0 ? 2 : 3;
    return meaningful.length >= required && meaningful.filter(word => present.has(word)).length >= Math.max(required, Math.ceil(meaningful.length * 0.6));
  });
}
