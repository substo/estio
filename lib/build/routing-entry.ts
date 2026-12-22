import "server-only";
import {randomUUID} from "node:crypto";
import {routingQueue,type QueuePolicy} from "./routing-queue";
import { planningReview } from "./routing-plan";
import { readOwnerRequest } from "./owner-request";
import { ownerRoutingEnabled } from "./owner-filing-access";
import { BuildForbidden,ownerMode } from "./project-access";
import { withRoutingOwnerRequest } from "./review-note-history";
import { observeRoutingPreview } from "./routing-audit-observation";
import { routingCommand, routingHeader, routingResponse, type RoutingCommand } from "./routing-clarification-api";
import { conditionalDestination, type ConditionalReceiver, type TransactionalReceiver, type RoutingArchive } from "./routing-destination";
import { reviewHandoff } from "./routing-handoff";
import { recoverRoutingReceipt } from "./routing-inbox";
import type { ClarificationReaders } from "./routing-outcome-choice";

type Pending = { view:ReturnType<typeof reviewHandoff>; authority:string; expires:number; tokens:string[]; reservation?:string };
export type RoutingEnrollment = {
  readers: ClarificationReaders;
  planning?: (eventId:string)=>unknown;
  queue?: QueuePolicy;
  receiver: ConditionalReceiver | TransactionalReceiver;
  archive: RoutingArchive;
};

// The capability is supplied by an enrolled server host, never by a browser
// header, environment flag alone, or the ordinary T3 chat relay.
export function createRoutingEntry(enrollment:RoutingEnrollment) {
  return buildRoutingEntry(enrollment);
}
function buildRoutingEntry(enrollment: RoutingEnrollment, native?: TransactionalReceiver, current?:()=>boolean) {
  const destination = conditionalDestination(enrollment.receiver);
  const queue=enrollment.queue && native && current ?
    routingQueue(native,enrollment.queue,enrollment.readers,destination,current) : undefined;
  const pending = new Map<string,Pending>();
  function consume(item:Pending) {
    for (const token of item.tokens) pending.delete(token);
  }
  function keep(view:Pending["view"],authority:string,tokens:string[],reservation?:string) {
    const item = {view,authority,tokens,reservation,expires:Date.now()+60_000};
    if (pending.size+tokens.length>512) throw new Error("Too many open comparisons");
    for (const token of tokens) pending.set(token,item);
  }
  const plans=enrollment.planning ? planningReview({
    planning: enrollment.planning,
    coverage: id=>enrollment.readers.coverage(id),
    history: id=>enrollment.readers.history(id),
  }) : undefined;
  const handle = async (request:Request) => withRoutingOwnerRequest(request,async owner=>{
    if (request.headers.get(routingHeader)!=="v1") throw new BuildForbidden();
    let command:RoutingCommand;
    try { command = await readOwnerRequest(request,routingCommand); }
    catch {
      await owner.run(null,false,async()=>null);
      return {invalid:true} as const;
    }
    const {entry,authority} = owner;
    await owner.run(null,false,async()=>null);
    const now=Date.now();
    for (const item of pending.values()) if (item.expires<=now) consume(item);
    async function apply(c:RoutingCommand) {
      if (c.operation==="recover") return recoverRoutingReceipt(request,c.eventId,enrollment.archive);
      const {input}=c;
      if (c.operation==="find-plan") return plans ? plans.lookup(owner,input) : null;
      if (c.operation==="cancel-wait") return (await queue?.status(owner,input,c.id)) ?? "changed";
      if (c.operation==="compare") {
        const waiting=await queue?.status(owner,input);
        if(waiting) return waiting;
        const plan=await plans?.offer(owner,input);
        if (plan) return plan;
        const view=reviewHandoff(enrollment.readers,destination,queue?.pending);
        const shown=await view.compare(input,entry);
        if (shown && typeof shown!=="string" && shown.advice==="outcome") {
          keep(view,authority,shown.choices.map(row=>row.choice));
        }
        return shown;
      }
      const token=c.operation==="choose"?c.answer.choice:c.operation==="defer"?c.answer.reservation:c.answer.confirmation;
      const item=pending.get(token);
      if (!item || item.authority!==authority) return "changed";
      consume(item);
      if(c.operation==="defer") {
        if(!queue || token!==item.reservation) return "changed";
        // Repeat the full comparison using the stored recheck, never an ID
        // or a purpose supplied by the browser. Idle needs a fresh review.
        const fresh=await item.view.choose(input,entry,{choice:item.tokens[0]});
        if(!fresh || typeof fresh==="string" || fresh.advice!=="wait" || !fresh.recheck) return "changed";
        const selected=item.view.waiting(fresh.recheck);
        if(!selected || item.expires<=Date.now()) return "changed";
        return (await queue.defer(owner,input,selected)) ?? "held";
      }
      if(token===item.reservation) return "changed";
      if (c.operation==="confirm") return item.view.confirm(input,entry,c.answer);
      const result=await item.view.choose(input,entry,c.answer);
      if (result && typeof result!=="string") {
        if ("confirmation" in result) keep(item.view,authority,[result.confirmation]);
        if (result.advice==="wait" && result.recheck) {
          if(queue && ownerMode()==="lookup"){
            const reservation=randomUUID();
            keep(item.view,authority,[result.recheck,reservation],reservation);
            return {...result,reservation};
          }
          keep(item.view,authority,[result.recheck]);
        }
      }
      return result;
    }
    const result=routingResponse.parse(await apply(command));
    await owner.run(null,false,async()=>null);
    if ((command.operation==="compare" || command.operation==="choose") && result && typeof result==="object" && "advice" in result)
      observeRoutingPreview(entry,command.input,result.advice);
    return {result} as const;
  });
  return Object.assign(handle,{plans,queue});
}

