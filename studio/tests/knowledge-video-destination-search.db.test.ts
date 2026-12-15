import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../lib/studio/db";
import type { StudioAccess } from "../../lib/studio/access";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url && new URL(url).searchParams.get("host")?.includes("estio-studio-test."), "Run through the disposable Studio AI routing suite.");

test("destination search finds nested paths outside the first page and uses only authorized evidence", async () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const locationId = "video-destination-search";
  const userId = "video-destination-search-owner";
  const owner: StudioAccess = { app: "substo", role: "ADMIN", userId, locationId, locationName: "Search fixture" };
  let access = owner;
  mock.module("server-only", {});
  mock.module(new URL("../../lib/studio/paid-workspace.ts", import.meta.url).href, { namedExports: {
    requireOwnStudioCommandLocation: async () => access,
  } });
  const rollback = new Error("Discard the synthetic search records.");
  try {
    await assert.rejects(prisma.$transaction(async tx => {
      const studioDb = createStudioDb(tx);
      mock.module(new URL("../../lib/studio/studio-db.ts", import.meta.url).href, { namedExports: { studioDb } });
      const { searchVideoDestinations } = await import("../../lib/studio/video-destinations");
      await tx.$executeRaw`SELECT studio.studio_create_substo_location(${locationId},'Picker fixture',${userId})`;
      const subject = async (name: string) => (await studioDb.call<{ topicId: string }>("studio_create_knowledge_subject", {
        p_location: locationId, p_app: "substo", p_user: userId, p_request: randomUUID(), p_name: name, p_template: "blank", p_lenses: [],
      })).topicId;
      const topic = async (subjectId: string, parentId: string, name: string) =>
        (await studioDb.call<{ topicId: string }>("studio_create_knowledge_topic", {
          p_location: locationId, p_app: "substo", p_user: userId, p_request: randomUUID(), p_subject: subjectId, p_parent: parentId, p_name: name,
        })).topicId;
      const root = await subject("Seed library");
      for (let index = 0; index < 43; index++) await topic(root, root, `Aisle ${index}`);
      const warehouse = await topic(root, root, "Warehouse");
      const store = await topic(root, root, "Store");
      const cabinets = await topic(root, warehouse, "Cabinets");
      const other = await topic(root, store, "Cabinets");
      const record = randomUUID();
      await tx.$executeRaw`SELECT studio.studio_save_record(${locationId},${record}::uuid,'reference',
        'Warehouse cabinet demonstration','{"url":"https://youtu.be/fixture0003","format":"video"}',0,${userId})`;

      const initial = await searchVideoDestinations(locationId, "", null);
      assert.equal(initial.length, 40);
      assert.ok(!initial.some(item => item.id === cabinets));
      const matched = await searchVideoDestinations(locationId, "cabinet", record);
      assert.deepEqual(matched.map(item => item.path), [
        "Seed library / Store / Cabinets", "Seed library / Warehouse / Cabinets",
      ]);
      assert.deepEqual((await searchVideoDestinations(locationId, "warehouse cabinets", record)).map(item => item.id), [cabinets]);
      assert.deepEqual((await searchVideoDestinations(locationId, "", record, { name: " cabinets ", parentId: store })).map(item => item.id), [other]);
      assert.equal((await searchVideoDestinations(locationId, "", record)).find(item => item.suggested)?.id, cabinets);
      assert.deepEqual(await searchVideoDestinations(locationId, "nothing matches here", record), []);

      access = { ...access, userId: "unrelated-video-search-account" };
      assert.deepEqual(await searchVideoDestinations(locationId, "", null), []);
      await assert.rejects(searchVideoDestinations(locationId, "Cabinets", record), /video is unavailable/);
      const [counts] = await tx.$queryRaw<{ imports: number; jobs: number }[]>`
        SELECT (SELECT count(*)::int FROM studio.studio_knowledge_imports WHERE location_id=${locationId}) AS imports,
          (SELECT count(*)::int FROM studio.studio_jobs WHERE location_id=${locationId}) AS jobs`;
      assert.deepEqual(counts, { imports: 0, jobs: 0 });
      throw rollback;
    }, { timeout: 20_000 }), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
