import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, mock } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "./db";
import { automationJobLimit } from "./automation-dashboard";
import { defaultAutomationSettings } from "./automation-policy";
import type { StudioAccess } from "./access";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url && new URL(url).searchParams.get("host")?.includes("estio-csheet."), "Run scripts/test-studio-character-sheet.sh");
const db = new PrismaClient({ datasourceUrl: url });
after(() => db.$disconnect());
let viewer: StudioAccess;
mock.module("server-only", {});
mock.module("./access", { namedExports: { getStudioAccess: async () => viewer } });
mock.module("./studio-db", { namedExports: { studioDb: createStudioDb(db) } });
mock.module("./automation-settings", { namedExports: { readAutomationConfig: async () => ({ version: 0, value: defaultAutomationSettings }) } });

test("real queue snapshots count all covered work and only link readable current records", async () => {
  const { readAutomationDashboard } = await import("./automation-dashboard-read");
  for (const app of ["estio", "substo"] as const) {
    const locationId = randomUUID(), mac = randomUUID(), source = randomUUID(), privateId = randomUUID();
    viewer = { app, locationId, locationName: "Fixture", userId: "dashboard-user", role: "ADMIN" };
    await db.$queryRaw`select public.test_location(${locationId},${app})`;
    await db.$executeRaw`select public.test_member(${locationId},${viewer.userId},'member')`;
    const empty = await readAutomationDashboard(locationId);
    assert.deepEqual(empty?.queue, { queued: 0, running: 0, expired: 0, jobs: [] });
    assert.deepEqual(empty?.macs, []);
    await db.$executeRaw`insert into studio.studio_devices(id,location_id,app,request_id,created_by,name,platform,seen_at,report)
      values(${mac}::uuid,${locationId},${app},gen_random_uuid(),${viewer.userId},'Fixture Mac','darwin',now(),'{"credential":"secret"}')`;
    const video = "https://www.youtube.com/watch?v=abcdefghijk";
    await db.$executeRaw`insert into studio.studio_records(location_id,id,kind,title,payload)
      values(${locationId},${source}::uuid,'reference','secret title',jsonb_build_object('url',${video}::text)),
            (${locationId},${privateId}::uuid,'reference','secret private',jsonb_build_object('url',${video}::text,'visibility','private'))`;
    await db.$executeRaw`insert into studio.studio_jobs(location_id,device_id,execution_target,kind,status,lease_owner,
      lease_expires_at,payload,last_error_message,knowledge_subject_binned,run_after)
      select ${locationId},${mac}::uuid,'device',case when i in (0,3) then 'studio.video_transcribe'
        when i=4 then 'studio.youtube_search' else 'studio.source_details' end,
        case when i<2 then 'running' else 'queued' end,case when i<2 then 'secret-worker' end,
        case when i=0 then now()+interval '1 minute' when i=1 then now()-interval '1 second' end,
        jsonb_build_object('recordId',case when i=2 then ${privateId}::text when i=6 then 'secret-invalid' else ${source}::text end,
          'sourceUrl',case when i=7 then 'secret-changed' else ${video}::text end,
          'videoId','abcdefghijk','mode','comments','automationBucket','comments','correctionOnly',i=3,
          'url','secret-token','origin','paste'),
        'secret error',i=5,now()+i*interval '1 second' from generate_series(0,40) i`;
    const snapshot = await readAutomationDashboard(locationId);
    assert.ok(snapshot);
    assert.equal(snapshot.macs.length, 1);
    assert.equal(snapshot.macs[0].id, mac);
    assert.equal(snapshot.queue.queued, 36);
    assert.equal(snapshot.queue.running, 1);
    assert.equal(snapshot.queue.expired, 1);
    const jobs = snapshot.queue.jobs;
    assert.equal(jobs.length, automationJobLimit);
    assert.equal(jobs[0].status, "running");
    assert.equal(jobs[0].bucket, "background");
    assert.equal(jobs[0].href, `/studio/library/${source}`);
    assert.deepEqual(jobs.slice(1, 5).map(j => j.href), [null, null, null, `/studio/library/${source}`]);
    assert.doesNotMatch(JSON.stringify(snapshot), new RegExp(`secret|https:|abcdefghijk|${privateId}`));
    await db.$executeRaw`select public.test_member(${locationId},${viewer.userId},'admin')`;
    assert.equal((await readAutomationDashboard(locationId))?.queue.jobs[1].href, `/studio/library/${privateId}`);
    await db.$executeRaw`update studio.studio_records set deleted_at=now() where location_id=${locationId}`;
    assert.ok((await readAutomationDashboard(locationId))?.queue.jobs.every(job => !job.href));
  }
});
