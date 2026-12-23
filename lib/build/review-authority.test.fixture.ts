import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { Prisma } from "@prisma/client";
import { buildTestAdmin, buildTestDatabase } from "./test-postgres";

export const origin = "https://estio.co";
export const endpoint = origin + "/api/build/review";
export const body = '{"routeTemplate":"/studio/library"}';
export const locationId = "private-location";
export const member = `INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','REVIEWER')`;
export const team = `INSERT INTO "UserLocationRole" VALUES ('team','private-admin','private-location','MEMBER','ASSIGNED_ONLY');
  INSERT INTO "_LocationToUser" VALUES ('private-location','private-admin')`;

// resolveActiveLocation loads a complete Location. Supply empty synthetic columns
// from the generated model so the fixture can run the actual Studio access path.
function locationColumns() {
  const model = Prisma.dmmf.datamodel.models.find(m => m.name === "Location")!;
  const types: Record<string, string> = {
    String: "text", DateTime: "timestamp", Boolean: "boolean", AuthRealm: '"AuthRealm"', Json: "jsonb",
  };
  return model.fields.filter(f => f.kind !== "object").map(f => {
    const type = types[f.type];
    assert.ok(type);
    const fallback = f.isList ? "[] DEFAULT '{}'" : f.type === "Boolean" ? " DEFAULT false"
      : f.type === "DateTime" ? " DEFAULT now()" : f.type === "String" ? " DEFAULT ''" : "";
    return `"${f.name}" ${type}${fallback}`;
  }).join(",");
}

export async function reviewFixture(t: TestContext, bin: string, restrictedOwner: boolean | "admission" | "reported" = false) {
  const fixture = restrictedOwner === "reported"
    ? await buildTestDatabase(t, bin, "admission", "serving")
    : await buildTestDatabase(t, bin, restrictedOwner);
  const { sql } = fixture;
  const admin = await buildTestAdmin(t, fixture, "private-admin");
  const session = Object.assign(admin.session, { sessionId: "private-session", tokenType: "session_token", isAuthenticated: true });
  const migration = readFileSync("prisma/migrations/20261028100000_studio_schema/migration.sql", "utf8");
  const profile = migration.match(/CREATE FUNCTION studio\.platform_require_active_profile\([\s\S]+?end; \$\$;/)?.[0];
  assert.ok(profile);
  sql("-c", `
    ALTER TABLE "User" ADD COLUMN "firstName" text, ADD COLUMN "lastName" text, ADD COLUMN phone text, ADD COLUMN "timeZone" text;
    CREATE TABLE "Location" (${locationColumns()}, PRIMARY KEY (id));
    CREATE TABLE "_LocationToUser" ("A" text REFERENCES "Location"(id), "B" text, PRIMARY KEY ("A","B"));
    CREATE TABLE "UserLocationRole" (id text PRIMARY KEY, "userId" text, "locationId" text REFERENCES "Location"(id), role text,
      "contactAccessScope" text, "createdAt" timestamp DEFAULT clock_timestamp());
    CREATE SCHEMA studio;
    CREATE TABLE studio.platform_profile_deletions (app text, clerk_user_id text, PRIMARY KEY (app,clerk_user_id));
    ${profile}
    INSERT INTO "Location" (id,"authRealm","isPlatformMaster") VALUES
      ('private-location','estio',true),('other-location','estio',false),('foreign','substo',false);
    CREATE TABLE effects (id int PRIMARY KEY, n int);
    INSERT INTO effects VALUES (1,0);`);

  let selected = [locationId];
  let ambient = new Headers({ host: session.host });
  // buildTestAdmin restores both framework modules at test teardown.
  Object.assign(require("next/headers"), {
    headers: async () => ambient,
    cookies: async () => ({
      getAll: (name: string) => name === "active_location_id" ? selected.map(value => ({ name, value })) : [],
      get: (name: string) => name === "active_location_id" && selected.length ? { name, value: selected[0] } : undefined,
    }),
  });
  const env = "DEARBUILD_REVIEW_ENVIRONMENT";
  const original = process.env[env];
  process.env[env] = "production";
  t.after(() => { if (original === undefined) delete process.env[env]; else process.env[env] = original; });

  function request(options: { url?: string; method?: string; headers?: Record<string, string | null>; body?: BodyInit | null } = {}) {
    const headers = new Headers({ host: "estio.co", origin, "content-type": "application/json", "x-studio-tenant": locationId });
    for (const [key, value] of Object.entries(options.headers ?? {})) {
      if (value === null) headers.delete(key); else headers.set(key, value);
    }
    ambient = new Headers(headers);
    return new Request(options.url ?? endpoint, { method: options.method ?? "POST", headers,
      body: options.body === undefined ? body : options.body, duplex: "half" } as RequestInit);
  }

  // Observe an actual blocked statement before changing authority. Use the same
  // blocker transaction for the change so premature authority locks fail quickly.
  async function blocked<T>(lock: string | ((tx: Prisma.TransactionClient) => Promise<void>),
    operation: () => Promise<T>, during: (tx: Prisma.TransactionClient) => Promise<void>) {
    let result!: Promise<T>;
    await fixture.db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
      if (typeof lock === "string") await tx.$executeRawUnsafe(lock);
      else await lock(tx);
      result = operation();
      void result.catch(() => {});
      for (let i = 0; i < 200; i++) {
        const waits = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (waits.length) return during(tx);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Review did not wait for the fixture lock");
    });
    return result;
  }

  return { ...fixture, ...admin, blocked, session, request, select: (...ids: string[]) => { selected = ids; },
    ambient: () => ambient, authority: await import("./review-authority") };
}

