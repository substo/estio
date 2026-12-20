import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import test from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { projectForDatabaseOperator, type BuildProjectContext } from "./project-access";
import { admitWorkerStart, authorizeWorkerStart, revokeWorkerStart } from "./worker-admission";

const target = { workerId: "mac", revision: "a".repeat(40), configDigest: "b".repeat(64) };
const project = projectForDatabaseOperator();
const owner = { authority: "owner", internalUserId: "owner", clerkUserId: "clerk", host: "estio", impersonating: false } as const;
const worker = { authority: "worker", ...target } as const;
const stopped = (age = 50) => ({ source: "independent-operator", writersStopped: true, checkedAtMs: Date.now() - age } as const);
const insertTalk = `INSERT INTO "BuildTalk" (id,title,state,"updatedAt") VALUES ('new','Late','queued',now())`;
const insertJob = `INSERT INTO "BuildJob" (id,key,state,spec,"updatedAt") VALUES ('new','new','approved','{}',now())`;
const unsent = `UPDATE "BuildTalk" SET messages = '[{"role":"owner","sent":false}]' WHERE id = 'talk'`;
const revoke = `UPDATE "BuildProjectMember" SET "revokedAt" = now() WHERE "userId" = 'owner'`;
const watch = `UPDATE "BuildNode" SET spec = '{"watch":{"status":"watching"}}' WHERE id = 'node'`;
const directWrites = [insertTalk, unsent, insertJob, watch,
  `DELETE FROM "BuildTalk" WHERE id='talk'`, `DELETE FROM "BuildNode" WHERE id='node'`,
  `DELETE FROM "BuildJob" WHERE id='past'`, `UPDATE "BuildControl" SET paused=false WHERE id='build'`];
const workflow = `UPDATE "BuildJob" SET checkpoint = '{"workflow":{"state":"queued"}}' WHERE id = 'job'`;

