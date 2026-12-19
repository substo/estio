import { z } from "zod";
import { talkSubject } from "./talk-subject";

export const briefingLimits = Object.freeze({ questionCodeUnits: 512, evidenceBytes: 8192 } as const);

// Keep the exact question, including whitespace. Never select from a shortened draft.
export const briefingQuery = talkSubject.pick({ app: true }).extend({
  question: z.string().max(briefingLimits.questionCodeUnits).refine(s => !!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s)),
  selection: talkSubject.optional(),
}).strict();
