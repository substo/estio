import {releaseCandidate,releaseRecord} from "./work-release";
import {externalId,launchId} from "./thread-identity";
import {z} from "zod";

export const rootSettlementHeader="x-dearbuild-root-settlement";
export const syncHeader="x-dearbuild-thread-sync";
const uuid=z.string().uuid();
const stamp=z.string().datetime({offset:true});
const title=z.string().min(1).max(320).regex(/^[^\x00-\x1f\x7f]+$/);
const edition=z.enum(["estio","substo"]);
const head=z.string().regex(/^[a-f0-9]{40}$/);
const version=z.string().regex(/^[a-f0-9]{64}$/);

export const inventoryItem=z.object({
  id:externalId, source:z.enum(["external","app"]),title,updated:stamp,settled:z.boolean(),
  state:z.enum(["finished","busy","waiting","protected","failed"]),version
}).strict().refine(i=>i.source==="external" || uuid.safeParse(i.id).success);
export type InventoryItem=z.infer<typeof inventoryItem>;
export const inventory=z.array(inventoryItem).max(100).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
export const appTarget=z.object({id:uuid,thread:launchId,run:z.string().min(1).max(500),task:z.boolean()}).strict();
export type AppTarget=z.infer<typeof appTarget>;
const instruction=z.object({item:inventoryItem,operation:z.enum(["settle","reopen","review-release","queue-release"]),candidate:releaseCandidate.optional(),replacement:head.optional(),
  independent:uuid.optional(),target:appTarget.optional(),revision:uuid}).strict();
const cursor=z.number().int().min(0).max(2147483647);
export const historyPage=z.object({
  cursor, next:cursor.nullable(), scanned:z.number().int().min(0).max(100),
  roots:z.array(z.object({id:externalId,updated:stamp}).strict()).max(100),
  // Non-settled roots are refresh hints only. They cannot create a tracked record.
  reopened:z.array(z.object({id:externalId,updated:stamp}).strict()).max(100).optional()
}).strict().refine(p=>p.roots.length+(p.reopened?.length??0)<=p.scanned && (p.next===null || p.next>p.cursor)
  && new Set(p.roots.map(t=>t.id)).size===p.roots.length);
export const syncJob=z.object({sync:uuid,apps:z.array(appTarget).max(30),tracked:z.array(externalId).max(50),
  instruction:instruction.nullable(),backfill:cursor.optional()}).strict();
export type SyncJob=z.infer<typeof syncJob>;
export const syncCheck=z.object({action:z.literal("sync-check"),sync:uuid}).strict();
export const syncResult=z.object({action:z.literal("sync-result"),sync:uuid,items:inventory.nullable(),release:releaseCandidate.optional(),verified:z.boolean(),backfill:historyPage.optional()}).strict();
export const syncRequest=z.object({action:z.literal("threads"),command:z.discriminatedUnion("kind",[
  z.object({kind:z.literal("read")}).strict(),
  z.object({kind:z.literal("scan"),focus:externalId.optional()}).strict(),
  z.object({kind:z.enum(["backfill","launch-analysis"]),enabled:z.boolean(),revision:uuid}).strict(),
  z.object({kind:z.literal("settle-launch"),id:launchId,version,revision:uuid,threadRevision:uuid}).strict(),
  z.object({kind:z.literal("review-release"),id:externalId,version,revision:uuid,threadRevision:uuid}).strict(),
  z.object({kind:z.literal("queue-release"),id:externalId,version,revision:uuid,threadRevision:uuid,
    approval:version,head,confirmed:z.literal(true)}).strict(),
  z.object({kind:z.literal("finish"),id:externalId,version,revision:uuid,threadRevision:uuid,background:z.boolean()}).strict(),
  z.object({kind:z.enum(["settle","reopen"]),id:uuid,version,revision:uuid,replacement:head.optional()}).strict()
])}).strict();
export type SyncCommand=z.infer<typeof syncRequest>["command"];
export const syncView=z.object({
  releases:z.array(releaseRecord).max(50).optional(),
  launchAnalysis:z.boolean().nullable().optional(),
  backfill:z.object({enabled:z.boolean(),complete:z.boolean(),scanned:z.number().int().nonnegative(),
    imported:z.number().int().nonnegative(),pending:z.number().int().nonnegative(),failed:z.number().int().nonnegative()}).strict().optional(),
  revision:uuid, pending:z.boolean(), checked:stamp.nullable(),result:z.enum(["verified","review","unavailable"]).nullable(),
  items:inventory,apps:z.array(z.object({id:uuid,app:edition,title,kind:z.enum(["ask","task","closed","uncertain"]),
    releaseTurn:uuid.optional(),published:head.optional(),replacement:head.optional()}).strict()).max(30)
}).strict();
export type SyncView=z.infer<typeof syncView>;