// Only a fresh socket-only cluster. Never accept a database URL from the environment.
const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("isolated worker admission", { skip: !bin }, async t => {
  const dir = mkdtempSync("/tmp/dearbuild-admission-db-");
  const pg = (cmd: string, ...args: string[]) => execFileSync(`${bin}/${cmd}`, args, {
    stdio: "pipe", env: { NODE_ENV: "test", LC_ALL: "C", PATH: process.env.PATH, HOME: dir }, encoding: "utf8", cwd: process.cwd(),
  });
  const socket = ["-h", dir, "-p", "55435", "-U", "fixture"];
  const sql = (...args: string[]) => pg("psql", "-XqAt", ...socket, "-d", "postgres", "-v", "ON_ERROR_STOP=1", ...args).trim();
  const run = (query: string) => sql("-c", query);
  const url = (role: string, database = "postgres") =>
    `postgresql://${role}@localhost:55435/${database}?host=${encodeURIComponent(dir)}&connection_limit=6`;
  const db = new PrismaClient({ datasourceUrl: url("admission") });
  const writer = new PrismaClient({ datasourceUrl: url("legacy") });
  let started = false;
  t.after(async () => {
    try { await Promise.all([db.$disconnect(), writer.$disconnect()]); }
    finally {
      if (started) pg("pg_ctl", "-D", dir + "/db", "-m", "immediate", "-w", "stop");
      rmSync(dir, { recursive: true, force: true });
    }
  });
  pg("initdb", "-D", dir + "/db", "--username=fixture", "--encoding=UTF8", "--no-locale", "--auth=trust");
  pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-o", `-k ${dir} -h '' -p 55435`, "-w", "start");
  started = true;
  assert.equal(run("SHOW listen_addresses"), "");
  run(`CREATE TYPE "AuthRealm" AS ENUM ('estio','substo');
    CREATE TYPE "PlatformRole" AS ENUM ('STANDARD','PLATFORM_ADMIN');
    CREATE TABLE "User" (id text PRIMARY KEY, "authRealm" "AuthRealm", "platformRole" "PlatformRole", "clerkId" text)`);
  for (const migration of ["20261103120000_build_workspace", "20261104120000_build_talk", "20261219311000_dearbuild_project_foundation"]) {
    sql("-f", `prisma/migrations/${migration}/migration.sql`);
  }
  const migration = readFileSync("prisma/migrations/20261219312000_dearbuild_worker_admission/migration.sql", "utf8");
  run(`CREATE ROLE legacy LOGIN;
    CREATE ROLE admission LOGIN;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "BuildControl","BuildJob","BuildTalk","BuildNode","BuildEdge" TO legacy;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO admission;
    GRANT UPDATE ON "BuildControl","BuildProject","BuildProjectMember","User" TO admission`);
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
  function snapshot(omitSlot = false, database = "postgres") {
    return sql("-d", database, "-c", tables.map(table => {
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
  const authorize = () => authorizeWorkerStart(db, project, owner, target, stopped());
  const start = (id: string) => admitWorkerStart(db, project, worker, id);

  await t.test("absent protection, migration rollback, preserved data and restored guards", async () => {
    seed();
    run(`INSERT INTO "BuildNode" VALUES ('linked',7,'{}',now());
         INSERT INTO "BuildEdge" VALUES ('link','node','linked','uses','{"source":"test"}')`);
    const before = snapshot();
    await denied(authorize);
    assert.throws(() => run(migration.replace("COMMIT;", "SELECT 1/0; COMMIT;")), /division by zero/);
    assert.equal(run("SELECT to_regprocedure('public.build_guard_project_write()') IS NULL"), "t");
    assert.equal(snapshot(), before);
    run(migration);
    assert.equal(snapshot(), before);
    pg("pg_dump", ...socket, "-Fc", "-f", dir + "/guard.dump", "postgres");
    pg("createdb", ...socket, "restored");
    pg("pg_restore", ...socket, "-e", "-d", "restored", dir + "/guard.dump");
    assert.equal(snapshot(false, "restored"), before);
    for (const name of ["postgres", "restored"]) {
      const current = new PrismaClient({ datasourceUrl: url("admission", name) });
      const restricted = new PrismaClient({ datasourceUrl: url("legacy", name) });
      try {
        await assert.rejects(restricted.buildProject.count(), /permission denied/);
        const { authorizationId } = await authorizeWorkerStart(current, project, owner, target, stopped());
        await restricted.$transaction(async tx => {
          await tx.buildNode.update({ where: { projectId_id: { projectId: project.projectId, id: "node" } }, data: { revision: 6 } });
          await assert.rejects(admitWorkerStart(current, project, worker, authorizationId), /55P03|could not obtain lock/);
        });
        await restricted.$executeRawUnsafe(insertTalk);
        await assert.rejects(admitWorkerStart(current, project, worker, authorizationId));
        await restricted.buildTalk.delete({ where: { id: "new" } });
        await admitWorkerStart(current, project, worker, authorizationId);
        assert.equal(sql("-d", name, "-c", `SELECT count(*) FROM pg_constraint WHERE conname='BuildProject_pilot_only'`), "1");
      } finally {
        await Promise.all([current.$disconnect(), restricted.$disconnect()]);
      }
    }
  });

  // Use only a privately generated pre-project Prisma client (see worker-admission.md).
  const legacyClient = process.env.DEARBUILD_TEST_LEGACY_CLIENT;
  await t.test("pre-project Prisma can still write all five tables after migration and restore", { skip: !legacyClient }, async () => {
    const { PrismaClient: Legacy } = require(legacyClient!) as typeof import("@prisma/client");
    for (const name of ["postgres", "restored"]) {
      const old = new Legacy({ datasourceUrl: url("legacy", name) });
      const current = new PrismaClient({ datasourceUrl: url("admission", name) });
      try {
        assert.equal("buildProject" in old, false);
        await old.buildControl.update({ where: { id: "build" }, data: { revision: { increment: 1 } } });
        await old.buildNode.createMany({ data: [{ id: "a", spec: {} }, { id: "b", spec: {} }] });
        await old.buildEdge.create({ data: { fromId: "a", toId: "b", kind: "uses", evidence: {} } });
        await old.buildJob.create({ data: { key: "legacy", state: "done", spec: {} } });
        await old.buildTalk.create({ data: { id: "legacy", title: "History", state: "archived" } });
        const previous = await current.buildControl.findUniqueOrThrow({ where: { id: "build" } });
        const { workerAdmission } = previous.worker as { workerAdmission: { authorizationId: string } };
        await revokeWorkerStart(current, project, owner, workerAdmission.authorizationId);
        const { authorizationId } = await authorizeWorkerStart(current, project, owner, target, stopped());
        await old.$transaction(async tx => {
          await tx.buildJob.update({ where: { key: "legacy" }, data: { state: "working" } });
          await assert.rejects(admitWorkerStart(current, project, worker, authorizationId), /55P03|could not obtain lock/);
        });
        await assert.rejects(admitWorkerStart(current, project, worker, authorizationId));
        await old.buildJob.delete({ where: { key: "legacy" } });
        await admitWorkerStart(current, project, worker, authorizationId);
      } finally {
        await Promise.all([old.$disconnect(), current.$disconnect()]);
      }
    }
  });

  await t.test("reject missing, copied or forged server context before database access", async () => {
    for (const fake of [null, undefined, "estio-pilot", { ...project }, { projectId: "other" }] as BuildProjectContext[]) {
      await assert.rejects(authorizeWorkerStart(db, fake, owner, target, stopped()), /Invalid Build project/);
      await assert.rejects(admitWorkerStart(db, fake, worker, "id"), /Invalid Build project/);
      await assert.rejects(revokeWorkerStart(db, fake, owner, "id"), /Invalid Build project/);
    }
  });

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
    await revokeWorkerStart(db, project, owner, authorizationId);
    assert.equal(slot().state, "revoked");
    await db.$executeRaw`UPDATE "BuildControl" SET worker = jsonb_set(worker, '{workerAdmission}', ${JSON.stringify(pending)}::jsonb)`;
    await denied(() => start(authorizationId));
  });

  await t.test("reject wrong authority, scope, revision, config, fabricated evidence and identity", async () => {
    seed();
    await denied(() => start("unauthorized"));
    for (const change of [{ authority: "worker" }, { projectId: "other" }, { projectId: undefined }, { host: "substo" },
      { impersonating: true }, { clerkUserId: "other" }, { internalUserId: "other" }]) {
      await denied(() => authorizeWorkerStart(db, project, { ...owner, ...change } as typeof owner, target, stopped()));
    }
    for (const evidence of [undefined, stopped(-5000), stopped(61000), { ...stopped(), source: "worker" }, { ...stopped(), writersStopped: false }]) {
      await denied(() => authorizeWorkerStart(db, project, owner, target, evidence as ReturnType<typeof stopped>));
    }
    await denied(() => authorizeWorkerStart(db, project, owner, { ...target, revision: "a".repeat(7) }, stopped()));
    await denied(() => authorizeWorkerStart(db, project, owner, { ...target, revision: "e".repeat(40) }, stopped()));
    const { authorizationId } = await authorize();
    for (const change of [{ authority: "owner" }, { projectId: "other" }, { projectId: undefined }, { workerId: "other" },
      { revision: "c".repeat(40) }, { configDigest: "d".repeat(64) }, { approved: true, jobs: 0 }]) {
      await denied(() => admitWorkerStart(db, project, { ...worker, ...change } as typeof worker, authorizationId));
    }
    await denied(() => start("different"));
    await denied(() => revokeWorkerStart(db, project, worker as unknown as typeof owner, authorizationId));
    await revokeWorkerStart(db, project, owner, authorizationId);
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
    const grant = await authorizeWorkerStart(db, project, owner, target, stopped(59000));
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
    for (const write of [...directWrites, workflow, revoke, "SELECT pg_advisory_xact_lock(741903211)"]) {
      await assert.rejects((write === revoke ? db : writer).$transaction(async tx => {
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
        // A read with its own row lock still succeeds. Admission locks no inventory rows.
        await writer.$queryRaw`SELECT id FROM "BuildNode" WHERE id='node' FOR UPDATE NOWAIT`;
        for (const write of [...directWrites, workflow, revoke]) {
          await assert.rejects((write === revoke ? db : writer).$transaction(async other => {
            await other.$executeRaw`SET LOCAL lock_timeout = '50ms'`;
            await other.$executeRawUnsafe(write);
          }), /55P03|lock timeout/);
        }
        throw new Error("abort before commit");
      });
    const abort = new Proxy(db, {
      get: (client, key) => key === "$transaction" ? abortBeforeCommit : Reflect.get(client, key),
    });
    await assert.rejects(admitWorkerStart(abort, project, worker, authorizationId), /abort before commit/);
    assert.equal(snapshot(), before);
    await start(authorizationId);
  });

  await t.test("a lost acknowledgement never returns success or consumes the grant twice", async () => {
    seed();
    const { authorizationId } = await authorize();
    let attempts = 0;
    const uncertain = new Proxy(db, {
      get: (client, key) => key === "$transaction" ? async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        attempts++;
        await db.$transaction(fn);
        throw new Error("lost acknowledgement");
      } : Reflect.get(client, key),
    });
    await assert.rejects(admitWorkerStart(uncertain, project, worker, authorizationId), /lost acknowledgement/);
    assert.equal(attempts, 1);
    assert.equal(slot().state, "admitted");
    await denied(() => start(authorizationId));
  });

  for (const count of [32, 33, 2432]) await t.test(`clear ledger with ${count} nodes and retained history`, async () => {
    seed();
    run(`INSERT INTO "BuildNode" (id,spec,"updatedAt")
        SELECT 'n'||i,'{}',now() FROM generate_series(2,${count}) i;
      INSERT INTO "BuildJob" (id,key,state,spec,"updatedAt")
        SELECT 'j'||i,'j'||i,'done','{}',now() FROM generate_series(1,201) i;
      INSERT INTO "BuildTalk" (id,title,state,"updatedAt")
        SELECT 't'||i,'History','archived',now() FROM generate_series(1,51) i`);
    assert.equal(run(`SELECT count(*) FROM "BuildNode"`), String(count));
    assert.equal(inspection().jobs, 0);
    const before = snapshot(true);
    const { authorizationId } = await authorize();
    if (count === 2432) {
      for (const [change, undo] of [
        [watch.replace("'node'", "'n2432'"), `UPDATE "BuildNode" SET spec='{}' WHERE id='n2432'`],
        [workflow.replace("'job'", "'j201'"), `UPDATE "BuildJob" SET checkpoint=NULL WHERE id='j201'`],
        [unsent.replace("'talk'", "'t51'"), `UPDATE "BuildTalk" SET messages='[]' WHERE id='t51'`],
      ]) {
        assert.equal(await writer.$executeRawUnsafe(change), 1);
        await denied(() => start(authorizationId));
        assert.equal(await writer.$executeRawUnsafe(undo), 1);
      }
    }
    const results = await Promise.allSettled([start(authorizationId), start(authorizationId)]);
    assert.equal(results.filter(a => a.status === "fulfilled").length, 1);
    assert.equal(snapshot(true), before);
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

  await t.test("disabled, missing, partial and ineffective triggers deny admission", async () => {
    seed();
    const { authorizationId } = await authorize();
    for (const table of ["BuildNode", "BuildJob", "BuildTalk", "BuildControl", "BuildEdge"]) {
      run(`ALTER TABLE "${table}" DISABLE TRIGGER build_guard_write`);
      await denied(() => start(authorizationId));
      run(`ALTER TABLE "${table}" ENABLE TRIGGER build_guard_write`);
    }
    const drop = 'DROP TRIGGER build_guard_write ON "BuildJob"';
    const create = (events: string) => `CREATE TRIGGER build_guard_write AFTER ${events} ON "BuildJob"
      FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write()`;
    run(drop);
    await denied(() => start(authorizationId));
    for (const events of ["INSERT OR DELETE", "INSERT OR DELETE OR UPDATE OF state"]) {
      run(create(events));
      await denied(() => start(authorizationId));
      run(drop);
    }
    run(create("INSERT OR UPDATE OR DELETE"));
    const original = run("SELECT pg_get_functiondef('public.build_guard_project_write()'::regprocedure)");
    run(original.replace(/BEGIN[^]*?END;/, "BEGIN RETURN NULL; END;"));
    await denied(() => start(authorizationId));
    run(original);
    await start(authorizationId);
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

  await t.test("two direct writers can share the project row", async () => {
    seed();
    await writer.$transaction(async tx => {
      await tx.$executeRawUnsafe(unsent);
      await writer.$transaction(async other => {
        await other.$executeRaw`SET LOCAL lock_timeout = '150ms'`;
        await other.$executeRawUnsafe(workflow);
      });
    });
    assert.equal(inspection().unsent, 1);
    assert.equal(inspection().actions, 1);
  });

  await t.test("foreign writers remain independent and moves guard both projects", async () => {
    seed();
    run(`ALTER TABLE "BuildProject" DROP CONSTRAINT "BuildProject_pilot_only";
      INSERT INTO "BuildProject" VALUES ('other','Synthetic');
      INSERT INTO "BuildControl" VALUES ('other',false,2,'[]','{}',now(),'other');
      INSERT INTO "BuildJob" (id,key,state,spec,"updatedAt","projectId") VALUES ('foreign','foreign','working','{}',now(),'other');
      INSERT INTO "BuildTalk" (id,title,state,"updatedAt","projectId") VALUES ('foreign','Other','queued',now(),'other')`);
    const { authorizationId } = await authorize();
    const moves = [
      `UPDATE "BuildTalk" SET "projectId"='other' WHERE id='talk'`,
      `UPDATE "BuildTalk" SET "projectId"='estio-pilot' WHERE id='foreign'`,
    ];
    for (const move of moves) {
      await assert.rejects(writer.$transaction(async tx => {
        assert.equal(await tx.$executeRawUnsafe(move), 1);
        await assert.rejects(start(authorizationId), /55P03|could not obtain lock/);
        throw new Error("undo move");
      }), /undo move/);
    }
    // Hold the pilot guard through the receipt write. Foreign writes still commit.
    const checkCommit = (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      db.$transaction(async tx => {
        const receipt = await fn(tx);
        for (const move of moves) {
          await assert.rejects(writer.$transaction(async other => {
            await other.$executeRaw`SET LOCAL lock_timeout = '50ms'`;
            await other.$executeRawUnsafe(move);
          }), /55P03|lock timeout/);
        }
        await writer.$transaction(async other => {
          await other.$executeRaw`SET LOCAL lock_timeout = '150ms'`;
          await other.buildTalk.update({ where: { id: "foreign" }, data: { title: "Updated" } });
          await other.buildNode.create({ data: { id: "foreign", projectId: "other", spec: {} } });
        });
        return receipt;
      });
    const guarded = new Proxy(db, { get: (client, key) => key === "$transaction" ? checkCommit : Reflect.get(client, key) });
    await writer.$transaction(async tx => {
      await tx.buildJob.update({ where: { id: "foreign" }, data: { state: "approved" } });
      await admitWorkerStart(guarded, project, worker, authorizationId);
    });
    assert.equal(slot().state, "admitted");
    assert.equal(run(`SELECT worker FROM "BuildControl" WHERE "projectId"='other'`), "{}");
  });
});
