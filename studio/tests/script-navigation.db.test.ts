import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import test, { mock } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../lib/studio/db";

// Run with tsx --experimental-test-module-mocks --test. Only a temporary Unix socket is used.
test("an older draft stays addressable across the 100-link limit without admitting foreign or hidden records", async () => {
  const dir = mkdtempSync("/tmp/estio-studio-test.");
  const access = { locationId: "fixture", app: "substo", role: "ADMIN", userId: "author", locationName: "Test" } as const;
  const client = new PrismaClient({ datasourceUrl: `postgresql://studio_test@localhost:55439/postgres?host=${dir}` });
  const here = (file: string) => new URL("../../lib/studio/" + file, import.meta.url).href;
  let running = false;
  try {
    execFileSync("initdb", ["-D", dir + "/db", "-U", "studio_test", "--no-locale", "-E", "UTF8", "-A", "trust"]);
    execFileSync("pg_ctl", ["-D", dir + "/db", "-l", dir + "/log", "-o", `-k ${dir} -h '' -p 55439`, "-w", "start"]);
    running = true;
    mock.module("server-only", {});
    mock.module(here("studio-db.ts"), { namedExports: { studioDb: createStudioDb(client) } });
    mock.module(here("uploads.ts"), { namedExports: { listStudioRecordUploads: async () => [] } });
    mock.module(here("creation.ts"), { namedExports: { requireCreationWriter: async () => access } });
    mock.module(here("../db.ts"), { defaultExport: client });
    const { getStudioRecordRelations } = await import("../../lib/studio/record-relations");
    const { latestSourceDraft } = await import("../../lib/studio/agent");
    await client.$executeRaw`create schema studio`;
    await client.$executeRaw`create table studio.studio_records(id uuid, kind text, title text, archived boolean, location_id text,
      updated_at timestamptz, deleted_at timestamptz, payload jsonb, summary text)`;
    await client.$executeRaw`create table studio.studio_record_links(source_id uuid, target_id uuid, location_id text)`;
    await client.$executeRaw`create table studio.studio_legacy_files(id uuid, record_id uuid, location_id text, payload jsonb, media_object_id uuid)`;
    await client.$executeRaw`create table studio.studio_agent_turns(location_id text, record_id uuid, actor_app text, created_by_clerk_user_id text, status text)`;
    const source = "10000000-0000-4000-8000-000000000001";
    const id = (n: number) => String(n).padStart(32, "0").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
    await client.$executeRaw`insert into studio.studio_records
      select lpad(i::text,32,'0')::uuid, 'content', 'Same title', i=109, case when i=106 then 'other' else 'fixture' end,
        now() + i * interval '1 minute', case when i=107 then now() end,
        jsonb_build_object('creation',jsonb_build_object('schema',1,'brief',case when i=1 or i>=106 then 'Saved' else '' end),
          'knowledgeSetup',i=108), null from generate_series(1,109) i`;
    await client.$executeRaw`insert into studio.studio_record_links select id,${source}::uuid,location_id from studio.studio_records`;
    await client.$executeRaw`insert into studio.studio_agent_turns values ('fixture',${id(105)}::uuid,'substo','other','done')`;
    const read = async (preferred?: unknown) => (await getStudioRecordRelations(access, source, true, preferred)).links;
    const basic = await read();
    assert.equal(basic.length, 100);
    assert.equal(basic[0].id, id(105));
    assert.ok(!basic.some(link => link.id === id(1)));
    const older = await read(id(1));
    assert.equal(older.length, 100);
    assert.equal(older[0].briefPreview, "Saved");
    assert.equal(older[0].id, id(1));
    for (const invalid of [id(106), id(107), id(108), id(110), [id(1)], "bad"]) assert.deepEqual(await read(invalid), basic);
    assert.equal((await latestSourceDraft("fixture", source))?.id, id(1));
    await client.$executeRaw`insert into studio.studio_agent_turns values ('fixture',${id(99)}::uuid,'substo','author','done')`;
    assert.equal((await latestSourceDraft("fixture", source))?.id, id(99));
  } finally {
    await client.$disconnect();
    if (running) execFileSync("pg_ctl", ["-D", dir + "/db", "-m", "immediate", "-w", "stop"]);
    rmSync(dir, { recursive: true, force: true });
  }
});
