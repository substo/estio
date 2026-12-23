import assert from "node:assert/strict";
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import type { TestContext } from "node:test";
import { associationUrl, guidanceUrl, shareUrl } from "../auth/association-request";
import { origin, reviewFixture } from "./review-authority.test.fixture";
import type { GuidanceDependencies } from "./review-guidance";
import { scanSources, sourceFileId } from "./scanner";

const projectId = "estio-pilot", eventId = randomUUID(), add = "feature-import", search = "feature-search";
const file = "app/(main)/studio/(tenant)/library/page.tsx", pageId = sourceFileId(file);
const release = { revision: "a".repeat(40), buildId: "private_build", fingerprint: "b".repeat(64),
  at: "2026-12-19T13:00:00.123456+00:00", slot: "blue" } as const;
const headers = { "sec-fetch-site": "same-origin", "x-forwarded-host": "estio.co", "x-forwarded-proto": "https", "x-forwarded-port": "443",
  "x-studio-tenant": null };
const ledger = "SELECT pg_advisory_xact_lock(741903211)";
const feedback = { text: '  Duplicate "URL" 📝\r\n', reason: "  Café and Cafe\u0301. " };
const decision = { text: "Reuse the existing source.", reason: "Keep annotations.\tDo not replace them." };

export function fixtureKeys(id: string) {
  return { active: { id, key: createSecretKey(randomBytes(32)) }, verifyOnly: [] };
}

export async function sharingEvidence(t: TestContext, fixture: Awaited<ReturnType<typeof reviewFixture>>) {
  const { sql, url } = fixture;
  sql("-c", `GRANT CREATE ON DATABASE postgres TO fixture_owner;
    ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner GRANT ALL ON TABLES TO serving`,
    "-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261220070000_dearbuild_guidance_evidence/migration.sql");
  sql("-c", `ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner REVOKE ALL ON TABLES FROM serving;
    CREATE ROLE estio_guidance_share LOGIN NOINHERIT;
    GRANT USAGE ON SCHEMA guidance_evidence TO estio_guidance_share;
    GRANT SELECT, INSERT ON guidance_evidence.original TO estio_guidance_share;
    CREATE POLICY submit ON guidance_evidence.original TO estio_guidance_share USING (true);
    GRANT SELECT ON "BuildProject","BuildProjectMember","BuildOrigin","BuildEdition","BuildNode","BuildEdge",
      "BuildControl","BuildReviewNote","BuildReviewNoteAssociation" TO estio_guidance_share;
    GRANT SELECT (id,"authRealm","clerkId","platformRole",xmin) ON "User" TO estio_guidance_share;
    GRANT SELECT, INSERT ON "BuildReviewGuidanceConsent","BuildMemoryEvent" TO estio_guidance_share`);
  for (const table of ["User", "BuildProject", "BuildProjectMember", "BuildOrigin", "BuildEdition", "BuildNode"])
    assert.equal(sql("-Atc", `SELECT has_any_column_privilege('estio_guidance_share','public."${table}"','UPDATE')`).toString().trim(),"f");
  fixture.installAdmission();
  sql("-c", "ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner GRANT EXECUTE ON FUNCTIONS TO serving",
    "-c", "SET ROLE fixture_owner", "-f", "prisma/migrations/20261220080000_dearbuild_guidance_share/migration.sql");
  sql("-c","SET ROLE fixture_owner","-f","scripts/build/guidance-share-locks.sql");
  for (const fn of ["share_lock_project()", "share_lock_feature(text,integer)", "share_lock_owner(text,text)"]) {
    assert.equal(sql("-Atc", `SELECT NOT has_function_privilege('serving','guidance_evidence.${fn}','EXECUTE')
      AND NOT has_function_privilege('estio_guidance_share','guidance_evidence.${fn}','EXECUTE')`).toString().trim(),"t");
    sql("-c",`GRANT EXECUTE ON FUNCTION guidance_evidence.${fn} TO estio_guidance_share`);
  }
  assert.equal(sql("-Atc", `SELECT NOT has_function_privilege('serving','guidance_evidence.sample_share()','EXECUTE')
    AND NOT has_function_privilege('estio_guidance_share','guidance_evidence.sample_share()','EXECUTE')`).toString().trim(), "t");
  sql("-c", `ALTER DEFAULT PRIVILEGES FOR ROLE fixture_owner REVOKE EXECUTE ON FUNCTIONS FROM serving;
    CREATE ROLE estio_review_operator LOGIN NOINHERIT;
    GRANT USAGE ON SCHEMA review_admission TO estio_review_operator;
    GRANT EXECUTE ON FUNCTION review_admission.close_gate(),review_admission.open_gate(uuid,text) TO estio_review_operator;
    GRANT EXECUTE ON FUNCTION guidance_evidence.sample_share() TO estio_guidance_share`);
  const operator = new PrismaClient({ datasourceUrl: url.replace("fixture@", "estio_review_operator@") });
  t.after(() => operator.$disconnect());
  const reopen = async (published = { ...release, at: String(release.at) }) => {
    const [{ token }] = await operator.$queryRaw<{ token: string }[]>`SELECT review_admission.close_gate()::text AS token`;
    const evidence = JSON.stringify({ published, uncached: published, marker: published.revision, activePort: 3001 });
    await operator.$executeRaw`SELECT review_admission.open_gate(${token}::uuid, ${evidence})`;
  };
  await reopen();
  const client = new PrismaClient({ datasourceUrl: url.replace("fixture@", "estio_guidance_share@") });
  t.after(() => client.$disconnect());
  return { client, operator, reopen, originals: fixtureKeys("original-1") };
}

