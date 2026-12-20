import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { id } from "./contract";
import { projectIdOf, type BuildProjectContext } from "./project-access";

// Internal server inputs only. The caller must derive these from authenticated server
// context and independent checks. No request body or worker secret establishes ownership.
const owner = z.object({
  authority: z.literal("owner"), internalUserId: id, clerkUserId: id,
  host: z.literal("estio"), impersonating: z.literal(false),
}).strict();
const target = z.object({
  workerId: id, revision: z.string().regex(/^[0-9a-f]{40}$/), configDigest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
const worker = target.extend({ authority: z.literal("worker") }).strict();
const time = z.number().int().positive().safe();
const confirmation = z.object({
  source: z.literal("independent-operator"), writersStopped: z.literal(true), checkedAtMs: time,
}).strict();
const uuid = z.string().uuid();
const version = z.string().regex(/^\d{1,10}$/);
const grant = target.extend({
  projectId: z.literal("estio-pilot"), authorizationId: uuid, ownerId: id, userVersion: version, memberVersion: version,
  confirmation, issuedAtMs: time, expiresAtMs: time, controlVersion: version,
}).strict();
const pending = grant.extend({ state: z.literal("pending") });
const admitted = grant.extend({ state: z.literal("admitted"), receiptId: uuid, admittedAtMs: time, receiptVersion: version });
const slot = z.union([pending, admitted, z.object({
  state: z.literal("revoked"), authorizationId: uuid, revokedAtMs: time, revokedBy: id,
}).strict()]);
type Slot = z.infer<typeof slot>;
type Tx = Prisma.TransactionClient;
type ProjectId = ReturnType<typeof projectIdOf>;
const lifetimeMs = 60_000;

function requireAdmission(ok: unknown): asserts ok {
  if (!ok) throw new Error("Worker admission denied");
}

async function transaction<T>(db: PrismaClient, projectId: ProjectId, run: (tx: Tx, previous: Slot | undefined, controlVersion: string) => Promise<T>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '150ms'`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '1s'`;
    await tx.$executeRaw`SET LOCAL row_security = off`;
    await tx.$executeRaw`SET LOCAL search_path = pg_catalog, pg_temp`;
    // Same transaction lock as store.mutate. Never bootstrap a missing control.
    const [lock] = await tx.$queryRaw<{ held: boolean }[]>`SELECT pg_try_advisory_xact_lock(741903211) AS held`;
    requireAdmission(lock.held);
    // All ordinary writes take KEY SHARE here, including edits and moves out.
    // Use a separate READ COMMITTED statement for the subsequent snapshot.
    const projects = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM public."BuildProject" WHERE id = ${projectId} FOR UPDATE NOWAIT`;
    requireAdmission(projects.length === 1);
    await verifyProtection(tx);
    const [control] = await tx.$queryRaw<{ present: boolean; data: unknown; version: string }[]>`
      SELECT worker ? 'workerAdmission' AS present, worker->'workerAdmission' AS data, xmin::text AS version
      FROM public."BuildControl" WHERE "projectId" = ${projectId} AND id = 'build'
        AND jsonb_typeof(worker) = 'object' FOR UPDATE NOWAIT`;
    requireAdmission(control);
    const previous = control.present ? slot.parse(control.data) : undefined;
    return run(tx, previous, control.version);
  }, { isolationLevel: "ReadCommitted", maxWait: 1000, timeout: 2500 });
}

async function verifyOwner(tx: Tx, projectId: ProjectId, userId: string, clerkId?: string) {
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

// Verify actual coverage, including the reviewed function body. A same-name stub,
// UPDATE OF, WHEN, deferred or replica-only trigger would leave a write path open.
async function verifyProtection(tx: Tx) {
  const [guard] = await tx.$queryRaw<{ covered: boolean }[]>`
    SELECT current_setting('session_replication_role') = 'origin'
       AND count(DISTINCT c.conrelid) = 5 AS covered
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'projectId' AND a.attnotnull
    JOIN pg_trigger g ON g.tgrelid = c.conrelid AND g.tgname = 'build_guard_write'
    JOIN pg_proc f ON f.oid = g.tgfoid
    WHERE c.contype = 'f' AND c.convalidated AND NOT c.condeferrable AND c.conkey = ARRAY[a.attnum]
      AND c.confrelid = 'public."BuildProject"'::regclass
      AND c.confkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = c.confrelid AND attname = 'id')]
      AND c.conrelid IN ('public."BuildControl"'::regclass, 'public."BuildJob"'::regclass,
                         'public."BuildTalk"'::regclass, 'public."BuildNode"'::regclass, 'public."BuildEdge"'::regclass)
      AND (SELECT count(*) FROM pg_trigger t WHERE t.tgconstraint = c.oid
           AND t.tgrelid = c.conrelid AND t.tgisinternal AND t.tgenabled IN ('A','O')) = 2
      AND (SELECT count(*) FROM pg_trigger t WHERE t.tgconstraint = c.oid
           AND t.tgrelid = c.confrelid AND t.tgisinternal AND t.tgenabled IN ('A','O')) = 2
      AND g.tgenabled IN ('A','O') AND NOT g.tgisinternal AND NOT g.tgdeferrable AND g.tgconstraint = 0
      AND g.tgtype = 29 -- ROW (1) + INSERT (4) + DELETE (8) + UPDATE (16), AFTER
      AND g.tgqual IS NULL AND g.tgattr = ''::int2vector AND g.tgnargs = 0
      AND f.oid = 'public.build_guard_project_write()'::regprocedure
      AND f.prosecdef AND f.provolatile = 'v' AND f.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
      AND f.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
      AND encode(sha256(convert_to(f.prosrc, 'UTF8')), 'hex') =
          '8b908ab149e2a117093cb776183fa295f9240de9f4dd9d63fa425df6ba79cf0b'`;
  requireAdmission(guard.covered);
}

async function checkLedger(tx: Tx, projectId: ProjectId, { workerId, revision }: z.infer<typeof target>) {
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

async function save(tx: Tx, projectId: ProjectId, record: Slot) {
  const deadline = record.state === "revoked" ? null : record.expiresAtMs;
  const changed = await tx.$executeRaw`
    UPDATE public."BuildControl"
    SET worker = jsonb_set(worker, '{workerAdmission}', ${JSON.stringify(record)}::jsonb)
    WHERE "projectId" = ${projectId} AND id = 'build'
      AND (${deadline}::bigint IS NULL OR extract(epoch FROM clock_timestamp()) * 1000 < ${deadline}::bigint)`;
  requireAdmission(changed === 1);
}

/** Only after an explicit owner decision and an independent stopped-writer check. */
export async function authorizeWorkerStart(db: PrismaClient, project: BuildProjectContext, scope: z.infer<typeof owner>,
  reviewed: z.infer<typeof target>, stopped: z.infer<typeof confirmation>) {
  const projectId = projectIdOf(project);
  const actor = owner.parse(scope), binding = target.parse(reviewed), evidence = confirmation.parse(stopped);
  return transaction(db, projectId, async (tx, previous) => {
    const authority = await verifyOwner(tx, projectId, actor.internalUserId, actor.clerkUserId);
    await checkLedger(tx, projectId, binding);
    const now = await clock(tx);
    requireAdmission(!previous || previous.state === "revoked" || previous.expiresAtMs <= now.ms);
    const expiresAtMs = evidence.checkedAtMs + lifetimeMs;
    requireAdmission(evidence.checkedAtMs <= now.ms && now.ms < expiresAtMs);
    const authorizationId = randomUUID();
    await save(tx, projectId, {
      state: "pending", authorizationId, projectId, ownerId: actor.internalUserId,
      ...authority, ...binding, confirmation: evidence, controlVersion: now.version, issuedAtMs: now.ms, expiresAtMs,
    });
    return { authorizationId, expiresAtMs };
  });
}

/** Records one start attempt only. No execution or relay permission follows from this receipt. */
export async function admitWorkerStart(db: PrismaClient, project: BuildProjectContext, scope: z.infer<typeof worker>, authorizationId: string) {
  const projectId = projectIdOf(project);
  const actor = worker.parse(scope);
  return transaction(db, projectId, async (tx, previous, controlVersion) => {
    // A stale full-JSON rewrite cannot restore a consumed authorization.
    requireAdmission(previous?.state === "pending" && previous.controlVersion === controlVersion && previous.authorizationId === authorizationId
      && previous.projectId === projectId && previous.workerId === actor.workerId
      && previous.revision === actor.revision && previous.configDigest === actor.configDigest);
    const authority = await verifyOwner(tx, projectId, previous.ownerId);
    requireAdmission(authority.userVersion === previous.userVersion && authority.memberVersion === previous.memberVersion);
    await checkLedger(tx, projectId, actor);
    const { ms, version: receiptVersion } = await clock(tx);
    requireAdmission(previous.confirmation.checkedAtMs <= previous.issuedAtMs && previous.issuedAtMs <= ms
      && previous.expiresAtMs === previous.confirmation.checkedAtMs + lifetimeMs && ms < previous.expiresAtMs);
    const receiptId = randomUUID();
    await save(tx, projectId, { ...previous, state: "admitted", receiptId, admittedAtMs: ms, receiptVersion });
    return { receiptId, expiresAtMs: previous.expiresAtMs };
  });
}

export async function revokeWorkerStart(db: PrismaClient, project: BuildProjectContext, scope: z.infer<typeof owner>, authorizationId: string) {
  const projectId = projectIdOf(project);
  const actor = owner.parse(scope);
  return transaction(db, projectId, async (tx, previous) => {
    await verifyOwner(tx, projectId, actor.internalUserId, actor.clerkUserId);
    requireAdmission(previous && previous.state !== "revoked" && previous.authorizationId === authorizationId);
    await save(tx, projectId, { state: "revoked", authorizationId, revokedBy: actor.internalUserId, revokedAtMs: (await clock(tx)).ms });
  });
}
