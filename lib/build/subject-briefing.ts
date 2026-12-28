import "server-only";
import { type BuildMemoryEvent, Prisma } from "@prisma/client";
import { z } from "zod";
import db from "../db";
import { identityAdditions, nodeSpec, productName } from "./contract";
import { resolveProductIdentity, type ProductSubject } from "./product-identity";
import { confirmedProductSubject } from "./product-identity-store";
import type { ProductMemoryScope } from "./product-memory";
import { ownerMemoryActor, verifyOwnerJournal } from "./product-memory-store";
import { BuildForbidden, projectIdOf, type BuildAdmin } from "./project-access";
import { BuildConflict, checkOperator } from "./store";
import { talkSubject } from "./talk-subject";

const alias = z.string().max(160).pipe(productName);
const priorKey = identityAdditions.shape.priorKeys.element;
const edition = talkSubject.pick({ app: true });
const query = z.union([
  talkSubject.extend({ alias: alias.optional(), priorKey: priorKey.optional() }),
  edition.extend({ alias, priorKey: priorKey.optional() }),
  edition.extend({ priorKey, alias: alias.optional() }),
]);
export type SubjectBriefingQuery = z.input<typeof query>;
type Tx = Prisma.TransactionClient;
type Node = { id: string; spec: unknown; revision: number };
export const maxCandidates = 128;
// At most 255 active decisions can fit here. Each needs a draft and
// acceptance, and at least one original must precede those revisions.
export const maxEvents = 512;
const review = { status: "review", reason: "identity" } as const;
const unavailable = { status: "unavailable", reason: "read-failed" } as const;

// A second selector can veto a match. It must never break a tie, rescue a
// stale selection, or turn a current display name into an approved alias.
async function identify(tx: Tx, projectId: string, input: SubjectBriefingQuery) {
  const { app, alias, priorKey } = input;
  let id = "id" in input ? input.id : undefined;
  if (alias || priorKey) {
    const rows = await tx.$queryRaw<Node[]>`
      SELECT id, spec, revision FROM "BuildNode"
      WHERE "projectId" = ${projectId} AND spec->>'app' IN (${app}, 'both')
        AND spec ? 'productIdentity'
      LIMIT ${maxCandidates + 1}`;
    if (rows.length > maxCandidates) return { status: "unavailable", reason: "identity-limit" } as const;
    let subjects: ProductSubject[];
    try { subjects = rows.map(row => confirmedProductSubject(projectId, row)); }
    catch { return review; }
    const selectors = [...(alias ? [{ name: alias }] : []), ...(priorKey ? [{ key: priorKey }] : [])];
    for (const selector of selectors) {
      const match = resolveProductIdentity({ projectId, app }, subjects, selector);
      if (match.status === "unknown" && !id && selectors.length === 1)
        return { status: "unknown", reason: "no-match" } as const;
      if (match.status !== "matched" || (id && match.id !== id)) return review;
      id = match.id;
    }
  }
  if (!id) return review;
  const rows = await tx.$queryRaw<Node[]>`
    SELECT id, spec, revision FROM "BuildNode"
    WHERE "projectId" = ${projectId} AND id = ${id} AND spec->>'app' IN (${app}, 'both')
    LIMIT 2 FOR SHARE`;
  if (rows.length !== 1 || ("revision" in input && rows[0].revision !== input.revision)) return review;
  const row = rows[0];
  if (!talkSubject.safeParse({ id, app, revision: row.revision }).success) return review;
  let subject: ProductSubject;
  try { subject = confirmedProductSubject(projectId, row); }
  catch { return review; }
  return { status: "matched", subject, row, selection: { id, app, revision: row.revision } } as const;
}

