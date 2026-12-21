import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { projectId, repository, revision, type CheckSession } from "./onboard";

const uuid = z.string().uuid();
const harness = z.enum(["t3","external"]);
const capabilities = z.array(z.enum(["read-context","register-work","receive-event","report-evidence"]))
  .min(1).max(4).refine(list => new Set(list).size === list.length);
const text = z.string().trim().min(1).max(500).regex(/^[^\x00-\x1f]+$/);
const body = z.discriminatedUnion("operation",[
  z.object({operation:z.literal("negotiate"), capabilities}).strict(),
  z.object({operation:z.literal("read-context")}).strict(),
  z.object({operation:z.literal("register-work"), thread:text, outcome:text}).strict(),
  z.object({operation:z.literal("receive-event"), work:uuid, feedback:text}).strict(),
  z.object({operation:z.literal("report-evidence"), work:uuid, commit:revision, check:text, passed:z.boolean()}).strict(),
]);
const signed = z.object({
  version:z.literal(1), project:projectId, repository, device:uuid, harness, event:uuid,
  generation:uuid, negotiation:uuid.nullable(), issued:z.number().int().safe(), body,
}).strict();
export const envelope = z.object({ message:signed, signature:z.string().regex(/^[a-zA-Z0-9_-]{86}$/) }).strict();
export function signingBytes(value:unknown) {
  return Buffer.from("dearbuild/connector/v1\n" + JSON.stringify(signed.parse(value)));
}
const pair = z.object({harness, capabilities, publicKey:z.string().max(120)}).strict();
type Tx = Prisma.TransactionClient;
type Profile = {repository:string; generation:string; paused:boolean; daily_limit:number; brief:unknown; pages:unknown; revision:string};
function requireAccess(ok:unknown): asserts ok {
  if (!ok) throw Error("Connection unavailable");
}
async function lock(tx:Tx, project:string) {
  const [profile] = await tx.$queryRaw<Profile[]>`SELECT repository,generation,paused,daily_limit,brief,pages,revision
    FROM build_connection.profile WHERE project=${projectId.parse(project)} FOR UPDATE`;
  requireAccess(profile);
  return profile;
}
// Keep the event digest so a delayed retry cannot recreate expired text.
// The operator may sweep a disconnected project without reconnecting it.
async function redactExpired(tx:Tx,project:string) {
  return tx.$executeRaw`UPDATE build_connection.entry e SET payload=NULL FROM build_connection.profile p
    WHERE p.project=${project} AND e.project=p.project AND e.payload IS NOT NULL AND
      e.observed<clock_timestamp()-make_interval(days=>p.retention_days)`;
}

export async function expireProjectData(db:PrismaClient,project:string) {
  return db.$transaction(async tx=>{
    await lock(tx,project);
    const count=await redactExpired(tx,project);
    if(count) await tx.$executeRaw`INSERT INTO build_connection.audit (project,actor,action)
      VALUES(${project},'retention','expire')`;
    return count;
  });
}

type Feature = {id:string;version:number;name:string;purpose:string;route:string|null};
async function features(tx:Tx,project:string) {
  return tx.$queryRaw<Feature[]>`SELECT DISTINCT ON (id) id,version,name,purpose,route FROM build_connection.feature
    WHERE project=${project} ORDER BY id,version DESC`;
}

export const command = z.discriminatedUnion("action",[
  z.object({action:z.literal("feature"),name:text.max(100),purpose:text,route:text.nullable(),
    previous:z.object({id:uuid,version:z.number().int().positive()}).strict().nullable()}).strict(),
  z.object({action:z.literal("reviewer"),subject:text,enabled:z.boolean()}).strict(),
  z.object({action:z.literal("pair"),device:pair}).strict(),
  z.object({action:z.literal("rotate"),id:uuid,device:pair}).strict(),
  z.object({action:z.literal("revoke"),id:uuid}).strict(),
  z.object({action:z.literal("policy"),paused:z.boolean(),dailyLimit:z.number().int().min(1).max(500),
    retentionDays:z.number().int().min(1).max(365)}).strict(),
  z.object({action:z.literal("disconnect")}).strict(),
  z.object({action:z.literal("export")}).strict(),
]);

