import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { verifyCronAuthorization } from "../cron/auth";
import { createStudioDb } from "./db";

const url = process.env.STUDIO_TEST_DATABASE_URL;
if (!url || !new URL(url).searchParams.get("host")?.includes("estio-studio-test.")) {
  throw new Error("Run this test through the disposable Studio AI routing suite.");
}
const client = new PrismaClient({ datasources: { db: { url } } });
const db = createStudioDb(client);
const location = "00-kb-scheduled-synthesis-entry";
const actor = "kb-scheduled-synthesis-owner";
const token = "6c".repeat(32);
let deviceId: string;
const routedActors: string[] = [];
after(() => client.$disconnect());
mock.module("server-only", { namedExports: {} });
mock.module(new URL("../db.ts", import.meta.url).href, { defaultExport: client });
mock.module(new URL("./studio-db.ts", import.meta.url).href, { namedExports: { studioDb: db } });
mock.module(new URL("../ai/location-ai-route.ts", import.meta.url).href, { namedExports: {
  resolveLocationAiRoute: async (id: string, operation: string, options: { actorId: string; background: boolean; authorizedBackgroundMac: boolean }) => {
    assert.equal(id, location);
    assert.equal(operation, "knowledge_synthesis");
    assert.deepEqual(options, { background: true, actorId: actor, authorizedBackgroundMac: true });
    routedActors.push(options.actorId);
    return { requested: null, candidates: [{ kind: "device_codex", deviceId, model: "test-summary-model" }], skipped: [] };
  },
} });

test("an authorized schedule uses Prisma to offer, route and enqueue a due Knowledge overview", async () => {
  const { dispatchKnowledgeSynthesis } = await import("./knowledge-synthesis");
  const { dispatchDueStudioSchedules } = await import("./schedule-dispatcher");
  const rollback = new Error("rollback disposable schedule fixture");
  await assert.rejects(client.$transaction(async tx => {
    const db = createStudioDb(tx);
    await db.call("studio_create_substo_location", { p_location_id: location, p_name: "Schedule fixture", p_clerk_user_id: actor });
    const { topicId } = await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      p_location: location, p_app: "substo", p_user: actor, p_request: crypto.randomUUID(), p_name: "Calibration",
      p_template: "product", p_lenses: ["feature"],
    });
    const [device] = await tx.$queryRaw<{ id: string }[]>`SELECT public.test_knowledge_agent_pair(${location},${actor},'SYNTHWEB',${token}) AS id`;
    deviceId = device.id;
    await tx.$executeRaw`UPDATE studio.studio_devices SET report=report||'{"knowledgeSynthesisVersion":1,"textRouteVersion":1}'::jsonb WHERE id=${deviceId}::uuid`;
    const statement = crypto.randomUUID();
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statements
        (location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
        VALUES (${location},${statement}::uuid,${topicId}::uuid,${topicId}::uuid,'approved','internal','{}',1)`;
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_statement_revisions
        (location_id,statement_id,revision_no,full_text,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
        VALUES (${location},${statement}::uuid,1,'Calibrate after maintenance.','missing','fixture','approved',${actor},'substo',clock_timestamp())`;
    await tx.$executeRaw`SET LOCAL studio.knowledge_synthesis_quiet='0 seconds'`;
    const [diagnostic] = await tx.$queryRaw<{ candidates: boolean; due: boolean; locations: boolean }[]>`
      SELECT EXISTS(SELECT FROM studio.studio_knowledge_synthesis_candidates(${location}) WHERE ready) AS candidates,
        EXISTS(SELECT FROM studio.studio_due_knowledge_synthesis(${location})) AS due,
        EXISTS(SELECT FROM studio.studio_knowledge_synthesis_locations(25) WHERE location_id=${location}) AS locations`;
    assert.deepEqual(diagnostic, { candidates: true, due: true, locations: true });
    // Restrict the Location rows to this fixture after executing the real read.
    // Offers and claims use the same Prisma methods as the production cron.
    const scoped = { ...db, rows: async <T>(query: Prisma.Sql) =>
      (await db.rows<T>(query)).filter(row => (row as { location_id?: string }).location_id === location) };
    const check = (authorization?: string) => verifyCronAuthorization(new Request("http://localhost/api/cron/studio-schedules", {
      headers: authorization ? { authorization } : undefined,
    }));
    const saved = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "synthetic-studio-schedule";
    try {
      assert.equal(check().ok, false);
      assert.equal(check("Bearer wrong").ok, false);
      assert.equal(check("Bearer synthetic-studio-schedule").ok, true);
      const result = await dispatchDueStudioSchedules({ db: { ...scoped, rows: async () => [] }, dispatchKnowledge: () => dispatchKnowledgeSynthesis(scoped) });
      assert.deepEqual(result.outcomes, { knowledgeSynthesisQueued: 1 });
    } finally {
      if (saved === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = saved;
    }
    assert.deepEqual(routedActors, [actor]);
    const job = await db.one<{ execution_target: string; device_id: string; statement_revision: string }>(Prisma.sql`
      SELECT execution_target,device_id,payload#>>ARRAY['overviewChildren','statements',${statement}] AS statement_revision
      FROM studio.studio_jobs WHERE location_id=${location} AND kind='studio.text_run'`);
    assert.deepEqual(job, { execution_target: "device", device_id: deviceId, statement_revision: "1" });
    throw rollback;
  }, { timeout: 15_000 }), error => error === rollback);
});
