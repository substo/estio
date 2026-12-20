import { z } from "zod";
import { id } from "./contract";

const uuid = z.string().uuid().regex(/^[a-f0-9-]+$/);
const edition = z.enum(["estio", "substo"]);
export const chatModel = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/);
export const chatProduct = z.object({ id, revision: z.number().int().positive().max(2147483647) }).strict();
const prose = (limit: number) => z.string().max(limit).refine(s => !!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s));
const question = prose(8000);
export const chatAnswer = prose(32000);
export const chatRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z.object({ action: z.literal("read"), threadId: uuid }).strict(),
  z.object({
    action: z.literal("send"), threadId: uuid, turnId: uuid, previous: uuid.nullable(),
    question, app: edition, product: chatProduct.nullable(), model: chatModel,
  }).strict(),
]);
export type ChatRequest = z.infer<typeof chatRequest>;
const turn = z.object({
  id: uuid, question, answer: chatAnswer.nullable(), created: z.string().datetime(),
  status: z.enum(["queued", "sending", "answered", "uncertain", "blocked"]),
}).strict().refine(t => (t.status === "answered") === (t.answer !== null));
const summary = z.object({
  id: uuid, title: z.string().min(1).max(200), app: edition, productId: id.nullable(),
  model: chatModel, updated: z.string().datetime(),
}).strict();
export const chatSnapshot = z.object({
  online: z.boolean(), models: z.array(chatModel).max(16), threads: z.array(summary).max(50),
  thread: z.object({ id: uuid, turns: z.array(turn).min(1).max(50) }).strict().nullable(),
}).strict();
export type ChatSnapshot = z.infer<typeof chatSnapshot>;
