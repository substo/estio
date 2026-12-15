import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url && new URL(url).searchParams.get("host")?.includes("estio-studio-test."), "Run through the disposable Studio AI routing suite.");

test("simultaneous renewal requests spend the same receipt version only once", async () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const location = "video-allowance-fixture";
  const actor = "video-allowance-owner";
  const bindingId = randomUUID();
  try {
    const [seed] = await prisma.$queryRaw<{ record_id: string }[]>`
      SELECT record_id FROM public.test_video_allowance_seed`;
    const device = await prisma.$executeRaw`
      UPDATE studio.studio_devices d
      SET seen_at=statement_timestamp(),report=report||'{"knowledgeLibrarySectionsVersion":1}'
      FROM public.test_video_allowance_seed s WHERE (d.location_id,d.id)=(${location},s.device_id)`;
    assert.equal(device, 1);
    await prisma.$queryRaw`
      SELECT studio.studio_confirm_video_destination(${location},'substo',${actor},s.record_id,${bindingId}::uuid,
        jsonb_build_object('kind','existing','id',s.topic_id,'expectedPath',t.path),'auto',s.capture_id,NULL)
      FROM public.test_video_allowance_seed s
      JOIN studio.studio_knowledge_destination_paths(${location}) t ON t.id=s.topic_id`;
    const [row] = await prisma.$queryRaw<{ version: string }[]>`
      SELECT studio.studio_video_allowance_status(i,${actor})->>'version' AS version
      FROM studio.studio_knowledge_imports i WHERE (i.location_id,i.id)=(${location},${bindingId}::uuid)`;
    assert.match(row.version, /^[a-f0-9]{64}$/);

    const invoke = async (request: string) => {
      const [result] = await prisma.$queryRaw<{ data: { jobId: string; paidMicros: number } }[]>`
        SELECT studio.studio_authorize_video_allowance(${location},'substo',${actor},${seed.record_id}::uuid,
          ${bindingId}::uuid,${row.version},${request}::uuid) AS data`;
      return result.data;
    };
    const requests = [randomUUID(), randomUUID()];
    const results = await Promise.allSettled(requests.map(invoke));
    const winner = results.findIndex(result => result.status === "fulfilled");
    assert.ok(winner >= 0);
    const success = results[winner];
    const rejected = results[1 - winner];
    assert.equal(success.status, "fulfilled");
    assert.equal(success.value.paidMicros, 0);
    assert.equal(rejected.status, "rejected");
    assert.ok(rejected.reason instanceof Prisma.PrismaClientKnownRequestError);
    assert.equal(rejected.reason.meta?.code, "KA012");
    assert.deepEqual(await invoke(requests[winner]), success.value);
    const [audit] = await prisma.$queryRaw<{ granted: number }[]>`
      SELECT count(*)::integer AS granted FROM studio.studio_video_allowance_grants
      WHERE (location_id,binding_id)=(${location},${bindingId}::uuid)`;
    assert.equal(audit.granted, 1);
  } finally { await prisma.$disconnect(); }
});
