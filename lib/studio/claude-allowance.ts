import { z } from "zod";

export const claudeAllowanceWindows = ["session", "daily", "weekly", "sonnet", "opus"] as const;
export type ClaudeAllowanceWindow = typeof claudeAllowanceWindows[number];

export const claudeAllowanceSchema = z.object({
  at: z.string().datetime(),
  windows: z.array(z.object({
    kind: z.enum(claudeAllowanceWindows),
    remaining: z.number().min(0).max(100),
    resetsAt: z.string().datetime().optional(),
  }).strict()).min(1).max(claudeAllowanceWindows.length),
}).strict();

export type ClaudeAllowance = z.infer<typeof claudeAllowanceSchema>;
