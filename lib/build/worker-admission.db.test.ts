import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { admitWorkerStart, authorizeWorkerStart, revokeWorkerStart } from "./worker-admission";

const target = { workerId: "mac", revision: "a".repeat(40), configDigest: "b".repeat(64) };
const pilot = "estio-pilot";
const owner = { projectId: pilot, authority: "owner", internalUserId: "owner", clerkUserId: "clerk", host: "estio", impersonating: false } as const;
const worker = { projectId: pilot, authority: "worker", ...target } as const;
const stopped = (age = 50) => ({ source: "independent-operator", writersStopped: true, checkedAtMs: Date.now() - age } as const);
const insertTalk = `INSERT INTO "BuildTalk" (id,title,state,"updatedAt") VALUES ('new','Late','queued',now())`;
const insertJob = `INSERT INTO "BuildJob" (id,key,state,spec,"updatedAt") VALUES ('new','new','approved','{}',now())`;
const unsent = `UPDATE "BuildTalk" SET messages = '[{"role":"owner","sent":false}]' WHERE id = 'talk'`;
const revoke = `UPDATE "BuildProjectMember" SET "revokedAt" = now() WHERE "userId" = 'owner'`;
const watch = `UPDATE "BuildNode" SET spec = '{"watch":{"status":"watching"}}' WHERE id = 'node'`;
const workflow = `UPDATE "BuildJob" SET checkpoint = '{"workflow":{"state":"queued"}}' WHERE id = 'job'`;

