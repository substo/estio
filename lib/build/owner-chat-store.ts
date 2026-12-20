import "server-only";
import { studioNavigationPreference } from "./studio-preferences";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import db from "../db";
import { adminProject, BuildForbidden, ownerMode, projectIdOf, validBuildCredential, type BuildAdmin } from "./project-access";
import { readAgentBriefing } from "./agent-briefing";
import { confirmedProductSubject } from "./product-identity-store";
import { chatModel, chatSnapshot, type ChatRequest } from "./owner-chat-api";
import { chatAssignment, type RelayRequest } from "./owner-chat-protocol";

type Tx = Prisma.TransactionClient;
export class ChatConflict extends Error { }
function requireCurrent(value: unknown): asserts value {
  if (!value) throw new ChatConflict();
}

export function chatPolicy() {
  const key = process.env.DEARBUILD_CHAT_RELAY_SECRET;
  const models = z.array(chatModel).min(1).max(16).safeParse(process.env.DEARBUILD_CHAT_MODELS?.split(","));
  if (ownerMode() !== "lookup" || process.env.DEARBUILD_OWNER_CHAT_ENABLED !== "1" ||
    !validBuildCredential(key) || !models.success || new Set(models.data).size !== models.data.length ||
    [process.env.BUILD_WORKER_SECRET, process.env.BUILD_WORKER_HTTP_SECRET, process.env.BUILD_EXTERNAL_SECRET].includes(key)) return null;
  const policy = createHash("sha256").update(JSON.stringify(["chat-v1", key, models.data])).digest("hex");
  return { policy, models: models.data, key };
}
type Policy = NonNullable<ReturnType<typeof chatPolicy>>;
export function relayAllowed(req: Request, config: Policy) {
  const bearer = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + config.key);
  return req.method === "POST" && req.headers.get("host") === "estio.co" &&
    !["origin", "cookie", "proxy-authorization", "sec-fetch-site"].some(h => req.headers.has(h)) &&
    bearer.length === expected.length && timingSafeEqual(bearer, expected);
}

type Identity = { projectId: string; userId: string; ownerVersion: string; accountVersion: string };
async function owner(tx: Tx, project: string, user: string, clerk?: string) {
  const [identity] = await tx.$queryRaw<Identity[]>`
    SELECT m."projectId", m."userId", m."reviewVersion"::text AS "ownerVersion",
           u.xmin::text AS "accountVersion"
    FROM "BuildProjectMember" m JOIN "User" u ON u.id = m."userId"
    WHERE m."projectId" = ${project} AND m."userId" = ${user}
      AND m.role = 'OWNER' AND m."revokedAt" IS NULL AND u."authRealm" = 'estio'
      AND u."platformRole" = 'PLATFORM_ADMIN' AND length(btrim(u."clerkId")) > 0
      ${clerk ? Prisma.sql`AND u."clerkId" = ${clerk}` : Prisma.empty}
    FOR SHARE OF m,u`;
  return identity;
}
type Turn = Identity & {
  id: string; threadId: string; ordinal: number; app: "estio" | "substo"; model: string;
  productId: string | null; revision: number | null; question: string; evidence: string; policy: string;
  status: string; created: Date; updated: Date; answer: string | null; claim: string | null;
  t3Thread: string | null; t3Run: string | null;
};
async function productCurrent(tx: Tx, t: Pick<Turn, "projectId" | "productId" | "revision" | "app">) {
  if (!t.productId) return true;
  const [row] = await tx.$queryRaw<{ id: string; revision: number; spec: unknown }[]>`
    SELECT id, revision, spec FROM "BuildNode" WHERE "projectId" = ${t.projectId}
      AND id = ${t.productId} AND revision = ${t.revision} FOR SHARE`;
  if (!row) return false;
  const p = confirmedProductSubject(t.projectId, row);
  return p.app === t.app || p.app === "both";
}
function scope(o: Identity) {
  return Prisma.sql`"projectId" = ${o.projectId} AND "userId" = ${o.userId} AND "ownerVersion" = ${o.ownerVersion}::uuid`;
}
async function available(tx: Tx, project: string, config: Policy) {
  const [current] = await tx.$queryRaw<{ models: string[] }[]>`
    SELECT models FROM "BuildChatRelay" WHERE "projectId" = ${project} AND policy = ${config.policy}
    AND "seenAt" > clock_timestamp() - interval '45 seconds'`;
  return config.models.filter(m => current?.models.includes(m));
}

