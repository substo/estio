import { z } from "zod";
import { talkSubject } from "./talk-subject";

export const briefingLimits = Object.freeze({ questionCodeUnits: 512, evidenceBytes: 8192 } as const);

// Keep the exact question, including whitespace. Never select from a shortened draft.
const question = (limit: number) => z.string().max(limit).refine(s => !!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s));
export const briefingQuery = talkSubject.pick({ app: true }).extend({
  question: question(briefingLimits.questionCodeUnits),
  selection: talkSubject.optional(),
}).strict();

// Only the owner chat handler accepts a full task description. Keep the
// preview, first-question and harness contracts on their original budget.
export const chatBriefingQuery = briefingQuery.extend({
  question: question(8000),
});