// Only a fresh socket-only cluster. Never accept a database URL from the environment.
const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("isolated worker admission", { skip: !bin }, async t => {
  const dir = mkdtempSync("/tmp/dearbuild-admission-db-");
  const pg = (cmd: string, ...args: string[]) => execFileSync(`${bin}/${cmd}`, args, {
    env: { NODE_ENV: "test", LC_ALL: "C", PATH: process.env.PATH, HOME: dir }, encoding: "utf8", cwd: process.cwd(),
  });
  const sql = (...args: string[]) => pg("psql", "-XqAt", "-h", dir, "-p", "55435", "-U", "fixture", "-d", "postgres", "-v", "ON_ERROR_STOP=1", ...args).trim();
  const run = (query: string) => sql("-c", query);
  const db = new PrismaClient({ datasourceUrl: `postgresql://fixture@localhost:55435/postgres?host=${encodeURIComponent(dir)}&connection_limit=6` });
  let started = false;
  t.after(async () => {
    await db.$disconnect();
    if (started) pg("pg_ctl", "-D", dir + "/db", "-m", "immediate", "-w", "stop");
    rmSync(dir, { recursive: true, force: true });
  });
  pg("initdb", "-D", dir + "/db", "--username=fixture", "--encoding=UTF8", "--no-locale", "--auth=trust");
  pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-o", `-k ${dir} -h '' -p 55435`, "-w", "start");
  started = true;
  run(`CREATE TYPE "AuthRealm" AS ENUM ('estio','substo');
    CREATE TYPE "PlatformRole" AS ENUM ('STANDARD','PLATFORM_ADMIN');
    CREATE TABLE "User" (id text PRIMARY KEY, "authRealm" "AuthRealm", "platformRole" "PlatformRole", "clerkId" text)`);
  for (const migration of ["20261103120000_build_workspace", "20261104120000_build_talk", "20261219311000_dearbuild_project_foundation"]) {
    sql("-f", `prisma/migrations/${migration}/migration.sql`);
  }
  function seed() {
    run(`TRUNCATE "BuildControl","BuildJob","BuildTalk","BuildNode","BuildEdge","BuildProjectMember","User";
      INSERT INTO "User" VALUES ('owner','estio','PLATFORM_ADMIN','clerk');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','owner','OWNER');
      INSERT INTO "BuildControl" VALUES ('build',true,7,'[{"enabled":false}]',
        '{"memory":[{"pinned":true}],"id":"mac","head":"${target.revision}","daily":{"enabled":false},"autoApprove":{"mode":"off"}}',now());
      INSERT INTO "BuildNode" VALUES ('node',5,'{"watch":{"status":"adopted"}}',now());
      INSERT INTO "BuildJob" (id,key,state,spec,approval,checkpoint,"updatedAt") VALUES
        ('job','key','done','{}','{"revision":7}','{"workflow":{"state":"done","stopped":true},"merge":{"state":"merged"}}',now()),
        ('past','past','external-done','{}',NULL,NULL,now());
      INSERT INTO "BuildTalk" (id,title,state,messages,"updatedAt") VALUES ('talk','History','archived','[{"role":"owner","sent":true}]',now())`);
  }
  const tables = ["User","BuildProject","BuildProjectMember","BuildRepository","BuildEdition","BuildOrigin","BuildControl","BuildJob","BuildTalk","BuildNode","BuildEdge"];
  function snapshot(omitSlot = false) {
    return run(tables.map(table => {
      const row = omitSlot && table === "BuildControl" ? "to_jsonb(t) #- '{worker,workerAdmission}'" : "to_jsonb(t)";
      return `SELECT jsonb_agg(${row} ORDER BY to_jsonb(t)) FROM "${table}" t`;
    }).join(";"));
  }
  const inspection = () => JSON.parse(sql("-f", "scripts/build-worker-readiness.sql"));
  const slot = () => JSON.parse(run(`SELECT worker->'workerAdmission' FROM "BuildControl" WHERE id='build'`));
  async function denied(fn: () => Promise<unknown>) {
    const before = snapshot();
    await assert.rejects(fn);
    assert.equal(snapshot(), before);
  }
  const authorize = () => authorizeWorkerStart(db, owner, target, stopped());
  const start = (id: string) => admitWorkerStart(db, worker, id);

  await t.test("one winner, retained approvals, exact receipt, replay and stale metadata", async () => {
    seed();
    const before = snapshot(true);
    assert.equal(inspection().retained, 1);
    const { authorizationId, expiresAtMs } = await authorize();
    const pending = slot();
    await denied(authorize);
    const attempts = await Promise.allSettled([start(authorizationId), start(authorizationId)]);
    const winners = attempts.filter(a => a.status === "fulfilled");
    assert.equal(winners.length, 1);
    const receipt = slot();
    assert.deepEqual(winners[0].value, { receiptId: receipt.receiptId, expiresAtMs });
    const receiptVersion = run(`SELECT xmin::text FROM "BuildControl" WHERE id='build'`);
    assert.deepEqual(receipt, { ...pending, state: "admitted", receiptId: receipt.receiptId, admittedAtMs: receipt.admittedAtMs, receiptVersion });
    assert.ok(receipt.issuedAtMs <= receipt.admittedAtMs && receipt.admittedAtMs < expiresAtMs);
    assert.equal(snapshot(true), before);
    await denied(() => start(authorizationId));
    await denied(authorize);
    await revokeWorkerStart(db, owner, authorizationId);
    assert.equal(slot().state, "revoked");
    await db.$executeRaw`UPDATE "BuildControl" SET worker = jsonb_set(worker, '{workerAdmission}', ${JSON.stringify(pending)}::jsonb)`;
    await denied(() => start(authorizationId));
  });

  await t.test("reject wrong authority, scope, revision, config, fabricated evidence and identity", async () => {
    seed();
    await denied(() => start("unauthorized"));
    for (const change of [{ authority: "worker" }, { projectId: "other" }, { projectId: undefined }, { host: "substo" },
      { impersonating: true }, { clerkUserId: "other" }, { internalUserId: "other" }]) {
      await denied(() => authorizeWorkerStart(db, { ...owner, ...change } as typeof owner, target, stopped()));
    }
    for (const evidence of [undefined, stopped(-5000), stopped(61000), { ...stopped(), source: "worker" }, { ...stopped(), writersStopped: false }]) {
      await denied(() => authorizeWorkerStart(db, owner, target, evidence as ReturnType<typeof stopped>));
    }
    await denied(() => authorizeWorkerStart(db, owner, { ...target, revision: "a".repeat(7) }, stopped()));
    await denied(() => authorizeWorkerStart(db, owner, { ...target, revision: "e".repeat(40) }, stopped()));
    const { authorizationId } = await authorize();
    for (const change of [{ authority: "owner" }, { projectId: "other" }, { projectId: undefined }, { workerId: "other" },
      { revision: "c".repeat(40) }, { configDigest: "d".repeat(64) }, { approved: true, jobs: 0 }]) {
      await denied(() => admitWorkerStart(db, { ...worker, ...change } as typeof worker, authorizationId));
    }
    await denied(() => start("different"));
    await denied(() => revokeWorkerStart(db, worker as unknown as typeof owner, authorizationId));
    await revokeWorkerStart(db, owner, authorizationId);
    await denied(() => start(authorizationId));
    const replacement = await authorize();
    await denied(() => start(authorizationId));
    await start(replacement.authorizationId);
  });

  for (const [name, change] of Object.entries({
    reviewer: `UPDATE "BuildProjectMember" SET role='REVIEWER'`, revocation: revoke,
    demotion: `UPDATE "User" SET "platformRole"='STANDARD'`, realm: `UPDATE "User" SET "authRealm"='substo'`,
    missing: `DELETE FROM "BuildProjectMember"`,
  })) await t.test(`recheck owner at use and issuance after ${name}`, async () => {
    seed();
    const { authorizationId } = await authorize();
    run(change);
    await denied(() => start(authorizationId));
    run(`UPDATE "BuildControl" SET worker=worker-'workerAdmission'`);
    await denied(authorize);
  });

  await t.test("expired grant and revoked then restored owner cannot admit", async () => {
    seed();
    const grant = await authorizeWorkerStart(db, owner, target, stopped(59000));
    run("SELECT pg_sleep(1.05)");
    await denied(() => start(grant.authorizationId));
    const next = await authorize();
    run(`${revoke}; UPDATE "BuildProjectMember" SET "revokedAt"=NULL`);
    await denied(() => start(next.authorizationId));
  });

  const blockers = {
    jobs: [insertJob, `UPDATE "BuildJob" SET state='unknown'`],
    approvals: [`UPDATE "BuildJob" SET state='review' WHERE id='job'`],
    leases: [`UPDATE "BuildJob" SET "leaseToken"='held' WHERE id='job'`],
    expired: [`UPDATE "BuildJob" SET "leaseUntil"='2001-01-01' WHERE id='job'`, `UPDATE "BuildJob" SET state='blocked-lease-expired'`],
    actions: [workflow, `UPDATE "BuildJob" SET checkpoint='{"workflow":{"state":"done"}}'`,
      `UPDATE "BuildJob" SET checkpoint='{"merge":{"state":"queued"}}'`, `UPDATE "BuildJob" SET checkpoint='[]'`],
    talks: [insertTalk, `UPDATE "BuildTalk" SET state='execution'`],
    unsent: [unsent, `UPDATE "BuildTalk" SET messages='{}'`],
    watches: [watch, `UPDATE "BuildNode" SET spec='{"watch":{}}'`],
    grants: [`UPDATE "BuildControl" SET profiles='[{"enabled":true}]'`,
      `UPDATE "BuildControl" SET worker='{"daily":{"enabled":true}}'`, `UPDATE "BuildControl" SET worker='{"autoApprove":{"mode":"on"}}'`],
    paused: [`UPDATE "BuildControl" SET paused=false`],
    controls: [`DELETE FROM "BuildControl"`, `INSERT INTO "BuildControl" (id,"updatedAt") VALUES ('other',now())`],
  };
  for (const [key, changes] of Object.entries(blockers)) await t.test(`late blocker matches full SQL — ${key}`, async () => {
    for (const change of changes) {
      seed();
      const { authorizationId } = await authorize();
      run(change);
      const value = inspection()[key];
      assert.ok(key === "controls" ? value !== 1 : key === "paused" ? value === false : value > 0);
      await denied(() => start(authorizationId));
      await denied(authorize);
    }
  });

  await t.test("direct writes in flight and the existing Build lock exclude starts", async () => {
    seed();
    const { authorizationId } = await authorize();
    for (const write of [insertTalk, unsent, insertJob, workflow, watch, revoke, "SELECT pg_advisory_xact_lock(741903211)"]) {
      await assert.rejects(db.$transaction(async tx => {
        await tx.$executeRawUnsafe(write);
        await denied(() => start(authorizationId));
        throw new Error("undo fixture write");
      }), /undo fixture write/);
    }
    await start(authorizationId);
  });

  await t.test("writers cannot commit across admission, rollback preserves the grant", async () => {
    seed();
    const { authorizationId } = await authorize();
    const before = snapshot();
    // Interpose only at the commit boundary of a real Prisma transaction.
    const abortBeforeCommit = (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      db.$transaction(async tx => {
        await fn(tx);
        const [row] = await tx.$queryRaw<{ state: string }[]>`SELECT worker #>> '{workerAdmission,state}' AS state FROM public."BuildControl"`;
        assert.equal(row.state, "admitted");
        for (const write of [insertTalk, unsent, insertJob, workflow, watch, revoke]) {
          await assert.rejects(db.$transaction(async other => {
            await other.$executeRaw`SET LOCAL lock_timeout = '50ms'`;
            await other.$executeRawUnsafe(write);
          }), /55P03|lock timeout/);
        }
        throw new Error("abort before commit");
      });
    const abort = new Proxy(db, {
      get: (client, key) => key === "$transaction" ? abortBeforeCommit : Reflect.get(client, key),
    });
    await assert.rejects(admitWorkerStart(abort, worker, authorizationId), /abort before commit/);
    assert.equal(snapshot(), before);
    await start(authorizationId);
  });

  await t.test("overflow cannot hide work or acquire unbounded locks", async () => {
    seed();
    const { authorizationId } = await authorize();
    run(`INSERT INTO "BuildJob" (id,key,state,spec,"updatedAt")
      SELECT i::text,i::text,'done','{}',now() FROM generate_series(1,201) i`);
    assert.equal(inspection().jobs, 0);
    await denied(() => start(authorizationId));
    run(insertJob);
    await denied(() => start(authorizationId));
  });

  await t.test("corrupt control metadata and malformed policy never become empty defaults", async () => {
    for (const change of [
      `UPDATE "BuildControl" SET worker = '{"workerAdmission":null}'`,
      `UPDATE "BuildControl" SET worker = '[]'`,
      `UPDATE "BuildControl" SET profiles = '{}'`,
    ]) {
      seed();
      run(change);
      await denied(authorize);
    }
  });

  await t.test("a missing project FK disables admission", async () => {
    seed();
    const { authorizationId } = await authorize();
    run(`ALTER TABLE "BuildTalk" DROP CONSTRAINT "BuildTalk_projectId_fkey"`);
    await denied(() => start(authorizationId));
    run(`ALTER TABLE "BuildTalk" ADD CONSTRAINT "BuildTalk_projectId_fkey"
      FOREIGN KEY ("projectId") REFERENCES "BuildProject"(id) ON DELETE RESTRICT ON UPDATE RESTRICT`);
    await start(authorizationId);
  });

  await t.test("foreign blockers do not affect the pilot or receive its metadata", async () => {
    seed();
    run(`ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only";
      INSERT INTO "BuildProject" VALUES ('other','Synthetic');
      INSERT INTO "BuildControl" VALUES ('other',false,2,'[]','{}',now(),'other');
      INSERT INTO "BuildJob" (id,key,state,spec,"updatedAt","projectId") VALUES ('foreign','foreign','working','{}',now(),'other');
      INSERT INTO "BuildTalk" (id,title,state,"updatedAt","projectId") VALUES ('foreign','Other','queued',now(),'other')`);
    const before = snapshot(true);
    await start((await authorize()).authorizationId);
    assert.equal(snapshot(true), before);
    assert.equal(run(`SELECT worker FROM "BuildControl" WHERE "projectId"='other'`), "{}");
  });
});
