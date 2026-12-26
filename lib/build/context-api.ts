import {z} from "zod";

import {withhold} from "./briefing-safety";

export const contextTopic=z.object({app:z.enum(["estio","substo"]),topic:z.string().min(3).max(256)
  .refine(value=>value.trim().length>=3 && !/[\u0000-\u001f]/u.test(value) && !withhold(value))}).strict();
export const contextUrl="https://estio.co/api/build/context";
export const contextKeyPrefix="dbctx_";
export const readerHeader="x-dearbuild-mac-reader";
export const digest=z.string().regex(/^[0-9a-f]{64}$/);
export const contextAction=z.object({
  action:z.literal("project-context"),
  command:z.discriminatedUnion("kind",[
    z.object({kind:z.literal("status")}).strict(),
    z.object({kind:z.literal("preview"),revision:digest,input:contextTopic}).strict(),
    z.object({kind:z.literal("enable"),revision:digest,digest}).strict(),
    z.object({kind:z.literal("pair-mac"),revision:digest}).strict(),
    z.object({kind:z.literal("revoke"),revision:digest}).strict(),
  ])
}).strict();
export const contextView=z.object({revision:digest,expires:z.string().datetime().nullable(),mac:z.enum(["available","paired"]).optional()}).strict();
export const contextPreview=contextView.extend({
  expires:z.string().datetime(),
  preview:contextTopic.extend({text:z.string().min(1),subject:z.string().nullable(),hasHistory:z.boolean()}).strict(),
});
export type ContextCommand=z.infer<typeof contextAction>["command"];