// Simulate the separate operator installation after the synthetic account
// and Location rows exist. Never give the Review login a write to either.
export function installReviewLocks(sql: Awaited<ReturnType<typeof reviewFixture>>["sql"]) {
  const operation = "review_access.lock_authority(text,text,text,boolean)";
  sql("-c", `
    ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner REVOKE EXECUTE ON FUNCTIONS FROM serving;
    GRANT SELECT, UPDATE ON "Location", "UserLocationRole", "_LocationToUser" TO fixture_owner;
    ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner REVOKE ALL ON TABLES FROM estio_review_app;
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM estio_review_app;
    GRANT SELECT (id,"authRealm","clerkId","platformRole",xmin) ON "User" TO estio_review_app;
    GRANT SELECT (id,"authRealm","createdAt",xmin) ON "Location" TO estio_review_app;
    GRANT SELECT ("projectId","userId",role,"revokedAt","reviewVersion",xmin) ON "BuildProjectMember" TO estio_review_app;
    GRANT SELECT ("projectId",origin,"editionKey",environment,xmin) ON "BuildOrigin" TO estio_review_app;
    GRANT SELECT ("projectId",key,xmin) ON "BuildEdition" TO estio_review_app;
    GRANT SELECT (id,"userId","locationId",role,"contactAccessScope","createdAt",xmin) ON "UserLocationRole" TO estio_review_app;
    GRANT SELECT ("A","B",xmin) ON "_LocationToUser" TO estio_review_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "BuildReviewTicket","BuildReviewLaunch" TO estio_review_app;
    GRANT SELECT, INSERT ON "BuildReviewNote" TO estio_review_app;`);
  sql("-c", "SET ROLE fixture_owner", "-f", "scripts/build/review-access.sql");
  for (const login of ["serving", "estio_review_app", "estio_review_operator"]) {
    for (const fn of ["review_access.ready()", operation]) {
      assert.equal(sql("-Atc", `SELECT has_function_privilege('${login}', '${fn}', 'EXECUTE')`).toString().trim(), "f");
    }
  }
  sql("-c", `GRANT USAGE ON SCHEMA review_access TO estio_review_app;
    GRANT EXECUTE ON FUNCTION review_access.ready(), ${operation} TO estio_review_app`);
}