type Handler=ReturnType<typeof createRoutingEntry>;
const registry=globalThis as typeof globalThis & { dearbuildRoutingEntry?:Handler };
export function registerRoutingDestination(enrollment:RoutingEnrollment) {
  if (registry.dearbuildRoutingEntry) throw new Error("Routing destination already registered");
  const receiver=enrollment.receiver;
  const check=()=>{ if (routingEntry()!==handler) throw new BuildForbidden(); };
  const shared={
    receiptKey:receiver.receiptKey,
    authorize: (scope:Parameters<ConditionalReceiver["authorize"]>[0]) =>
      routingEntry()===handler ? receiver.authorize(scope) : Promise.resolve(null),
  };
  const guarded:TransactionalReceiver | ConditionalReceiver="append" in receiver ? {
    ...shared,
    append:async(tx,scope,packet)=>{
      check();
      await receiver.append(tx,scope,packet);
      check();
    },
  } : {
    ...shared,
    compareAndAccept:packet=>{
      check();
      return receiver.compareAndAccept(packet);
    },
  };
  if(enrollment.queue && !("append" in receiver)) throw new Error("Deferred references require native transactions");
  const handler:Handler=buildRoutingEntry({...enrollment,receiver:guarded},
    "append" in receiver ? receiver : undefined,()=>routingEntry()===handler);
  registry.dearbuildRoutingEntry=handler;
  let draining=false;
  const timer=handler.queue && setInterval(async()=>{
    if(draining || !handler.queue || routingEntry()!==handler) return;
    draining=true;
    try { await handler.queue.drain(); }
    catch { console.warn("DearBuild discussion queue unavailable"); }
    finally { draining=false; }
  },15000).unref();
  return ()=>{
    if(timer) clearInterval(timer);
    if (registry.dearbuildRoutingEntry===handler) delete registry.dearbuildRoutingEntry;
  };
}

export function routingEntry() {
  return ownerRoutingEnabled() ? registry.dearbuildRoutingEntry : undefined;
}
