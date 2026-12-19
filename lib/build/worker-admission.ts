import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { id } from "./contract";

// Internal server inputs only. The caller must derive these from authenticated server
// context and independent checks. No request body or worker secret establishes ownership.
const project = z.literal("estio-pilot");
const owner = z.object({
  projectId: project, authority: z.literal("owner"), internalUserId: id, clerkUserId: id,
  host: z.literal("estio"), impersonating: z.literal(false),
}).strict();
const target = z.object({
  workerId: id, revision: z.string().regex(/^[0-9a-f]{40}$/), configDigest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
const worker = target.extend({ projectId: project, authority: z.literal("worker") }).strict();
const time = z.number().int().positive().safe();
const confirmation = z.object({
  source: z.literal("independent-operator"), writersStopped: z.literal(true), checkedAtMs: time,
}).strict();
const uuid = z.string().uuid();
const version = z.string().regex(/^\d{1,10}$/);
const grant = target.extend({
  projectId: project, authorizationId: uuid, ownerId: id, userVersion: version, memberVersion: version,
  confirmation, issuedAtMs: time, expiresAtMs: time, controlVersion: version,
}).strict();
const pending = grant.extend({ state: z.literal("pending") });
const admitted = grant.extend({ state: z.literal("admitted"), receiptId: uuid, admittedAtMs: time, receiptVersion: version });
const slot = z.union([pending, admitted, z.object({
  state: z.literal("revoked"), authorizationId: uuid, revokedAtMs: time, revokedBy: id,
}).strict()]);
type Slot = z.infer<typeof slot>;
type Tx = Prisma.TransactionClient;
type Scope = z.infer<typeof owner> | z.infer<typeof worker>;
const lifetimeMs = 60_000;

function requireAdmission(ok: unknown): asserts ok {
  if (!ok) throw new Error("Worker admission denied");
}

async function transaction<T>(db: PrismaClient, { projectId }: Scope, run: (tx: Tx, previous: Slot | undefined, controlVersion: string) => Promise<T>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '150ms'`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '1s'`;
    await tx.$executeRaw`SET LOCAL row_security = off`;
    await tx.$executeRaw`SET LOCAL search_path = pg_catalog`;
    // Same transaction lock as store.mutate. Never bootstrap a missing control.
    const [lock] = await tx.$queryRaw<{ held: boolean }[]>`SELECT pg_try_advisory_xact_lock(741903211) AS held`;
    requireAdmission(lock.held);
    // Immediate project FKs take KEY SHARE here for inserts and moves into the pilot.
    // Use a separate READ COMMITTED statement for the subsequent snapshot.
    const projects = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM public."BuildProject" WHERE id = ${projectId} FOR UPDATE NOWAIT`;
    requireAdmission(projects.length === 1);
    const [control] = await tx.$queryRaw<{ present: boolean; data: unknown; version: string }[]>`
      SELECT worker ? 'workerAdmission' AS present, worker->'workerAdmission' AS data, xmin::text AS version
      FROM public."BuildControl" WHERE "projectId" = ${projectId} AND id = 'build'
        AND jsonb_typeof(worker) = 'object' FOR UPDATE NOWAIT`;
    requireAdmission(control);
    const previous = control.present ? slot.parse(control.data) : undefined;
    return run(tx, previous, control.version);
  }, { isolationLevel: "ReadCommitted", maxWait: 1000, timeout: 2500 });
}

async function verifyOwner(tx: Tx, projectId: string, userId: string, clerkId?: string) {
  const [authority] = await tx.$queryRaw<{ memberVersion: string; userVersion: string }[]>`
    SELECT m.xmin::text AS "memberVersion", u.xmin::text AS "userVersion"
    FROM public."BuildProjectMember" m JOIN public."User" u ON u.id = m."userId"
    WHERE m."projectId" = ${projectId} AND m."userId" = ${userId}
      AND m.role = 'OWNER' AND m."revokedAt" IS NULL
      AND u."authRealm" = 'estio' AND u."platformRole" = 'PLATFORM_ADMIN'
      AND u."clerkId" IS NOT NULL AND (${clerkId ?? null}::text IS NULL OR u."clerkId" = ${clerkId ?? null})
    FOR SHARE OF m, u NOWAIT`;
  requireAdmission(authority);
  return authority;
}

async function checkLedger(tx: Tx, projectId: string, { workerId, revision }: z.infer<typeof target>) {
  // Existing rows can change without a new FK check (including direct talk writes).
  // Bound the *lock budget*, never the readiness query. Overflow refuses admission.
  const [guard] = await tx.$queryRaw<{ covered: boolean }[]>`
    SELECT (SELECT count(*) FROM (SELECT FROM public."BuildTalk" WHERE "projectId" = ${projectId} LIMIT 33 FOR SHARE NOWAIT) t) <= 32
       AND (SELECT count(*) FROM (SELECT FROM public."BuildJob" WHERE "projectId" = ${projectId} LIMIT 33 FOR SHARE NOWAIT) j) <= 32
       AND (SELECT count(*) FROM (SELECT FROM public."BuildNode" WHERE "projectId" = ${projectId} LIMIT 33 FOR SHARE NOWAIT) n) <= 32
       -- Fail closed if the project lock no longer fences direct inserts.
       AND (SELECT count(DISTINCT c.conrelid) = 4
            FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'projectId'
            WHERE c.contype = 'f' AND c.convalidated AND NOT c.condeferrable AND c.conkey = ARRAY[a.attnum]
              AND c.confrelid = 'public."BuildProject"'::regclass
              AND c.conrelid IN ('public."BuildControl"'::regclass, 'public."BuildJob"'::regclass,
                                 'public."BuildTalk"'::regclass, 'public."BuildNode"'::regclass)
              AND (SELECT count(*) FROM pg_trigger t WHERE t.tgconstraint = c.oid
                   AND t.tgrelid = c.conrelid AND t.tgisinternal AND t.tgenabled IN ('A','O')) = 2)
       AS covered`;
  requireAdmission(guard.covered);
  // Boolean equivalent of scripts/build-worker-readiness.sql. Terminal approvals are
  // historical. Every expired lease has a deadline or a nonterminal state.
  const [ledger] = await tx.$queryRaw<{ ready: boolean }[]>`
    SELECT (SELECT count(*) = 1 AND bool_and(id = 'build' AND paused)
            FROM public."BuildControl" WHERE "projectId" = ${projectId})
      AND NOT EXISTS (SELECT FROM public."BuildControl" WHERE "projectId" = ${projectId} AND (
        jsonb_typeof(worker) IS DISTINCT FROM 'object'
        OR (worker ? 'id' AND worker->>'id' IS DISTINCT FROM ${workerId})
        OR (worker ? 'head' AND worker->>'head' IS DISTINCT FROM ${revision})
        OR (worker ? 'daily' AND worker #> '{daily,enabled}' IS DISTINCT FROM 'false'::jsonb)
        OR (worker ? 'autoApprove' AND worker #>> '{autoApprove,mode}' IS DISTINCT FROM 'off')
        OR EXISTS (SELECT FROM jsonb_array_elements(profiles) p WHERE p->'enabled' IS DISTINCT FROM 'false'::jsonb)))
      AND NOT EXISTS (SELECT FROM public."BuildJob" WHERE "projectId" = ${projectId} AND (
        state NOT IN ('done', 'external-done', 'revoked')
        OR "leaseToken" IS NOT NULL OR "leaseUntil" IS NOT NULL
        OR jsonb_typeof(checkpoint) <> 'object'
        OR (checkpoint ? 'workflow' AND (checkpoint #>> '{workflow,state}' IS DISTINCT FROM 'done'
          OR checkpoint #> '{workflow,stopped}' IS DISTINCT FROM 'true'::jsonb))
        OR (checkpoint ? 'merge' AND checkpoint #>> '{merge,state}' IS DISTINCT FROM 'merged')))
      AND NOT EXISTS (SELECT FROM public."BuildTalk" WHERE "projectId" = ${projectId} AND (
        state <> 'archived' OR jsonb_typeof(messages) IS DISTINCT FROM 'array'
        OR messages @> '[{"role":"owner","sent":false}]'::jsonb))
      AND NOT EXISTS (SELECT FROM public."BuildNode" WHERE "projectId" = ${projectId}
        AND spec ? 'watch' AND coalesce(spec #>> '{watch,status}', '') NOT IN ('adopted', 'rejected')) AS ready`;
  requireAdmission(ledger.ready);
}

async function clock(tx: Tx) {
  const [now] = await tx.$queryRaw<{ ms: number; version: string }[]>`
    SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::float8 AS ms,
           pg_current_xact_id()::xid::text AS version`;
  return now;
}

async function save(tx: Tx, projectId: string, record: Slot) {
  const deadline = record.state === "revoked" ? null : record.expiresAtMs;
  const changed = await tx.$executeRaw`
    UPDATE public."BuildControl"
    SET worker = jsonb_set(worker, '{workerAdmission}', ${JSON.stringify(record)}::jsonb)
    WHERE "projectId" = ${projectId} AND id = 'build'
      AND (${deadline}::bigint IS NULL OR extract(epoch FROM clock_timestamp()) * 1000 < ${deadline}::bigint)`;
  requireAdmission(changed === 1);
}

/** Only after an explicit owner decision and an independent stopped-writer check. */
export async function authorizeWorkerStart(db: PrismaClient, scope: z.infer<typeof owner>,
  reviewed: z.infer<typeof target>, stopped: z.infer<typeof confirmation>) {
  const actor = owner.parse(scope), binding = target.parse(reviewed), evidence = confirmation.parse(stopped);
  return transaction(db, actor, async (tx, previous) => {
    const authority = await verifyOwner(tx, actor.projectId, actor.internalUserId, actor.clerkUserId);
    await checkLedger(tx, actor.projectId, binding);
    const now = await clock(tx);
    requireAdmission(!previous || previous.state === "revoked" || previous.expiresAtMs <= now.ms);
    const expiresAtMs = evidence.checkedAtMs + lifetimeMs;
    requireAdmission(evidence.checkedAtMs <= now.ms && now.ms < expiresAtMs);
    const authorizationId = randomUUID();
    await save(tx, actor.projectId, {
      state: "pending", authorizationId, projectId: actor.projectId, ownerId: actor.internalUserId,
      ...authority, ...binding, confirmation: evidence, controlVersion: now.version, issuedAtMs: now.ms, expiresAtMs,
    });
    return { authorizationId, expiresAtMs };
  });
}

/** Records one start attempt only. No execution or relay permission follows from this receipt. */
export async function admitWorkerStart(db: PrismaClient, scope: z.infer<typeof worker>, authorizationId: string) {
  const actor = worker.parse(scope);
  return transaction(db, actor, async (tx, previous, controlVersion) => {
    // A stale full-JSON rewrite cannot restore a consumed authorization.
    requireAdmission(previous?.state === "pending" && previous.controlVersion === controlVersion && previous.authorizationId === authorizationId
      && previous.projectId === actor.projectId && previous.workerId === actor.workerId
      && previous.revision === actor.revision && previous.configDigest === actor.configDigest);
    const authority = await verifyOwner(tx, actor.projectId, previous.ownerId);
    requireAdmission(authority.userVersion === previous.userVersion && authority.memberVersion === previous.memberVersion);
    await checkLedger(tx, actor.projectId, actor);
    const { ms, version: receiptVersion } = await clock(tx);
    requireAdmission(previous.confirmation.checkedAtMs <= previous.issuedAtMs && previous.issuedAtMs <= ms
      && previous.expiresAtMs === previous.confirmation.checkedAtMs + lifetimeMs && ms < previous.expiresAtMs);
    const receiptId = randomUUID();
    await save(tx, actor.projectId, { ...previous, state: "admitted", receiptId, admittedAtMs: ms, receiptVersion });
    return { receiptId, expiresAtMs: previous.expiresAtMs };
  });
}

export async function revokeWorkerStart(db: PrismaClient, scope: z.infer<typeof owner>, authorizationId: string) {
  const actor = owner.parse(scope);
  return transaction(db, actor, async (tx, previous) => {
    await verifyOwner(tx, actor.projectId, actor.internalUserId, actor.clerkUserId);
    requireAdmission(previous && previous.state !== "revoked" && previous.authorizationId === authorizationId);
    await save(tx, actor.projectId, { state: "revoked", authorizationId, revokedBy: actor.internalUserId, revokedAtMs: (await clock(tx)).ms });
  });
}
