import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { PrismaClient, type Prisma, type BuildReviewGuidanceReview } from "@prisma/client";
import type { Publication } from "./release-publication";
import type { OwnerReviewDependencies } from "./review-guidance-owner";
import type { guidanceReviewFixture } from "./review-guidance.test.fixture";

export const role = "estio_guidance_review";
export const grant = `GRANT EXECUTE ON FUNCTION public.build_review_guidance(jsonb) TO ${role}`;

// Disposable cluster only. Owner-defined reads take the exact locks without
// granting UPDATE on identity or project tables. No receipt policy or bypass.
const permissions = `
  ${grant};
  GRANT SELECT (id,"authRealm","clerkId","platformRole",xmin) ON "User" TO ${role};
  GRANT SELECT ("projectId","userId",role,"revokedAt","reviewVersion") ON "BuildProjectMember" TO ${role};
  GRANT SELECT ("projectId",origin,"editionKey",environment,xmin) ON "BuildOrigin" TO ${role};
  GRANT SELECT ("projectId",key,xmin) ON "BuildEdition" TO ${role};
  GRANT SELECT (id,"projectId",revision,spec) ON "BuildNode" TO ${role};
  GRANT SELECT (id,"projectId","fromId","toId",kind,evidence) ON "BuildEdge" TO ${role};
  GRANT SELECT (id,"projectId",worker) ON "BuildControl" TO ${role};
  GRANT SELECT ON "BuildReviewNote","BuildReviewNoteAssociation","BuildReviewGuidanceConsent","BuildMemoryEvent" TO ${role};
  GRANT EXECUTE ON FUNCTION fixture_project(),fixture_owner_lock(text),fixture_receipt(uuid) TO ${role};`;

const helpers = `
  CREATE FUNCTION fixture_project() RETURNS SETOF int LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
    SELECT 1 FROM public."BuildProject" WHERE id='estio-pilot' FOR UPDATE $$;
  CREATE FUNCTION fixture_owner_lock(text) RETURNS SETOF int LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
    SELECT 1 FROM public."BuildProjectMember" m JOIN public."User" u ON u.id=m."userId"
      JOIN public."BuildOrigin" o USING ("projectId") JOIN public."BuildEdition" e USING ("projectId")
      WHERE m."projectId"='estio-pilot' AND u.id=$1 AND o.origin='https://estio.co'
        AND o.environment='production' AND e.key=o."editionKey" AND e.key='estio' FOR SHARE $$;
  CREATE FUNCTION fixture_receipt(uuid) RETURNS SETOF public."BuildReviewGuidanceReview" LANGUAGE sql SECURITY DEFINER
    SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
    SELECT * FROM public."BuildReviewGuidanceReview" WHERE "projectId"='estio-pilot' AND "consentId"=$1 $$;
  ALTER FUNCTION fixture_project() OWNER TO fixture_owner;
  ALTER FUNCTION fixture_owner_lock(text) OWNER TO fixture_owner;
  ALTER FUNCTION fixture_receipt(uuid) OWNER TO fixture_owner;
  REVOKE ALL ON FUNCTION fixture_project(),fixture_owner_lock(text),fixture_receipt(uuid) FROM PUBLIC;`;

const priorGrants = `GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
  GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
  GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator`;
const sampleGrant = `GRANT EXECUTE ON FUNCTION review_admission.sample_guidance() TO ${role}`;
const revokeSample = `REVOKE EXECUTE ON FUNCTION review_admission.sample_guidance() FROM ${role}`;
const approvalGrants = `GRANT USAGE ON SCHEMA review_admission TO ${role}; ${sampleGrant}`;

const evidenceGrants = `
  GRANT USAGE ON SCHEMA guidance_evidence TO estio_guidance_review, estio_guidance_proof;
  GRANT SELECT ON guidance_evidence.original TO estio_guidance_review;
  GRANT SELECT, INSERT ON guidance_evidence.issuance, guidance_evidence.claim TO estio_guidance_proof`;

export const reviewReads: Pick<OwnerReviewDependencies, "lockProject" | "lockOwner" | "readReceipt"> = {
  async lockProject(tx) {
    return (await tx.$queryRaw<unknown[]>`SELECT * FROM public.fixture_project()`).length === 1;
  },
  async lockOwner(tx, id) {
    return (await tx.$queryRaw<unknown[]>`SELECT * FROM public.fixture_owner_lock(${id})`).length === 1;
  },
  async readReceipt(tx, id) {
    const rows = await tx.$queryRaw<BuildReviewGuidanceReview[]>`SELECT * FROM public.fixture_receipt(${id}::uuid)`;
    assert.ok(rows.length <= 1);
    return rows[0] ?? null;
  },
};

type GateFixture = Pick<Awaited<ReturnType<typeof guidanceReviewFixture>>,
  "db" | "sql" | "url" | "installAdmission" | "installGuidanceAdmission" | "pg" | "socket" | "dir" | "sharing">;

