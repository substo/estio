import {syncCheck,syncResult} from "./thread-sync";
import { trackResult } from "./tracked-threads";
import { inquiryOffer } from "./chat-inquiry";
import { z } from "zod";
import { delegation, route, workflow, revision, report } from "./chat-task";
import { chatAnswer, chatModel, settlementHold } from "./owner-chat-api";

const uuid = z.string().uuid();
const remote = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const activeRun = z.object({thread:remote,run:remote}).strict();
const ticket = { id: uuid, claim: uuid };
export const settlementTicket=z.object({conversation:uuid,id:uuid,claim:uuid}).strict();
export const settlementJob=settlementTicket.extend({
  thread:remote,run:remote,model:chatModel,count:z.number().int().positive().max(50),
  access:z.enum(["approval-required","full-access"]), stopped:z.boolean(),
  children:z.array(uuid).max(50),
}).strict();
export const reopenJob=settlementJob.extend({reopen:z.literal(true),stopped:z.literal(false)});
export type SettlementJob=z.infer<typeof settlementJob>;
export const chatRelayRequest = z.discriminatedUnion("action", [
  trackResult,syncCheck,syncResult,
  z.object({ action: z.literal("poll"), settleTasks:z.literal(true).optional(), astraInput: z.literal(true).optional(), modelCheck: z.literal(true).optional(), subagents: z.literal(true).optional(), planner: z.literal(true).optional(), taskProtocol: z.literal(2).optional(), routes: z.array(route).max(6).optional(), models: z.array(chatModel).min(1).max(16) }).strict(),
  z.object({action:z.literal("settle-next"),allowReopen:z.literal(true).optional()}).strict(),
  settlementTicket.extend({action:z.literal("reopen-check")}).strict(),
  settlementTicket.extend({action:z.literal("reopen-result"),open:z.boolean()}).strict(),
  settlementTicket.extend({action:z.literal("settle-check")}).strict(),
  settlementTicket.extend({action:z.literal("settle-result"),settled:z.boolean(),hold:settlementHold.optional()}).strict(),
  z.object({ action: z.literal("resume"), ...ticket, thread: remote, run: remote.optional() }).strict(),
  z.object({ action: z.literal("check-finish"), ...ticket, ...activeRun.shape }).strict(),
  z.object({ action: z.literal("check-model"), ...ticket, ...activeRun.shape }).strict(),
  z.object({ action: z.literal("release"), ...ticket, thread: remote, directOnly: z.literal(true).optional() }).strict(),
  z.object({ action: z.literal("finish"), receiptOnly: z.literal(true).optional(),
    completion: z.object({ head: revision, result: report, executedModel:chatModel.optional(), delegation:delegation.optional() }).strict().optional(),
    ...ticket, thread: remote, run: remote, answer: chatAnswer }).strict(),
  z.object({ action: z.literal("heartbeat"), active:activeRun.optional(), waiting: z.boolean().optional(), inquiry: inquiryOffer.optional(), ...ticket }).strict(),
  z.object({ action: z.literal("stop"), settledPrior:activeRun.extend({access:z.enum(["full-access","approval-required"])}).optional(), interrupted:activeRun.optional(), ...ticket }).strict(),
]);
export type RelayRequest = z.infer<typeof chatRelayRequest>;
export const receiptCheck = z.object({receipt:z.enum(["ready","wait","denied"])}).strict();
// Separate from RelayRequest so the polling loop never sends a readiness
// request in place of a claim, heartbeat, or acknowledgement.
export const preflightRequest = z.object({
  action: z.literal("preflight"), astraInput: z.literal(true).optional(), taskProtocol: z.literal(2), planner: z.literal(true), modelCheck: z.literal(true).optional(),
  lateReceipt: z.literal(true).optional(), completedRead: z.literal(true).optional(),
  models: z.array(chatModel).min(1).max(16), routes: z.array(route).min(1).max(6),
}).strict();
export type PreflightRequest = z.infer<typeof preflightRequest>;
export const relayHttpRequest = z.union([chatRelayRequest, preflightRequest]);
export const buildId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const count = z.number().int().nonnegative();
export const preflightResult = z.object({
  buildId: buildId.nullable(), taskProtocol: z.literal(2), supportsAskInput: z.literal(true), modelCheck: z.literal(true).optional(),
  lateReceipt: z.literal(true).optional(), completedRead: z.literal(true).optional(),
  taskEvidenceVersion: z.literal(2),
  models: z.array(chatModel).max(16), routes: z.array(route).max(6),
  queued: count, sending: count, expired: count,
}).strict();
export const chatAssignment = z.object({
  ...ticket, workflow: workflow.optional(), conversation: uuid, model: chatModel,
  prior: z.object({ thread: remote, run: remote }).strict().nullable(),
}).strict();
export type Assignment = z.infer<typeof chatAssignment>;
export const chatPrompt = z.object({ prompt: z.string().min(1).max(24000) }).strict();