// actor is from a trusted operator session, never from a connector message.
export async function administer(db:PrismaClient, project:string, actor:string, args:z.infer<typeof command>, expectedGeneration?:string, check?:CheckSession) {
  const c = command.parse(args);
  return db.$transaction(async tx => {
    await check?.(tx);
    const profile = await lock(tx,project);
    if (expectedGeneration!==undefined) requireAccess(profile.generation===expectedGeneration);
    const [owner] = await tx.$queryRaw<{version:string}[]>`SELECT "reviewVersion" as version FROM "BuildProjectMember"
      WHERE "projectId"=${project} AND "userId"=${actor} AND role='OWNER' AND "revokedAt" IS NULL FOR SHARE`;
    requireAccess(owner);
    // A longer policy cannot restore content past the old deadline.
    await redactExpired(tx,project);
    let featureId:string|null=null;
    if (c.action === "feature") {
      const current=await features(tx,project);
      featureId=c.previous?.id ?? randomUUID();
      const last=current.find(item=>item.id===featureId);
      requireAccess(c.previous ? last?.version===c.previous.version : current.length<500);
      requireAccess(c.route===null || z.array(z.object({route:text})).parse(profile.pages).some(p=>p.route===c.route));
      requireAccess(!current.some(item=>item.id!==featureId && item.name===c.name && item.purpose===c.purpose && item.route===c.route));
      await tx.$executeRaw`INSERT INTO build_connection.feature(project,id,version,name,purpose,route,actor)
        VALUES (${project},${featureId}::uuid,${(last?.version??0)+1},${c.name},${c.purpose},${c.route},${actor})`;
    }
    if (c.action === "reviewer") {
      requireAccess(c.subject !== actor);
      const changed = c.enabled
        ? await tx.$executeRaw`INSERT INTO "BuildProjectMember" ("projectId","userId",role)
            VALUES (${project},${c.subject},'REVIEWER')
            ON CONFLICT ("projectId","userId") DO UPDATE SET "revokedAt"=NULL
            WHERE "BuildProjectMember".role='REVIEWER' AND "BuildProjectMember"."revokedAt" IS NOT NULL`
        : await tx.$executeRaw`UPDATE "BuildProjectMember" SET "revokedAt"=clock_timestamp()
            WHERE "projectId"=${project} AND "userId"=${c.subject} AND role='REVIEWER' AND "revokedAt" IS NULL`;
      requireAccess(changed === 1);
    }
    if (c.action === "rotate" || c.action === "revoke")
      requireAccess(await tx.$executeRaw`UPDATE build_connection.device SET revoked=clock_timestamp()
        WHERE project=${project} AND id=${c.id}::uuid AND revoked IS NULL` === 1);
    let id:string|null = "id" in c ? c.id : null;
    if (c.action === "pair" || c.action === "rotate") {
      const publicKey = createPublicKey({key:Buffer.from(c.device.publicKey,"base64"),format:"der",type:"spki"});
      requireAccess(publicKey.asymmetricKeyType==="ed25519" &&
        publicKey.export({type:"spki",format:"der"}).toString("base64") === c.device.publicKey);
      id = randomUUID();
      await tx.$executeRaw`INSERT INTO build_connection.device(project,id,sponsor,membership,public_key,capabilities,harness)
        VALUES (${project},${id}::uuid,${actor},${owner.version}::uuid,${c.device.publicKey},${c.device.capabilities}::text[],${c.device.harness})`;
    }
    if (c.action === "disconnect") {
      await tx.$executeRaw`UPDATE build_connection.device SET revoked=clock_timestamp() WHERE project=${project} AND revoked IS NULL`;
      await tx.$executeRaw`UPDATE build_connection.profile SET paused=true,generation=gen_random_uuid() WHERE project=${project}`;
    }
    if (c.action === "policy") await tx.$executeRaw`UPDATE build_connection.profile SET paused=${c.paused},
      daily_limit=${c.dailyLimit},retention_days=${c.retentionDays},generation=gen_random_uuid() WHERE project=${project}`;
    const action = c.action === "reviewer" ? (c.enabled ? "reviewer-grant" : "reviewer-revoke") : c.action;
    if (c.action === "rotate") await tx.$executeRaw`INSERT INTO build_connection.audit (project,actor,action,device)
      VALUES(${project},${actor},'replace',${c.id}::uuid)`;
    await tx.$executeRaw`INSERT INTO build_connection.audit (project,actor,action,device,subject)
      VALUES(${project},${actor},${action},${id}::uuid,${c.action === "reviewer" ? c.subject : featureId})`;
    if (c.action === "policy") await redactExpired(tx,project);
    const current = await lock(tx,project);
    const records = c.action === "export" ? await tx.$queryRaw`SELECT event,operation,observed,payload FROM build_connection.entry
      WHERE project=${project} ORDER BY observed,event` : undefined;
    await check?.(tx);
    return {project,device:id,featureId,generation:current.generation,...(records ? {features:await features(tx,project),profile:{...profile,generation:current.generation},records} : {})};
  });
}

