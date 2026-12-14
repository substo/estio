import { z } from "zod";

export const editorialRuleLimit = 4;
export const editorialInstructionLimit = 180;

export const editorialInstruction = z.string().trim()
  .refine(text => text.length > 0 && Array.from(text).length <= editorialInstructionLimit && !/[\p{Cc}]/u.test(text));

const pattern = z.enum(["concise", "check_add", "check_revise", "check_merge", "check_link", "check_confirm"]);
const evidence = z.tuple([z.string().uuid(), z.string().uuid()]);
const existingRule = { id: z.string().uuid(), version: z.number().int().positive() };
export const editorialCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), id: z.string().uuid(), instruction: editorialInstruction }).strict(),
  z.object({ action: z.literal("confirm"), pattern, evidence, instruction: editorialInstruction }).strict(),
  z.object({ action: z.literal("edit"), ...existingRule, instruction: editorialInstruction }).strict(),
  z.object({ action: z.literal("forget"), ...existingRule }).strict(),
  z.object({ action: z.literal("dismiss"), pattern, evidence }).strict(),
]);

export type EditorialCommand = z.infer<typeof editorialCommand>;
export type EditorialMemory = {
  suggestions: { pattern: z.infer<typeof pattern>; count: number; evidence: z.infer<typeof evidence>; receipts: string[]; instruction: string }[];
  rules: { id: string; version: number; instruction: string; pattern: z.infer<typeof pattern> | null; active: boolean; receipts: string[] }[];
  observations: { change_id: string; receipt: string; signal: "edit" | "skip" | "undo"; at: string; active: boolean }[];
};