async function section(tx: Tx, subject: ProductSubject, subjectId: string, app: ProductMemoryScope["app"]) {
  const where = { projectId: subject.projectId, subjectId, app };
  const rows: BuildMemoryEvent[] = [];
  const pageSize = 256;
  // Keep the entire journal in this snapshot. Verify the contiguous positions
  // together, including sources and decisions on opposite sides of a page.
  for (;;) {
    const page = await tx.buildMemoryEvent.findMany({
      where, orderBy: { position: "asc" }, skip: rows.length, take: pageSize + 1,
    });
    rows.push(...page.slice(0, pageSize));
    if (page.length <= pageSize) break;
    if (rows.length >= maxEvents) return null;
  }
  return briefingSection(where,verifyOwnerJournal({ ...where, subjects: [subject] }, rows));
}

type Citation = Omit<ProductMemoryScope,"subjects"> & {recordId:string;revision:number};
type Unit = {
  kind:"decision"|"goal"; text:string; reason:string; citation:Citation;
  feedback:{text:string;citation:Citation};
};

// Project one verified journal, optionally replacing one acceptance for a
// read-only owner preview. Do not change the stored order or the input arrays.
export function briefingSection(where:Omit<ProductMemoryScope,"subjects">,
  {current,revisions}:ReturnType<typeof verifyOwnerJournal>, preview?:Unit) {
  const originals = new Map(revisions.filter(r => r.kind === "feedback").map(r => [r.recordId, r]));
  const units:Unit[]=[];
  for (const r of current) {
    if (r.evidence.kind !== "memory" || (r.kind !== "goal" && r.kind !== "decision"))
      throw new BuildConflict("Unsupported memory");
    const note = originals.get(r.evidence.recordId);
    if (!note || note.revision !== r.evidence.revision) throw new BuildConflict("Missing original feedback");
    if (r.recordId===preview?.citation.recordId) continue;
    units.push({
      kind: r.kind, text: r.text, reason: r.event.change.reason,
      citation: { ...where, recordId: r.recordId, revision: r.revision },
      feedback: { text: note.text, citation: { ...where, recordId: note.recordId, revision: note.revision } },
    });
  }
  if (preview) units.push(preview);
  const accepted:Unit[]=[];
  let remaining = 24 * 1024;
  // Stable record order has no precedence. Keep each decision, reason and
  // original together, including both exact citations, or omit the whole unit.
  units.sort(({citation:a},{citation:b}) => a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0);
  for (const unit of units) {
    if (accepted.length === 8) break;
    const bytes = Buffer.byteLength(JSON.stringify(unit));
    if (bytes > remaining) continue;
    remaining -= bytes;
    accepted.push(unit);
  }
  return { app:where.app, accepted, omitted: units.length - accepted.length };
}

async function briefing(tx: Tx, projectId: string, input: SubjectBriefingQuery, includeArea = false) {
  const match = await identify(tx, projectId, input);
  if (match.status !== "matched") return match;
  const { selection, subject } = match;
  const scopes = [];
  const apps = subject.app === "both" ? [selection.app, "both"] as const : [selection.app];
  for (const app of apps) {
    const scope = await section(tx, subject, selection.id, app);
    if (!scope) return { status: "unavailable", reason: "history-limit" } as const;
    scopes.push(scope);
  }
  const context = {
    subject: { ...selection, kind: subject.kind, name: subject.name, scope: subject.app,
      ...(includeArea ? {primaryArea:subject.primaryArea} : {}) }, scopes,
  };
  // Count before disclosure limits. No cross-scope exception relation exists.
  const active = scopes.filter(s => s.accepted.length + s.omitted > 0);
  if (!active.length) return { status: "unknown", reason: "no-accepted-memory", ...context } as const;
  if (active.length > 1) return { status: "review", reason: "shared-overlap", ...context } as const;
  if (active[0].omitted) return { status: "review", reason: "omissions", ...context } as const;
  return { status: "found", ...context } as const;
}

function serializationFailure(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2034" || (error.code === "P2010" && error.meta?.code === "40001"));
}

export type DirectBriefing = (input: SubjectBriefingQuery) => ReturnType<typeof briefing>;