type Device = {public_key:string;capabilities:string[]};
type Event = {digest:string;operation:string;payload:unknown;observed:Date};
export async function exchange(db:PrismaClient, value:unknown) {
  const {message:m,signature} = envelope.parse(value);
  const bytes = signingBytes(m);
  // A retry can carry a fresh timestamp and grant. Authenticate the full
  // request, then compare the event independently of the transport lease.
  const digest = createHash("sha256").update(JSON.stringify([
    m.version,m.project,m.repository,m.device,m.harness,m.generation,m.event,m.body,
  ])).digest("hex");
  return db.$transaction(async tx => {
    const p = await lock(tx,m.project);
    requireAccess(!p.paused && p.generation===m.generation && p.repository===m.repository);
    const [d] = await tx.$queryRaw<Device[]>`SELECT d.public_key,d.capabilities FROM build_connection.device d
      JOIN "BuildProjectMember" u ON u."projectId"=d.project AND u."userId"=d.sponsor AND u."reviewVersion"=d.membership
      WHERE d.project=${m.project} AND d.id=${m.device}::uuid AND d.harness=${m.harness}
        AND d.revoked IS NULL AND u.role='OWNER' AND u."revokedAt" IS NULL FOR SHARE`;
    requireAccess(d && Math.abs(Date.now()-m.issued)<=60_000 && verify(null,bytes,
      createPublicKey({key:Buffer.from(d.public_key,"base64"),format:"der",type:"spki"}),Buffer.from(signature,"base64url")));
    await redactExpired(tx,m.project);
    const get = async (event:string) => (await tx.$queryRaw<Event[]>`SELECT operation,digest,payload,observed
      FROM build_connection.entry WHERE project=${m.project} AND device=${m.device}::uuid AND event=${event}::uuid`)[0];
    const b = m.body;
    if (b.operation === "negotiate") {
      requireAccess(m.negotiation===null && b.capabilities.every(c=>d.capabilities.includes(c)));
    } else {
      requireAccess(m.negotiation && d.capabilities.includes(b.operation));
      const prior = await get(m.negotiation);
      const grant = z.object({generation:uuid,capabilities}).parse(prior?.payload);
      requireAccess(prior.operation==="negotiate" && grant.generation===p.generation &&
        Date.now()-prior.observed.getTime()<900_000 && grant.capabilities.includes(b.operation));
    }
    const existing = await get(m.event);
    // A read receipt is valid for one projection. Do not let an old event
    // fetch a new map for free or disclose it under a redacted receipt.
    const context = b.operation==="read-context"
      ? {brief:p.brief,revision:p.revision,proposedPages:p.pages,features:await features(tx,m.project)}
      : undefined;
    const contextDigest=context && createHash("sha256").update(JSON.stringify(context)).digest("hex");
    if (existing) {
      requireAccess(existing.digest===digest);
      if (context) requireAccess(z.object({contextDigest:z.string()}).parse(existing.payload).contextDigest===contextDigest);
      if (b.operation==="negotiate") requireAccess(existing.payload && Date.now()-existing.observed.getTime()<900_000);
    } else {
      if ("work" in b) {
        const work = await get(b.work);
        requireAccess(work?.operation==="register-work" && work.payload);
      }
      const [used] = await tx.$queryRaw<{n:number}[]>`SELECT count(*)::int AS n FROM build_connection.entry
        WHERE project=${m.project} AND observed>=clock_timestamp()-interval '24 hours'`;
      requireAccess(used.n<p.daily_limit);
      const payload = b.operation==="negotiate" ? {generation:p.generation,capabilities:b.capabilities}
        : context ? {operation:b.operation,contextDigest} : b;
      await tx.$executeRaw`INSERT INTO build_connection.entry(project,device,event,operation,digest,payload)
        VALUES(${m.project},${m.device}::uuid,${m.event}::uuid,${b.operation},${digest},${JSON.stringify(payload)}::jsonb)`;
    }
    return {version:1, event:m.event,operation:b.operation,
      ...(b.operation==="negotiate" ? {capabilities:b.capabilities} : {}),
      ...context};
  });
}

// Project links are locators. Opening any link checks the signed-in member
// again. Reviewers see the proposed map, never the device or work journal.
export async function listProjects(db: PrismaClient, actor: string) {
  return db.$queryRaw<{project:string;name:string;role:"OWNER"|"REVIEWER"}[]>`
    SELECT p.project,b.name,u.role::text AS role FROM build_connection.profile p
    JOIN "BuildProject" b ON b.id=p.project
    JOIN "BuildProjectMember" u ON u."projectId"=p.project
    WHERE u."userId"=${actor} AND u."revokedAt" IS NULL ORDER BY b.name,p.project`;
}
export async function readProject(db: PrismaClient, actor: string, project: string, selection?: string, feature?:string) {
  const [record] = await db.$queryRaw<{pages:unknown;revision:string}[]>`
    SELECT pages,revision FROM build_connection.profile p JOIN "BuildProjectMember" u ON u."projectId"=p.project
    WHERE p.project=${projectId.parse(project)} AND u."userId"=${actor} AND u."revokedAt" IS NULL`;
  requireAccess(record);
  const pages = z.array(z.object({route:text,name:text}).strict()).max(500).parse(record.pages).map(page => ({
    ...page, id: createHash("sha256").update(JSON.stringify([project,record.revision,page.route])).digest("hex")
  }));
  const selected = selection === undefined ? undefined : pages.find(p=>p.id === selection);
  requireAccess(selection === undefined || selected);
  const confirmed=await features(db,project);
  const target=feature===undefined?undefined:confirmed.find(item=>item.id===feature);
  requireAccess(feature===undefined || target);
  requireAccess((await listProjects(db,actor)).some(item=>item.project===project));
  return {project, revision:record.revision, pages, selected, features:confirmed, target};
}
