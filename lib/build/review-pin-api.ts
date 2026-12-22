import { z } from "zod";
import { readReviewNoteRequest } from "./review-history-api";
import { isPlacementKey, type LibraryPinPlacement } from "./library-pin-resolution";

const eventId = readReviewNoteRequest.shape.eventId;
const revision = z.number().int().positive().max(2147483647);
const target = z.custom<LibraryPinPlacement["key"]>(isPlacementKey).nullable();
const read = z.object({ action: z.literal("read-pin"), eventId, before: revision.optional() }).strict();
const write = z.object({
  action: z.literal("correct-pin"), eventId, expectedRevision: z.number().int().min(0).max(2147483646),
  changeId: z.string().uuid().regex(/^[a-f0-9-]+$/), target, controlVersion: z.literal(1),
}).strict();
export const pinCommand = z.discriminatedUnion("action", [read, write]);
export type PinCommand = z.infer<typeof pinCommand>;
export type PinWrite = z.infer<typeof write>;
export const pinPageSize = 20;
export const pinRow = z.object({
  revision, target, controlVersion: z.literal(1), recordedAt: z.string().datetime({precision:3}),
}).strict().refine(row => row.revision !== 1 || row.target !== null);
export type PinRow = z.infer<typeof pinRow>;
export function matchesCorrection(row: PinRow, cmd: PinWrite) {
  return row.revision === cmd.expectedRevision + 1 && row.target === cmd.target && row.controlVersion === cmd.controlVersion;
}

export function pinResponseFor(cmd: PinCommand) {
  return z.object({
    eventId: z.literal(cmd.eventId), history: z.array(pinRow).max(pinPageSize), receipt: pinRow.optional(),
  }).strict().refine(({history,receipt}) => {
    const top = history[0]?.revision ?? 0;
    if (history.length !== Math.min(pinPageSize, top) || history.some((row,i) => row.revision !== top-i)) return false;
    if (cmd.action === "read-pin") return !receipt && (cmd.before === undefined || top === cmd.before-1);
    if (!receipt || !matchesCorrection(receipt,cmd) || receipt.revision > top) return false;
    const listed = history[top-receipt.revision];
    return !listed || (listed.target === receipt.target && listed.recordedAt === receipt.recordedAt);
  });
}
export type PinResponse = z.infer<ReturnType<typeof pinResponseFor>>;