type Send = Extract<ChatRequest, { action: "send" }>;
async function enqueue(tx: Tx, o: Identity, config: Policy, input: Send, evidence: string) {
  const [last] = await tx.$queryRaw<Turn[]>`SELECT * FROM "BuildChatTurn"
    WHERE ${scope(o)} AND "threadId" = ${input.threadId}::uuid ORDER BY ordinal DESC LIMIT 1 FOR UPDATE`;
  if (last?.id === input.turnId) {
    const [parent] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "BuildChatTurn"
      WHERE ${scope(o)} AND "threadId"=${input.threadId}::uuid AND ordinal=${last.ordinal - 1}`;
    requireCurrent((parent?.id ?? null) === input.previous);
    requireCurrent(last.question === input.question && last.model === input.model && last.app === input.app &&
      (!input.product ? input.previous !== null || !last.productId :
        input.product.id === last.productId && input.product.revision === last.revision));
    return;
  }
  requireCurrent(input.previous === (last?.id ?? null));
  if (last) requireCurrent(last.status === "answered" && last.ordinal < 50 && last.model === input.model &&
    last.app === input.app && last.policy === config.policy &&
    (!input.product || (last.productId === input.product.id && last.revision === input.product.revision)));
  const productId = last?.productId ?? input.product?.id ?? null;
  const revision = last?.revision ?? input.product?.revision ?? null;
  requireCurrent(await productCurrent(tx, { projectId: o.projectId, productId, revision, app: input.app }));
  await tx.$executeRaw`
    INSERT INTO "BuildChatTurn" (id, "projectId","userId","ownerVersion","accountVersion","threadId",ordinal,
      app,model,policy,"productId",revision,question,evidence)
    VALUES (${input.turnId}::uuid,${o.projectId},${o.userId},${o.ownerVersion}::uuid,${o.accountVersion},
      ${input.threadId}::uuid,${(last?.ordinal ?? 0) + 1},${input.app},${input.model},${config.policy},
      ${productId},${revision},${input.question},${evidence})`;
}

export async function ownerChat(input: ChatRequest, actor: BuildAdmin, check: () => Promise<void>, config: Policy) {
  const project = projectIdOf(adminProject(actor, "read"));
  let evidence = "";
  if (input.action === "send") {
    // Resolve continuations from this membership only. Never infer a different product for a reply.
    const [prior] = !input.previous ? [] : await db.$queryRaw<Pick<Turn, "productId" | "revision">[]>`
      SELECT t."productId",t.revision FROM "BuildChatTurn" t JOIN "BuildProjectMember" m
        ON t."projectId"=m."projectId" AND t."userId"=m."userId" AND t."ownerVersion"=m."reviewVersion"
      WHERE t.id=${input.previous}::uuid AND t."threadId"=${input.threadId}::uuid AND t."userId"=${actor.internalUserId}
        AND t."projectId"=${project} AND m.role='OWNER' AND m."revokedAt" IS NULL`;
    requireCurrent(!input.previous || prior);
    const selected = prior ? prior.productId && prior.revision ? { id: prior.productId, revision: prior.revision } : null : input.product;
    if (selected) {
      const read = await readAgentBriefing({
        app: input.app, question: input.question.length <= 512 ? input.question : "Selected feature",
        selection: { ...selected, app: input.app }
      }, actor);
      if (read.status === "denied") throw new BuildForbidden();
      requireCurrent("subject" in read && read.subject.id === selected.id && read.subject.revision === selected.revision);
      // A suggestion is for the owner to inspect, never a silent binding.
      requireCurrent(read.match === "explicit");
      evidence = read.promptBlock;
    }
  }
  return db.$transaction(async tx => {
    const o = await owner(tx, project, actor.internalUserId, actor.clerkUserId);
    if (!o) throw new BuildForbidden();
    const models = await available(tx, project, config);
    if (input.action === "send") {
      requireCurrent(models.includes(input.model));
      await enqueue(tx, o, config, input, evidence);
    }
    const selected = input.action !== "list" ? input.threadId : null;
    const threads = await tx.$queryRaw<{ id: string; title: string; app: string; model: string; productId: string | null; updated: Date }[]>`
      SELECT "threadId" AS id, left(question,90) AS title, app,model,"productId",last AS updated FROM (
        SELECT "threadId",question,app,model,"productId",ordinal,max(updated) OVER (PARTITION BY "threadId") AS last
        FROM "BuildChatTurn" WHERE ${scope(o)}
      ) visible WHERE ordinal=1 ORDER BY ("threadId"=${selected}::uuid) DESC,last DESC,"threadId" LIMIT 50`;
    const turns = !selected ? [] : await tx.$queryRaw<Pick<Turn, "id" | "question" | "answer" | "status" | "created">[]>`
      SELECT id,question,answer,created,CASE
        WHEN status='queued' AND created < clock_timestamp()-interval '2 minutes' THEN 'blocked'
        WHEN status='sending' AND updated < clock_timestamp()-interval '15 minutes' THEN 'uncertain'
        ELSE status END AS status FROM "BuildChatTurn"
      WHERE ${scope(o)} AND "threadId"=${selected}::uuid ORDER BY ordinal LIMIT 50`;
    requireCurrent(!selected || turns.length);
    await check();
    requireCurrent(chatPolicy()?.policy === config.policy);
    return chatSnapshot.parse({
      online: !!models.length, models,
      threads: threads.map(t => ({ ...t, updated: t.updated.toISOString() })),
      thread: selected ? { id: selected, turns: turns.map(t => ({ ...t, created: t.created.toISOString() })) } : null
    });
  }, { timeout: 8000 }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.meta?.code === "23505") throw new ChatConflict();
    throw error;
  });
}

async function authorized(tx: Tx, turn: Turn, config: Policy) {
  const who = await owner(tx, turn.projectId, turn.userId);
  return who && who.ownerVersion === turn.ownerVersion && who.accountVersion === turn.accountVersion &&
    config.policy === turn.policy && config.models.includes(turn.model) && await productCurrent(tx, turn);
}

// Poll discloses only a one-use reservation. The Mac must verify the empty or
// previously bound T3 destination before release. A lost release never requeues.
export async function relayChat(input: RelayRequest, config: Policy) {
  const project = "estio-pilot";
  return db.$transaction(async tx => {
    requireCurrent(chatPolicy()?.policy === config.policy);
    if (input.action === "poll") {
      const models = config.models.filter(m => input.models.includes(m));
      requireCurrent(models.length);
      await tx.$executeRaw`INSERT INTO "BuildChatRelay" ("projectId",policy,models,"seenAt")
        VALUES (${project},${config.policy},${models}::text[],clock_timestamp())
        ON CONFLICT ("projectId") DO UPDATE SET policy=EXCLUDED.policy,models=EXCLUDED.models,"seenAt"=EXCLUDED."seenAt"`;
      const [turn] = await tx.$queryRaw<Turn[]>`SELECT * FROM "BuildChatTurn"
        WHERE "projectId"=${project} AND status='queued' AND created > clock_timestamp()-interval '2 minutes'
        ORDER BY created LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!turn) return null;
      if (!models.includes(turn.model) || !await authorized(tx, turn, config)) {
        await tx.$executeRaw`UPDATE "BuildChatTurn" SET status='blocked' WHERE id=${turn.id}::uuid`;
        return null;
      }
      const claim = randomUUID();
      const [prior] = await tx.$queryRaw<{ thread: string; run: string }[]>`
        SELECT "t3Thread" AS thread,"t3Run" AS run FROM "BuildChatTurn"
        WHERE ${scope(turn)} AND "threadId"=${turn.threadId}::uuid AND status='answered' AND ordinal=${turn.ordinal - 1}`;
      requireCurrent(!!prior === (turn.ordinal > 1));
      await tx.$executeRaw`UPDATE "BuildChatTurn" SET status='sending',claim=${claim}::uuid,updated=clock_timestamp()
        WHERE id=${turn.id}::uuid`;
      return chatAssignment.parse({ id: turn.id, claim, conversation: turn.threadId, model: turn.model, prior: prior ?? null });
    }
    const [turn] = await tx.$queryRaw<Turn[]>`SELECT * FROM "BuildChatTurn" WHERE "projectId"=${project}
      AND id=${input.id}::uuid AND claim=${input.claim}::uuid AND policy=${config.policy} FOR UPDATE`;
    requireCurrent(turn);
    if (input.action === "finish" && turn.status === "answered") {
      requireCurrent(input.thread === turn.t3Thread && input.run === turn.t3Run && input.answer === turn.answer);
      return { ok: true };
    }
    requireCurrent(turn.status === "sending");
    if (input.action === "stop") {
      await tx.$executeRaw`UPDATE "BuildChatTurn" SET status=${turn.t3Thread ? "uncertain" : "blocked"},
        updated=clock_timestamp() WHERE id=${turn.id}::uuid`;
      return { ok: true };
    }
    requireCurrent(await authorized(tx, turn, config));
    if (input.action === "release") {
      requireCurrent(!turn.t3Thread);
      if (turn.ordinal > 1) {
        const [bound] = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "BuildChatTurn"
          WHERE ${scope(turn)} AND "threadId"=${turn.threadId}::uuid AND ordinal=${turn.ordinal - 1}
            AND "t3Thread"=${input.thread} AND status='answered'`;
        requireCurrent(bound);
      }
      const count = await tx.$executeRaw`UPDATE "BuildChatTurn" SET "t3Thread"=${input.thread},updated=clock_timestamp()
        WHERE id=${turn.id}::uuid AND created > clock_timestamp()-interval '2 minutes'
          AND NOT EXISTS (SELECT 1 FROM "BuildChatTurn" WHERE "t3Thread"=${input.thread} AND "threadId"<>${turn.threadId}::uuid)`;
      requireCurrent(count === 1);
      return {
        prompt: [
          "DearBuild Ask AI. Research and planning only. Do not edit files, start jobs, change settings, merge, spend or deploy.",
          "Answer in plain language. Keep private customer data and credentials out of the reply.",
          "Studio navigation preference: " + studioNavigationPreference,
          "Edition: " + turn.app, turn.evidence, "--- Owner message ---", turn.question,
        ].join("\n")
      };
    }
    requireCurrent(turn.t3Thread === input.thread);
    await tx.$executeRaw`UPDATE "BuildChatTurn" SET status='answered', answer=${input.answer},
      "t3Run"=${input.run},updated=clock_timestamp() WHERE id=${turn.id}::uuid`;
    return { ok: true };
  });
}
