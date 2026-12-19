import { z } from "zod";
import { fresh, minute } from "./report";

// The Mac alone holds the project, thread and run identifiers.
export const stages = {
  idle: "No outstanding assignment",
  limited: "Waiting for the rate limit",
  blocked: "Thread unavailable or busy",
  capacity: "Waiting for eligible subscription capacity",
  deferred: "No child started · retry pending",
  queued: "T3 accepted the assignment",
  running: "Orchestrator running",
  reported: "Research report received",
  updated: "Incident update received",
  reused: "Previous research linked",
  failed: "Run failed or interrupted",
  uncertain: "Submission uncertain · check T3 before retrying",
  unconfirmed: "Report unconfirmed · check T3",
  unavailable: "Mac could not check T3",
  missing: "No fresh incident packet",
  disabled: "No verified thread binding",
} as const;
const time = z.number().int().positive().max(8640000000000000);
export const agentReceipt = z
  .object({
    at: time,
    stage: z.enum(Object.keys(stages) as [keyof typeof stages, ...(keyof typeof stages)[]]),
    incident: time.optional(),
    accepted: time.optional(),
    started: time.optional(),
    completed: time.optional(),
    lastReport: time.optional(),
  })
  .strict();
export type AgentReceipt = z.infer<typeof agentReceipt>;
export function agentStatus(raw: unknown, heartbeat: number, now: number) {
  const result = agentReceipt.safeParse(raw);
  if (!result.success || !fresh(heartbeat, now, 30 * minute) || !fresh(result.data.at, heartbeat, 3 * minute))
    return null;
  const r = result.data;
  if ([r.incident, r.accepted, r.started, r.completed, r.lastReport].some((t) => t && t > heartbeat)) return null;
  return r;
}
