import {z} from "zod";

export const launchId=z.string().regex(/^mcp:launch:[a-f0-9]{64}$/);
export const externalId=z.union([z.string().uuid().regex(/^[0-9a-f-]+$/),launchId]);
export const rootHeader="x-dearbuild-roots";
export function workLink(id:string){return "#!work/"+externalId.parse(id);}
export function parseThreadLink(input:string) {
  const raw=/^\[.*\]\(((?:t3-thread|https):\/\/[^()]+)\)$/.exec(input)?.[1] ?? input;
  const canonical=raw.replace(/^https:\/\/app\.t3\.codes\/threads\//, "t3-thread://v2/")
    // T3 desktop and MCP web links encode both launch separators. Only
    // normalize that exact segment. Never decode paths, queries or fragments.
    .replace(/\/mcp%3[aA]launch%3[aA]([a-f0-9]{64})$/, "/mcp:launch:$1");
  const match=/^t3-thread:\/\/v2\/([a-f0-9-]+)\/([a-z0-9:-]+)$/.exec(canonical);
  if (!match || !z.string().uuid().safeParse(match[1]).success || !externalId.safeParse(match[2]).success) return;
  return {environment:match[1],threadId:match[2]};
}

// A launch ID also identifies app-owned chats. A matching shape alone
// never establishes ownership. The server checks its complete chat ledger.
export function externalRoot(t:Record<string,unknown>,id:string) {
  if(t.threadId!==id || t.parentThreadId!==null || t.readOnly || t.archived ||
     t.relationshipToParent!=null || t.delegatedFrom!=null || typeof t.link!=="string") return;
  const link=parseThreadLink(t.link);
  if(link?.threadId!==id) return;
  if(launchId.safeParse(id).success){
    if(t.createdBy!=="agent" || t.creationSource!=="mcp" ||
       /^DearBuild(?: task)? · [0-9a-f]{8}$/.test(String(t.title)) ||
       String(t.branch).startsWith("t3/dearbuild-")) return;
  } else if(t.createdBy!=="user") return;
  return link;
}

// An owner-authored navigation hint only. Never infer delivery, permission or ownership.
const referencePrefix = "Related T3 thread ID for reference only: ";
const referenceSuffix = ". Review the current code before proposing changes. Do not send messages to that thread.";

export function followUpReference(id:string) {
  return referencePrefix + externalId.parse(id) + referenceSuffix;
}

export function followUpSource(turn?: {workflow?: {stage:string; automatic?:boolean} | null; question:string}) {
  if (turn?.workflow?.stage!=="plan" || turn.workflow.automatic) return;
  return referencedThread(turn.question);
}

export function referencedThread(question:string) {
  const [reference,...other] = question.split(/\r?\n/).filter(line=>line.startsWith(referencePrefix));
  if (!other.length && reference?.endsWith(referenceSuffix)) {
    return externalId.safeParse(reference.slice(referencePrefix.length,-referenceSuffix.length)).data;
  }
}
