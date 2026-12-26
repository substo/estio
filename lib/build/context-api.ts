import {z} from "zod";

export const contextUrl="https://estio.co/api/build/context";
export const contextKeyPrefix="dbctx_";
const digest=z.string().regex(/^[0-9a-f]{64}$/);
export const contextAction=z.object({
  action:z.literal("project-context"),
  command:z.discriminatedUnion("kind",[
    z.object({kind:z.literal("status")}).strict(),
    z.object({kind:z.literal("enable"),revision:digest,digest}).strict(),
    z.object({kind:z.literal("revoke"),revision:digest}).strict(),
  ])
}).strict();
export const contextView=z.object({revision:digest,expires:z.string().datetime().nullable()}).strict();
export type ContextCommand=z.infer<typeof contextAction>["command"];