export async function guidanceReviewFixture(t: TestContext, bin: string,
  note = { comment: "Private-comment", goal: "Private-goal" }) {
  const fixture = await reviewFixture(t, bin, true);
  const { db, sql, admin, request, select } = fixture;
  assert.equal(sql("-Atc", "SHOW listen_addresses").toString().trim(), "");
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network access"));
  t.after(() => assert.equal(network.mock.callCount(), 0));
  select();
  const env = process.env;
  process.env = { ...env, DEARBUILD_OWNER_MEMORY_ENABLED: "1", DEARBUILD_ASSOCIATION_REVIEW_KEY: randomBytes(32).toString("hex") };
  t.after(() => { process.env = env; });
  const { libraryGuidance } = await import("./review-guidance");
  const { libraryNoteAssociation } = await import("./review-note-association");
  const { reviewNoteColumns } = await import("./review-note-storage");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { readOwnerMemory, writeOwnerMemory } = await import("./product-memory-store");
  const { readAgentBriefing } = await import("./agent-briefing");
  const { reconcile } = await import("./store");
  const make = (body: object, url = guidanceUrl) => request({ url, headers, body: JSON.stringify(body) });
  const serving = { ...release, at: String(release.at) };
  const sharing = await sharingEvidence(t, fixture);
  const deps: GuidanceDependencies = { client: sharing.client, originals: sharing.originals,
    key: createSecretKey(randomBytes(32)), readRelease: async () => serving };
  const send = (body: object) => libraryGuidance(make(body, shareUrl), deps);
  const capture = async (id: string) => {
    const data = reviewNoteColumns(Buffer.from(JSON.stringify({ eventId: id, comment: note.comment, goal: note.goal,
      selection: { kind: "page", routeTemplate: "/studio/library", viewportClass: "wide" } })), {
      projectId, reviewerId: admin.internalUserId, editionKey: "estio",
      origin, environment: "production", sessionVerifier: randomBytes(32).toString("hex"), release,
    });
    assert.ok(data);
    return db.buildReviewNote.create({ data });
  };
  sql("-c", `INSERT INTO "User" VALUES ('other','estio','PLATFORM_ADMIN','second');
      INSERT INTO "BuildProjectMember" VALUES ('estio-pilot','private-admin','OWNER'), ('estio-pilot','other','OWNER')`);
  const original = await capture(eventId);
  await reconcile(admin.project, scanSources(release.revision, [file], () => "fixture"));
  const page = await db.buildNode.findUniqueOrThrow({ where: { id: pageId } });
  const source = (page.spec as { sourceRevision: string }).sourceRevision;
  const rename = (id: string, revision: number, name: string) => confirmProductIdentity(make({}), {
    action: "confirm-feature", id, revision, name, app: "both", primaryArea: "Studio", aliases: [], priorKeys: [],
  }, admin);
  for (const id of [add, search]) {
    const name = id === add ? "Add source" : "Search sources";
    await db.buildNode.create({ data: { projectId, id, spec: { name, kind: "feature", app: "both", product: "studio",
      purpose: name, intent: name, journey: name, observed: "fixture", sourceRefs: [], sourceRevision: "unobserved",
      freshness: "unknown", checks: [], coverage: "inferred" } } });
    await rename(id, 1, name);
    await db.buildEdge.create({ data: { projectId, id: "contains-" + id, fromId: pageId, toId: id,
      kind: "contains", evidence: { coverage: "confirmed", source: "Owner described feature",
        revision: [pageId, page.revision, source].join(":") } } });
  }
  async function fileUnder(id: string | null, disposition = "request") {
    const result = await libraryNoteAssociation(make({ action: "review", eventId }, associationUrl));
    assert.ok(result?.status === "review");
    const option = result.options.find(o => (o.target?.id ?? null) === id);
    assert.ok(option);
    const saved = await libraryNoteAssociation(make({ ...option, eventId, disposition,
      reason: "Private-reason", outcome: "Private-outcome" }, associationUrl));
    assert.ok(saved?.status === "saved");
    return saved.revision;
  }

  return { ...fixture, sharing, shareDeps: deps, original, fileUnder, make, rename, send, readAgentBriefing, readOwnerMemory, writeOwnerMemory,
    eventId, projectId, add, search, feedback, decision, release, ledger, headers, pageId };
}
