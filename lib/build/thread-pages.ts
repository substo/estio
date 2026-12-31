import {z} from "zod";
const position=z.number().int().min(-1).max(2147483647);
export const archiveTicket=z.object({
  generation:z.string().uuid(),cursor:position,environment:z.string().uuid(),
  updated:z.string().datetime({offset:true}),runs:z.number().int().nonnegative()
}).strict();
export const archivePage=z.object({
  messages:z.array(z.object({position:position,role:z.enum(["owner","assistant","agent","system"]),
    text:z.string().max(120000),at:z.string().datetime({offset:true}).nullable()}).strict()).max(50),
  next:position.nullable(),omitted:z.number().int().nonnegative()
}).strict();
export const workLinks=z.object({
  commit:z.string().regex(/^[0-9a-f]{40}$/),
  rules:z.array(z.object({subjectId:z.string().regex(/^[a-zA-Z0-9._:-]{1,120}$/),
    recordId:z.string().regex(/^[a-zA-Z0-9._:-]{1,120}$/),revision:z.number().int().positive()}).strict()).max(8)
}).strict();
export const threadDetail=z.object({
  state:z.enum(["pending","failed","complete","none"]),updated:z.string().nullable(),
  page:archivePage.nullable(),count:z.number(),omitted:z.number(),
  links:z.object({commit:z.string(),publication:z.object({revision:z.string(),included:z.string(),at:z.string()}).nullable(),
    rules:z.array(z.object({subjectId:z.string(),name:z.string(),revision:z.number(),text:z.string()})),missing:z.number()}).nullable()
});
export type ArchiveTicket=z.infer<typeof archiveTicket>;
export type ArchivePage=z.infer<typeof archivePage>;