/** Internal server readers only. Bind the direct lookup to the same actor and snapshot. */
export async function withBriefingSnapshot<T>(read: (
  tx: Tx, projectId: string, direct: DirectBriefing,
) => Promise<T>, issued?: BuildAdmin) {
  try {
    const actor = await ownerMemoryActor(undefined, issued);
    return await db.$transaction(async tx => {
      await checkOperator(tx, actor, "before");
      const projectId = projectIdOf(actor.project);
      let result;
      try {
        result = await read(tx, projectId, async input => {
          const parsed = query.safeParse(input);
          return parsed.success ? briefing(tx, projectId, parsed.data) : review;
        });
      } catch (error) {
        if (!(error instanceof BuildConflict)) throw error;
        result = unavailable;
      }
      // Under repeatable read a changed account cannot be locked using the
      // earlier snapshot. Treat this as loss of authority, never return data.
      try { await checkOperator(tx, actor, "lock"); }
      catch (error) {
        if (serializationFailure(error)) throw new BuildForbidden();
        throw error;
      }
      return result;
    }, { isolationLevel: "RepeatableRead" }).catch(async error => {
      // A concurrent node change can abort the lookup before the final
      // account check. Recheck only the original actor, never retry the read.
      if (serializationFailure(error)) await db.$transaction(tx => checkOperator(tx, actor, "lock"));
      throw error;
    });
  } catch (error) {
    if (error instanceof BuildForbidden) return { status: "denied" } as const;
    if (serializationFailure(error)) return review;
    return unavailable;
  }
}

/** Private owner memory only. No job, release, execution or delivery evidence. */
export function readSubjectBriefing(input: SubjectBriefingQuery) {
  return withBriefingSnapshot((_tx, _projectId, direct) => direct(input));
}

/** Lock the same permanent identity as overview without loading any decision history. */
export function withConfirmedSelection<T>(issued: BuildAdmin, target: z.infer<typeof talkSubject>,
  read: (tx: Tx, projectId: string, firstRevision: number) => Promise<T>) {
  return withBriefingSnapshot(async (tx, projectId) => {
    const match = await identify(tx, projectId, talkSubject.parse(target));
    if (match.status !== "matched") return match;
    const identity = nodeSpec.parse(match.row.spec).productIdentity!;
    return read(tx, projectId, identity.confirmations[0].revision);
  }, issued);
}

/** Separate server-only entry. Keep the unprojected direct query private to this module. */
export async function pullAgentBriefing(phase: "startup" | "before-edit",
  verifier?: import("./briefing-pull").BriefingVerifier) {
  if (!verifier) return { status: "unsupported" } as const;
  const { pullFromSnapshot } = await import("./briefing-pull");
  return pullFromSnapshot(phase, verifier, briefing);
}

/** First question only. No caller-supplied query, task, session or assignment. */
export async function readNewConversationBriefing(
  verifier?: import("./new-conversation-briefing").NewConversationVerifier,
) {
  if (!verifier) return { status: "unsupported" } as const;
  const { searchNewConversation } = await import("./briefing-search");
  return searchNewConversation(verifier, briefing);
}

// Internal composition within the owner-authorized MCP transaction. Use
// exactly the same filtering and paired citations as an advisory Ask AI match.
export async function readContextRules(tx:Tx,app:"estio"|"substo",question:string,related?:import("./briefing-search").RelatedFeature){
  const {searchContextRules}=await import("./briefing-search");
  // An identified feature can have no signed decisions yet. Keep its area for project guidance.
  const memory=await searchContextRules(tx,{app,question},target=>briefing(tx,"estio-pilot",target,true),related);
  if(!("subject" in memory) || !memory.subject)
    return {studio:false,rules:{promptBlock:"No confirmed subject match. Check approved rules before changing behavior. Match status: "+memory.status+"."}};
  const {projectAgentBriefing}=await import("./agent-briefing");
  const {openWork}=await import("./briefing-work");
  const result=projectAgentBriefing({...memory,openWork:await openWork(tx,"estio-pilot",memory.subject),
    release:{status:"unknown"}},false);
  // checkedBriefing compares the complete evidence object to the prompt.
  // Presentation metadata must stay outside that object.
  return {rules:result,studio:memory.subject.primaryArea==="Studio"};
}
