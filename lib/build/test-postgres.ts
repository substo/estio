import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { TestContext } from "node:test";
import type { BuildReviewNote } from "@prisma/client";

// Compare every original field with a client generated before selectionSource.
export function legacyNoteFields({ selectionSource, ...original }: BuildReviewNote) {
  assert.equal(selectionSource, null);
  return original;
}

// Never accept a database URL. Each test process gets its own private Unix socket.
export async function buildTestDatabase(t: TestContext, bin: string, restrictedOwner: boolean | "admission" = false,
  webLogin?: "serving") {
  assert.equal(globalThis.prisma, undefined, "Run this fixture in a fresh test process");
  const dir = mkdtempSync("/tmp/dearbuild-test-");
  const pg = (cmd: string, ...args: string[]) => execFileSync(`${bin}/${cmd}`, args, { env: { NODE_ENV: "test", LC_ALL: "C", PATH: process.env.PATH } });
  let started = false;
  let disconnect: (() => Promise<void>) | undefined;
  t.after(async () => {
    try { await disconnect?.(); }
    finally {
      if (started) pg("pg_ctl", "-D", dir + "/db", "-m", "immediate", "-w", "stop");
      rmSync(dir, { recursive: true, force: true });
    }
  });
  pg("initdb", "-D", dir + "/db", "--username=fixture", "--encoding=UTF8", "--no-locale", "--auth=trust");
  pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-o", `-k ${dir} -h '' -p 55439`, "-w", "start");
  started = true;
  const socket = ["-h", dir, "-p", "55439", "-U", "fixture"];
  const sql = (...args: string[]) => pg("psql", "-X", ...socket, "-d", "postgres", "-v", "ON_ERROR_STOP=1", ...args);
  const owner = restrictedOwner ? ["-c", "SET ROLE fixture_owner"] : [];
  if (restrictedOwner) sql("-c", `CREATE ROLE fixture_owner NOLOGIN;
    GRANT CREATE ON SCHEMA public TO fixture_owner;
    CREATE ROLE serving LOGIN;
    ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO serving`);
  sql(...owner, "-c", 'CREATE TABLE "User" (id text PRIMARY KEY)');
  for (const migration of [
    "20261103120000_build_workspace",
    "20261104120000_build_talk",
    "20261219311000_dearbuild_project_foundation",
    "20261219312000_dearbuild_worker_admission",
    "20261219313000_dearbuild_product_memory",
    "20261219314000_dearbuild_review_grant",
    "20261219315000_dearbuild_review_note",
    "20261219316000_dearbuild_review_document",
    "20261219317000_dearbuild_review_note_association",
    "20261219318000_dearbuild_routing_inbox",
    "20261221160000_dearbuild_routing_dispatch",
    "20261222100000_dearbuild_routing_audit",
    "20261222110000_dearbuild_pin_correction",
    "20261220010000_dearbuild_review_launch",
    "20261220020000_dearbuild_review_guidance_consent",
    "20261220030000_dearbuild_guidance_storage_guard",
    "20261220040000_dearbuild_guidance_review",
  ]) {
    sql(...owner, "-f", `prisma/migrations/${migration}/migration.sql`);
  }
  const installAdmission = () =>
    sql(...owner, "-f", "prisma/migrations/20261220050000_dearbuild_publication_admission/migration.sql");
  const installGuidanceAdmission = () =>
    sql(...owner, "-f", "prisma/migrations/20261220060000_dearbuild_guidance_admission/migration.sql");
  if (restrictedOwner === "admission") {
    sql("-c", `CREATE ROLE estio_review_app LOGIN NOINHERIT;
      CREATE ROLE estio_review_operator LOGIN NOINHERIT;
      GRANT CREATE ON DATABASE postgres TO fixture_owner;
      GRANT SELECT, INSERT ON "User" TO estio_review_app;
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO estio_review_app;
      GRANT UPDATE ON "User", "BuildProjectMember", "BuildOrigin", "BuildEdition" TO estio_review_app;
      GRANT INSERT, DELETE, UPDATE ON "BuildReviewTicket", "BuildReviewLaunch" TO estio_review_app;
      GRANT INSERT ON "BuildReviewNote" TO estio_review_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner GRANT ALL ON TABLES TO estio_review_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner GRANT EXECUTE ON FUNCTIONS TO serving`);
    installAdmission();
  }
  sql(...owner, "-f", "prisma/migrations/20261220100000_dearbuild_reported_selection/migration.sql");
  const login = restrictedOwner === "admission" ? "estio_review_app" : "fixture";
  const url = `postgresql://${login}@127.0.0.1:55439/postgres?host=${encodeURIComponent(dir)}`;
  if (webLogin) assert.equal(restrictedOwner, "admission");
  process.env.DATABASE_URL = process.env.DIRECT_URL = webLogin ? url.replace("estio_review_app@", "serving@") : url;
  process.env.BUILD_RELEASE_MANIFEST = dir + "/absent";
  const { default: db } = await import("../db");
  disconnect = () => db.$disconnect();
  return { db, sql, url, dir, pg, socket, installAdmission, installGuidanceAdmission };
}

