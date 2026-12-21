import { inquiryOffer } from "./chat-inquiry";
import { z } from "zod";
import { delegation, route, workflow, revision, report } from "./chat-task";
import { chatAnswer, chatModel } from "./owner-chat-api";

const uuid = z.string().uuid();
const remote = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const ticket = { id: uuid, claim: uuid };
export const chatRelayRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("poll"), planner: z.literal(true).optional(), taskProtocol: z.literal(2).optional(), routes: z.array(route).max(6).optional(), models: z.array(chatModel).min(1).max(16) }).strict(),
  z.object({ action: z.literal("resume"), ...ticket, thread: remote }).strict(),
  z.object({ action: z.literal("release"), ...ticket, thread: remote }).strict(),
  z.object({ action: z.literal("finish"), completion: z.object({ head: revision, result: report, delegation:delegation.optional() }).strict().optional(), ...ticket, thread: remote, run: remote, answer: chatAnswer }).strict(),
  z.object({ action: z.literal("heartbeat"), waiting: z.boolean().optional(), inquiry: inquiryOffer.optional(), ...ticket }).strict(),
  z.object({ action: z.literal("stop"), ...ticket }).strict(),
]);
export type RelayRequest = z.infer<typeof chatRelayRequest>;
export const chatAssignment = z.object({
  ...ticket, workflow: workflow.optional(), conversation: uuid, model: chatModel,
  prior: z.object({ thread: remote, run: remote }).strict().nullable(),
}).strict();
export type Assignment = z.infer<typeof chatAssignment>;
export const chatPrompt = z.object({ prompt: z.string().min(1).max(24000) }).strict();
