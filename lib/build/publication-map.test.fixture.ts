import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { PrismaClient } from "@prisma/client";
import { inventoryEvidence } from "./inventory-evidence";
import type { Publication } from "./release-publication";
import { reviewFixture } from "./review-authority.test.fixture";
import { scanSources, sourceFileId } from "./scanner";
import { webFixture } from "./serving-review-evidence.test.fixture";

export const library = "app/(main)/studio/(tenant)/library/page.tsx", helper = "lib/studio/helper.ts";
export const pageId = sourceFileId(library), helperId = sourceFileId(helper);
export const scan = (version: number) => scanSources((version === 1 ? "a" : "b").repeat(40), [library, helper],
  path => path === library ? 'import "@/lib/studio/helper"' : "export const version = " + version);

export async function publicationFixture(t: TestContext, bin: string) {
  const fixture = await reviewFixture(t, bin, "admission");
  const { db, sql, url, admin } = fixture;
  const web = await webFixture(t);
  const { reconcile } = await import("./store");
  const { confirmProductIdentity } = await import("./product-identity-store");
  const { projectId } = admin.project;
  const run = (query: string) => sql("-Atc", query).toString().trim();
  assert.equal(run("SHOW listen_addresses"), "");
  run(`GRANT USAGE ON SCHEMA review_admission TO estio_review_app, estio_review_operator;
    GRANT EXECUTE ON FUNCTION review_admission.sample(boolean) TO estio_review_app;
    GRANT EXECUTE ON FUNCTION review_admission.close_gate(), review_admission.open_gate(uuid,text) TO estio_review_operator;
    GRANT UPDATE (id) ON "BuildRepository" TO estio_review_app`);
  const operator = new PrismaClient({ datasourceUrl: url.replace("estio_review_app@", "estio_review_operator@") });
  t.after(() => operator.$disconnect());
  const close = async () => (await operator.$queryRaw<{ token: string }[]>`
    SELECT review_admission.close_gate()::text AS token`)[0].token;
  const now = () => run(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"')`);
  const publish = async (next: Publication, previous: Publication) => {
    const token = await close();
    await web.publish(next, previous);
    const input = JSON.stringify({ published: next, marker: next.revision,
      activePort: next.slot === "blue" ? 3001 : 3002, uncached: next });
    await operator.$executeRaw`SELECT review_admission.open_gate(${token}::uuid, ${input})`;
  };
  const saved = { DEARBUILD_OWNER_IDENTITY_ENABLED: process.env.DEARBUILD_OWNER_IDENTITY_ENABLED,
    BUILD_INVENTORY_EVIDENCE: process.env.BUILD_INVENTORY_EVIDENCE };
  t.after(() => {
    for (const key of ["DEARBUILD_OWNER_IDENTITY_ENABLED", "BUILD_INVENTORY_EVIDENCE"] as const) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  });
  const pin = (version: number) => process.env.BUILD_INVENTORY_EVIDENCE = inventoryEvidence(projectId, scan(version));
  // Give the synthetic setup writer temporary table privileges. Revoke them
  // before the reader runs. Only the fixture removes the superseded edge.
  async function setup(version: number, name?: string) {
    pin(version);
    const tables = '"BuildControl", "BuildNode", "BuildEdge"';
    run(`GRANT INSERT, UPDATE, DELETE ON ${tables} TO estio_review_app`);
    try {
      await reconcile(admin.project, scan(version), "worker");
      if (!name) return;
      const { revision } = await db.buildNode.findUniqueOrThrow({ where: { projectId_id: { projectId, id: pageId } } });
      process.env.DEARBUILD_OWNER_IDENTITY_ENABLED = "1";
      const request = new Request("https://estio.co/dearbuild", { method: "POST",
        headers: { host: "estio.co", origin: "https://estio.co" } });
      const { id } = await confirmProductIdentity(request, { action: "create-feature-from-page",
        id: "feature-" + randomUUID(), pageId, pageRevision: revision, name,
        purpose: "Private purpose " + name, app: "both", primaryArea: "Studio" }, admin);
      const edge = await db.buildEdge.findFirstOrThrow({ where: { projectId, fromId: pageId, toId: id } });
      return { id, revision: 1, edgeId: edge.id, basis: "owner-described" };
    } finally {
      delete process.env.DEARBUILD_OWNER_IDENTITY_ENABLED;
      run(`REVOKE INSERT, UPDATE, DELETE ON ${tables} FROM estio_review_app`);
    }
  }

  return { ...fixture, web, projectId, run, pin, operator, close, now, publish, setup };
}
