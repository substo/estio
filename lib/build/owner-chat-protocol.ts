import { z } from "zod";
import { chatAnswer, chatModel } from "./owner-chat-api";

const uuid = z.string().uuid();
const remote = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const ticket = { id: uuid, claim: uuid };
export const chatRelayRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("poll"), models: z.array(chatModel).min(1).max(16) }).strict(),
  z.object({ action: z.literal("release"), ...ticket, thread: remote }).strict(),
  z.object({ action: z.literal("finish"), ...ticket, thread: remote, run: remote, answer: chatAnswer }).strict(),
  z.object({ action: z.literal("stop"), ...ticket }).strict(),
]);
export type RelayRequest = z.infer<typeof chatRelayRequest>;
export const chatAssignment = z.object({
  ...ticket, conversation: uuid, model: chatModel,
  prior: z.object({ thread: remote, run: remote }).strict().nullable(),
}).strict();
export type Assignment = z.infer<typeof chatAssignment>;
export const chatPrompt = z.object({ prompt: z.string().min(1).max(24000) }).strict();
