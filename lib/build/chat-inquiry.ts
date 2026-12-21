import { z } from "zod";

// Browser and server share only ordered display text and choice positions.
// Thread, run, provider question IDs and option values stay on the Mac.
const text = (max: number) => z.string().max(max).refine(s =>
  !/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(s));
const line = (max: number) => text(max).refine(s => !!s.trim());
export const inquiryRef = z.string().regex(/^[a-f0-9]{64}$/);
export const inquiryFields = z.array(z.object({
  title: text(120), question: line(1200), multiple: z.boolean(), custom: z.boolean(),
  options: z.array(z.object({ label: line(200), description: text(400) }).strict()).max(8),
}).strict().refine(q => (q.custom || q.options.length > 0) &&
  new Set(q.options.map(o => o.label.trim().normalize())).size === q.options.length)).min(1).max(5);
export const inquiryOffer = z.object({ ref: inquiryRef, fields: inquiryFields }).strict();
export const inquiryView = inquiryOffer.extend({ status: z.enum(["open","queued","released"]) });
export const inquiryAnswers = z.array(z.union([
  line(1000), z.array(z.number().int().min(0).max(7)).min(1).max(8),
])).min(1).max(5);
export type InquiryAnswers = z.infer<typeof inquiryAnswers>;
export type InquiryView = z.infer<typeof inquiryView>;
export function validAnswers(fields: InquiryView["fields"], answers: InquiryAnswers) {
  return answers.length === fields.length && answers.every((answer, i) => {
    const field = fields[i];
    return typeof answer === "string" ? field.custom && !!answer.trim() :
      (field.multiple || answer.length === 1) && new Set(answer).size === answer.length &&
      answer.every(n => n >= 0 && n < field.options.length);
  });
}