export async function approvalGate(t: TestContext, fixture: GateFixture & { release: Publication }) {
  const { db, sql, url, release, installAdmission, installGuidanceAdmission, pg, socket, dir } = fixture;
  const { readGuidanceAdmission } = await import("./review-guidance-admission");
  const setup = (query: string) => sql("-qAtc", query).toString().trim();
  setup(`CREATE ROLE ${role} LOGIN NOINHERIT;
    CREATE ROLE estio_guidance_proof LOGIN NOINHERIT;
    ${evidenceGrants};
    CREATE POLICY review ON guidance_evidence.original FOR SELECT TO estio_guidance_review USING (true);
    CREATE POLICY issue ON guidance_evidence.issuance TO estio_guidance_proof USING (true);
    CREATE POLICY claim ON guidance_evidence.claim TO estio_guidance_proof USING (true);
    CREATE ROLE estio_review_app LOGIN NOINHERIT;
    GRANT CREATE ON DATABASE postgres TO fixture_owner;
    ${helpers} ${permissions}`);
  const login = (name: string) => {
    const connection = new PrismaClient({ datasourceUrl: url.replace("fixture@", name + "@") });
    t.after(() => connection.$disconnect());
    return connection;
  };
  const proofClient = login("estio_guidance_proof");
  const client = login(role), operator = fixture.sharing.operator, app = login("estio_review_app");
  const close = async (tx: Prisma.TransactionClient = operator) =>
    (await tx.$queryRaw<{ token: string }[]>`SELECT review_admission.close_gate()::text AS token`)[0].token;
  const open = async (token: string, published = { ...release, at: String(release.at) }, tx: Prisma.TransactionClient = operator) => {
    const evidence = JSON.stringify({ published, uncached: published, marker: published.revision, activePort: 3001 });
    await tx.$executeRaw`SELECT review_admission.open_gate(${token}::uuid, ${evidence})`;
  };
  const reopen = async () => open(await close());
  const generation = async () => {
    const sample = await readGuidanceAdmission({ client });
    assert.ok(sample);
    const [library] = await app.$queryRaw<{ sample: unknown }[]>`SELECT review_admission.sample(false) AS sample`;
    assert.deepEqual(sample, library.sample);
    assert.deepEqual(sample.serving, release);
    return sample.generation;
  };

  async function waitForLock(waiter: string, blocker: string) {
    for (let i = 0; i < 200; i++) {
      const match = await db.$queryRaw<{ waiter: number; blocker: number }[]>`
        SELECT w.pid AS waiter, b.pid AS blocker FROM pg_stat_activity w
        JOIN pg_stat_activity b ON b.pid = ANY(pg_blocking_pids(w.pid))
        WHERE w.usename = ${waiter} AND b.usename = ${blocker}`;
      if (match.length) return match[0];
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail(`${waiter} did not wait for ${blocker}`);
  }

  async function install() {
    setup(priorGrants);
    await reopen();
    const before = await app.$queryRaw`SELECT review_admission.sample(true)`;
    assert.equal(await readGuidanceAdmission({ client }), null);
    setup("ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner GRANT EXECUTE ON FUNCTIONS TO serving");
    installGuidanceAdmission();
    assert.equal(setup(`SELECT NOT has_function_privilege('serving','review_admission.sample_guidance()','EXECUTE')
      AND NOT has_function_privilege('${role}','review_admission.sample_guidance()','EXECUTE')`), "t");
    assert.deepEqual(await app.$queryRaw`SELECT review_admission.sample(true)`, before);
    assert.equal(await readGuidanceAdmission({ client }), null);
    setup(approvalGrants);
    await generation();
  }

  const disconnect = () => Promise.all([db, client, app, operator, proofClient, fixture.sharing.client].map(connection => connection.$disconnect()));
  async function restart() {
    await disconnect();
    pg("pg_ctl", "-D", dir + "/db", "-l", dir + "/log", "-m", "fast", "-w", "restart");
  }

  async function restore(denied: () => Promise<void>, missingEvidence: () => Promise<void>) {
    const dump = dir + "/approval.dump";
    pg("pg_dump", ...socket, "-Fc", "-f", dump, "postgres");
    await disconnect();
    // Keep every client (including the independent administrator lookup) on
    // the same socket and database name. Preserve the source in this cluster.
    pg("psql", "-X", ...socket, "-d", "template1", "-v", "ON_ERROR_STOP=1",
      "-c", "ALTER DATABASE postgres RENAME TO before_restore");
    pg("createdb", ...socket, "-O", "fixture_owner", "postgres");
    setup("CREATE SCHEMA studio AUTHORIZATION fixture_owner");
    pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error", "--no-owner", "--no-acl",
      "--schema=public", "--schema=studio", "--role=fixture_owner", "-d", "postgres", dump);
    assert.equal(setup(`${permissions}
      SELECT to_regnamespace('review_admission') IS NULL AND EXISTS (SELECT FROM "BuildReviewGuidanceReview")`), "t");
    await denied();
    installAdmission();
    setup(priorGrants);
    await denied();
    installGuidanceAdmission();
    setup(approvalGrants);
    await denied();
    // Restoring without ACLs reopens the restricted operation to PUBLIC.
    await reopen();
    await denied();
    await close();
    setup("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC");
    await denied();
    await reopen();
    assert.equal(setup("SELECT to_regnamespace('guidance_evidence') IS NULL"), "t");
    await missingEvidence();
    await close();
    setup("CREATE SCHEMA guidance_evidence AUTHORIZATION fixture_owner");
    pg("pg_restore", ...socket, "--single-transaction", "--exit-on-error", "--no-owner", "--no-acl",
      "--schema=guidance_evidence", "--role=fixture_owner", "-d", "postgres", dump);
    setup(`${evidenceGrants};
      REVOKE ALL ON FUNCTION guidance_evidence.sample_share(),guidance_evidence.share_lock_project(),
        guidance_evidence.share_lock_feature(text,integer),guidance_evidence.share_lock_owner(text,text) FROM PUBLIC, serving;
      GRANT USAGE ON SCHEMA guidance_evidence TO estio_guidance_share;
      GRANT EXECUTE ON FUNCTION guidance_evidence.sample_share() TO estio_guidance_share`);
    await denied();
    await reopen();
  }

  return { client, proofClient, operator, app, setup, close, open, reopen, generation, waitForLock, restart, restore,
    sampleGrant, revokeSample, install };
}