// Simulate only framework request context. Use the real gate, account query,
// server-issued actor and transactional role checks in every interactive fixture.
export async function buildTestAdmin(t: TestContext, fixture: Awaited<ReturnType<typeof buildTestDatabase>>, id = "owner") {
  fixture.sql("-c", `CREATE TYPE "AuthRealm" AS ENUM ('estio','substo');
    CREATE TYPE "PlatformRole" AS ENUM ('STANDARD','PLATFORM_ADMIN');
    ALTER TABLE "User" ADD COLUMN "authRealm" "AuthRealm", ADD COLUMN "platformRole" "PlatformRole", ADD COLUMN "clerkId" text;
    CREATE UNIQUE INDEX realm_clerk ON "User" ("authRealm", "clerkId")`);
  await fixture.db.$executeRaw`INSERT INTO "User" VALUES (${id},'estio','PLATFORM_ADMIN','clerk')`;
  // Mirror the production access migration. Middleware now checks this
  // separate permission before the DearBuild handler checks membership.
  fixture.sql("-c", `ALTER TABLE "User" ADD COLUMN email text, ADD COLUMN name text,
    ADD COLUMN "firstName" text, ADD COLUMN "lastName" text,
    ADD COLUMN "createdAt" timestamptz DEFAULT now();
    UPDATE "User" SET email='owner@example.invalid' WHERE "clerkId"='clerk'`);
  fixture.sql("-f","prisma/migrations/20261224080000_platform_access/migration.sql");
  // Keep the minimal User contract for callers that install their own profile.
  fixture.sql("-c", `ALTER TABLE "User" DROP COLUMN email, DROP COLUMN name,
    DROP COLUMN "firstName", DROP COLUMN "lastName", DROP COLUMN "createdAt"`);
  return signInTestAdmin(t);
}

// A fresh test process can sign in to the same disposable database without reseeding the account.
export async function signInTestAdmin(t: TestContext) {
  const session = { host: "estio.co", userId: "clerk", actor: null as object | null,
    isAuthenticated: true, sessionStatus: "active", tokenType: "session_token", sessionId: "fixture-session" };
  function mockModule(name: string, exports: object) {
    const path = require.resolve(name), previous = require.cache[path];
    require.cache[path] = { exports } as NodeModule;
    t.after(() => { if (previous) require.cache[path] = previous; else delete require.cache[path]; });
  }
  mockModule("server-only", {});
  mockModule("next/headers", { headers: async () => new Headers({ host: session.host }) });
  mockModule("@clerk/nextjs/server", { auth: async () => session });

  const { getAdminProject } = await import("./project-access");
  const signIn = async () => {
    const admin = await getAdminProject(new Request("https://estio.co/api/build", {
      method: "POST", headers: { host: "estio.co", origin: "https://estio.co" },
    }));
    assert.ok(admin);
    return admin;
  };
  return { session, signIn, admin: await signIn() };
}
