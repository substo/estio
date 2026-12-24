import {z} from "zod";

export const syncHeader="x-dearbuild-thread-sync";
const uuid=z.string().uuid();
const stamp=z.string().datetime({offset:true});
const title=z.string().min(1).max(160).regex(/^[^\x00-\x1f\x7f]+$/);
const edition=z.enum(["estio","substo"]);
const head=z.string().regex(/^[a-f0-9]{40}$/);
const version=z.string().regex(/^[a-f0-9]{64}$/);
const remote=z.string().regex(/^mcp:launch:[a-f0-9]{64}$/);
export const inventoryItem=z.object({
  id:uuid, source:z.enum(["external","app"]),title,updated:stamp,settled:z.boolean(),
  state:z.enum(["finished","busy","waiting","protected","failed"]),version
}).strict();
export type InventoryItem=z.infer<typeof inventoryItem>;
export const inventory=z.array(inventoryItem).max(100).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
export const appTarget=z.object({id:uuid,thread:remote,run:z.string().min(1).max(500),task:z.boolean()}).strict();
export type AppTarget=z.infer<typeof appTarget>;
const instruction=z.object({item:inventoryItem,operation:z.enum(["settle","reopen"]),replacement:head.optional(),
  target:appTarget.optional(),revision:uuid}).strict();
export const syncJob=z.object({sync:uuid,apps:z.array(appTarget).max(30),tracked:z.array(uuid).max(50),
  instruction:instruction.nullable()}).strict();
export type SyncJob=z.infer<typeof syncJob>;
export const syncCheck=z.object({action:z.literal("sync-check"),sync:uuid}).strict();
export const syncResult=z.object({action:z.literal("sync-result"),sync:uuid,items:inventory.nullable(),verified:z.boolean()}).strict();
export const syncRequest=z.object({action:z.literal("threads"),command:z.discriminatedUnion("kind",[
  z.object({kind:z.enum(["read","scan"])}).strict(),
  z.object({kind:z.enum(["settle","reopen"]),id:uuid,version,revision:uuid,replacement:head.optional()}).strict()
])}).strict();
export type SyncCommand=z.infer<typeof syncRequest>["command"];
export const syncView=z.object({
  revision:uuid, pending:z.boolean(), checked:stamp.nullable(),result:z.enum(["verified","review","unavailable"]).nullable(),
  items:inventory,apps:z.array(z.object({id:uuid,app:edition,title,kind:z.enum(["ask","task","closed","uncertain"]),
    published:head.optional(),replacement:head.optional()}).strict()).max(30)
}).strict();
export type SyncView=z.infer<typeof syncView>;
