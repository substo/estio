import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { join } from "node:path";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../lib/studio/db";
import { createErasureJournal, ERASURE_LEDGER_PREFIX, productionErasureJournal } from "../../lib/studio/knowledge-erasure-journal";
import { inventoryRetiredKnowledgeWatches, previewKnowledgeErasure, readKnowledgeErasure, reconcileKnowledgeErasure,
  requestKnowledgeErasure } from "../../lib/studio/knowledge-erasure-db";
import { runStudioErasurePurge } from "../../lib/studio/knowledge-erasure-purge";
import { createStudioR2Store, readStudioR2Config } from "../../lib/studio/media-r2";

const databaseUrl = process.env.STUDIO_TEST_DATABASE_URL;
const marker = "erasure-storage-fixture-heliotrope-703";
const bucket = "fixture-media";
const ledgerId = randomUUID();
const etagFor = (value: string) => '"' + createHash("sha256").update(value).digest("hex") + '"';
const actor = { locationId: randomUUID(), app: "substo", userId: "fixture-storage-owner" } as const;

function run(command: string, args: string[], env: NodeJS.ProcessEnv, stdin?: string) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", chunk => chunks.push(chunk));
    child.stderr.on("data", chunk => chunks.push(chunk));
    child.once("error", reject);
    child.once("close", code => resolve({ code,
      output: Buffer.concat(chunks).toString().replace(/postgres(?:ql)?:\/\/[^ ]+/g, "[redacted]") }));
    child.stdin.end(stdin);
  });
}

test("journal rejects missing, tampered, truncated and wrong-installation records", async () => {
  const values = new Map<string, string>();
  const store = {
    async listPage(prefix: string) { return { keys: [...values.keys()].filter(key => key.startsWith(prefix)), next: null }; },
    async read(key: string) { return values.get(key) ?? ""; },
    async create(key: string, value: string) { if (values.has(key)) throw Error("already exists"); values.set(key, value); },
    async readHead(key: string) { const body = values.get(key); return body ? { body, etag: etagFor(body) } : null; },
    async putHead(key: string, body: string, etag: string | null) {
      const current = values.get(key);
      if ((current ? etagFor(current) : null) !== etag) throw Error("head changed");
      values.set(key, body);
    },
  };
  const secret = "fixture-signing-material-at-least-32-bytes";
  const journal = createErasureJournal(ledgerId, secret, store);
  await assert.rejects(journal.load(), /missing/);
  const genesis = await journal.initialize();
  const originalId = randomUUID();
  const first = await journal.append(genesis, { locationId: actor.locationId, app: actor.app, actor: actor.userId, kind: "library",
    originalId, requestId: randomUUID(), createdAt: new Date().toISOString(),
    dependencies: [{ kind: "library", address: originalId }] });
  const secondKey = ERASURE_LEDGER_PREFIX + ledgerId + "/records/00000001.json";
  const body = values.get(secondKey)!;
  await journal.verifyTip(first);
  values.set(secondKey, body.replace(originalId, randomUUID()));
  await assert.rejects(journal.load(), /authentication/);
  await assert.rejects(journal.verifyTip(first), /authentication/);
  values.set(secondKey, body);
  await assert.rejects(createErasureJournal(ledgerId, secret + "changed", store).load(), /authentication/);
  values.delete(secondKey);
  await assert.rejects(journal.verifyTip(first), /incomplete/);
  await assert.rejects(journal.load(), /stale or incomplete/);
});

test("owned purge, journal failures and unified restore use only disposable stores", { skip: !databaseUrl, timeout: 240_000 }, async () => {
  const root = mkdtempSync("/tmp/estio-erasure-own.");
  const fixture = new PrismaClient({ datasourceUrl: databaseUrl });
  const db = createStudioDb(fixture);
  const url = new URL(databaseUrl!);
  const pgHost = url.searchParams.get("host")!;
  const serviceFile = join(root, "pg_service.conf");
  const service = (name: string, database: string) =>
    `[${name}]\nhost=${pgHost}\nport=${url.port}\nuser=${url.username}\ndbname=${database}\n`;
  const prePhase2 = process.env.STUDIO_TEST_PRE_PHASE2_DATABASE;
  writeFileSync(serviceFile, service("fixture", url.pathname.slice(1)) +
    (prePhase2 ? service("pre-phase2", prePhase2) : ""), { mode: 0o600 });
  const keys = new Map<string, string>();
  const deleted: string[] = [];
  let rejectAppend = false;
  let loseWriteResponse = false;
  let loseDeleteReceipt = false;
  const keyFile = join(root, "key.pem"), certFile = join(root, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-keyout", keyFile,
    "-out", certFile, "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
  const server = createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, async (request, response) => {
    const parsed = new URL(request.url!, "https://localhost");
    const [, actualBucket, ...segments] = parsed.pathname.split("/");
    if (actualBucket !== bucket) { response.writeHead(404).end(); return; }
    const key = decodeURIComponent(segments.join("/"));
    if (parsed.searchParams.get("list-type") === "2") {
      const prefix = parsed.searchParams.get("prefix") ?? "";
      const offset = Number(parsed.searchParams.get("continuation-token") ?? 0);
      const maximum = Number(parsed.searchParams.get("max-keys"));
      const matching = [...keys.keys()].filter(value => value.startsWith(prefix)).sort();
      const page = matching.slice(offset, offset + maximum);
      const next = offset + page.length < matching.length ? `<NextContinuationToken>${offset + page.length}</NextContinuationToken>` : "";
      response.setHeader("Content-Type", "application/xml");
      response.end(`<ListBucketResult><IsTruncated>${Boolean(next)}</IsTruncated>${next}${
        page.map(value => `<Contents><Key>${value}</Key></Contents>`).join("")}</ListBucketResult>`);
      return;
    }
    if (!key && request.method === "HEAD") { response.end(); return; }
    if (request.method === "PUT") {
      if (rejectAppend) { response.writeHead(403).end(); return; }
      const current = keys.get(key);
      const matches = current ? request.headers["if-match"] === etagFor(current) : request.headers["if-none-match"] === "*";
      if (!matches) { response.writeHead(412).end(); return; }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      keys.set(key, Buffer.concat(chunks).toString());
      if (loseWriteResponse) { response.writeHead(403).end(); return; }
      response.end();
      return;
    }
    if (request.method === "DELETE") {
      assert(!key.startsWith(ERASURE_LEDGER_PREFIX));
      deleted.push(key);
      keys.delete(key);
      response.writeHead(204).end();
      return;
    }
    if (!keys.has(key)) { response.writeHead(404).end(); return; }
    const body = keys.get(key)!;
    response.setHeader("Content-Length", Buffer.byteLength(body));
    response.setHeader("ETag", etagFor(body));
    response.end(request.method === "HEAD" ? undefined : body);
  });
  let restoredDir: string | undefined;
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert(address && typeof address !== "string");
    server.on("tlsClientError", () => {});
    // The test process uses an explicit TLS dispatcher for the local certificate.
    const { NodeHttpHandler } = await import("@smithy/node-http-handler");
    const { Agent } = await import("node:https");
    const { S3Client, GetObjectCommand, PutObjectCommand } = await import("@aws-sdk/client-s3");
    const endpoint = `https://localhost:${address.port}`;
    const credentials = { accessKeyId: "fixture-access", secretAccessKey: "fixture-secret-length-at-least-32-bytes" };
    const env = { ...process.env, TMPDIR: root, NODE_EXTRA_CA_CERTS: certFile, PGSERVICEFILE: serviceFile,
      STUDIO_R2_ENDPOINT: endpoint, STUDIO_R2_BUCKET_NAME: bucket, STUDIO_R2_ACCESS_KEY_ID: credentials.accessKeyId,
      STUDIO_R2_SECRET_ACCESS_KEY: credentials.secretAccessKey, STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID: ledgerId };
    const client = new S3Client({ region: "auto", endpoint, credentials, forcePathStyle: true,
      requestHandler: new NodeHttpHandler({ httpsAgent: new Agent({ ca: readFileSync(certFile) }) }) });
    const r2 = createStudioR2Store(readStudioR2Config(env)!, client);
    const journal = createErasureJournal(ledgerId, credentials.secretAccessKey, {
      listPage: r2.listPage,
      async create(key, body) { await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, IfNoneMatch: "*" })); },
      async read(key) { return (await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body!.transformToString(); },
      async readHead(key) {
        try {
          const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
          return { body: await object.Body!.transformToString(), etag: object.ETag! };
        } catch (error) {
          if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
          throw error;
        }
      },
      async putHead(key, body, etag) {
        await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body,
          IfMatch: etag ?? undefined, IfNoneMatch: etag ? undefined : "*" }));
      },
    });
    productionErasureJournal(env); // Check the production configuration is accepted.
    await fixture.$executeRaw`CREATE TABLE IF NOT EXISTS public."_prisma_migrations"(migration_name text, finished_at timestamptz)`;
    await fixture.$executeRaw`INSERT INTO public."_prisma_migrations" VALUES('20261028100000_studio_schema',now())`;
    const inactiveEnv = { ...env, STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID: undefined };
    const mergeReceipt = join(root, "merge.json");
    const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
    writeFileSync(mergeReceipt, JSON.stringify({
      version: 1, verified: true, database: digest(databaseUrl!),
      copyDigest: digest("fixture"),
      migrationDigest: digest(readFileSync("prisma/migrations/20261028100000_studio_schema/migration.sql")),
    }));
    async function checkStudioWithoutJournal(activated: boolean) {
      const settings = { NODE_ENV: "production", STUDIO_MERGE_STATE_FILE: mergeReceipt,
        DATABASE_URL: databaseUrl, STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID: undefined };
      const previous = Object.keys(settings).map(key => [key, process.env[key]] as const);
      const set = (key: string, value: string | undefined) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      };
      Object.entries(settings).forEach(([key, value]) => set(key, value));
      try {
        const read = db.call<{ schema: number }>("studio_readiness_snapshot");
        const claim = db.call<unknown[]>("studio_claim_jobs", {
          p_worker_id: "inactive-journal-fixture", p_limit: 1, p_lease_seconds: 60,
        });
        if (activated) await Promise.all([assert.rejects(read, { code: "KW011" }), assert.rejects(claim, { code: "KW011" })]);
        else {
          assert.equal((await read).schema, 29);
          assert(Array.isArray(await claim));
        }
      } finally {
        previous.forEach(([key, value]) => set(key, value));
      }
    }
    await checkStudioWithoutJournal(false);
    const dormantArchive = join(root, "dormant");
    const dormant = await run("bash", ["scripts/backup-unified-database.sh", "fixture", dormantArchive], inactiveEnv);
    assert.equal(dormant.code, 0, dormant.output);
    assert.equal(JSON.parse(readFileSync(join(dormantArchive, "erasure-watermark.json"), "utf8")).inactive, true);
    async function inactiveDrill(archive: string, serviceName: string, pass: boolean) {
      const result = await run("bash", ["scripts/drill-unified-restore.sh", archive,
        "--live-inactive-service", serviceName], inactiveEnv);
      if (!pass) {
        assert.notEqual(result.code, 0, result.output);
        assert.match(result.output, /journal verification failed/);
        return;
      }
      assert.equal(result.code, 0, result.output);
      const location = result.output.match(/stopped disposable cluster: (.+)/)?.[1];
      assert(location, result.output);
      assert.deepEqual(JSON.parse(readFileSync(join(location, "erasure-replay.json"), "utf8")),
        { inactive: true, verifiedAgainstLivePrimary: true });
    }
    await inactiveDrill(dormantArchive, "fixture", true);
    await inactiveDrill(dormantArchive, "service-does-not-exist", false);
    assert.notEqual((await run("bash", ["scripts/drill-unified-restore.sh", dormantArchive], inactiveEnv)).code, 0);
    const olderArchive = join(root, "pre-phase2");
    if (prePhase2) {
      const older = await run("bash", ["scripts/backup-unified-database.sh", "pre-phase2", olderArchive], inactiveEnv);
      assert.equal(older.code, 0, older.output);
      assert(!readFileSync(join(olderArchive, "SHA256SUMS"), "utf8").includes("erasure-watermark.json"));
      await inactiveDrill(olderArchive, "pre-phase2", true);
    }
    await journal.initialize();
    await db.call("studio_set_knowledge_erasure_ready", { p_ledger: ledgerId });
    await checkStudioWithoutJournal(true);
    const blockedBackup = await run("bash", ["scripts/backup-unified-database.sh", "fixture", join(root, "blocked")], inactiveEnv);
    assert.notEqual(blockedBackup.code, 0);
    assert.match(blockedBackup.output, /journal verification failed/);
    await inactiveDrill(dormantArchive, "fixture", false);
    if (prePhase2) await inactiveDrill(olderArchive, "fixture", false);
    const otherLocation = randomUUID();
    await db.call("studio_create_substo_location", { p_location_id: actor.locationId, p_name: "Storage fixture", p_clerk_user_id: actor.userId });
    await db.call("studio_create_substo_location", { p_location_id: otherLocation, p_name: "Independent fixture", p_clerk_user_id: actor.userId });
    const originalId = randomUUID(), sharedUploadId = randomUUID(), ownUploadId = randomUUID(), outsideUploadId = randomUUID();
    const reference = await db.call<{ id: string }>("studio_save_record", { p_location_id: actor.locationId,
      p_record_id: originalId, p_kind: "reference", p_title: marker, p_payload_patch: { text: marker }, p_expected_version: 0, p_clerk_user_id: actor.userId });
    assert.equal(reference.id, originalId);
    const createUpload = async (locationId: string, recordId: string, uploadId: string) => {
      return db.call<{ object_key: string }>("studio_create_upload", { p_location_id: locationId, p_actor_app: actor.app,
        p_clerk_user_id: actor.userId, p_upload_id: uploadId, p_record_id: recordId, p_original_filename: "fixture.ogg",
        p_content_type: "audio/ogg", p_byte_size: 100, p_bucket_id: bucket });
    };
    const ownKey = (await createUpload(actor.locationId, originalId, ownUploadId)).object_key;
    const sharedKey = (await createUpload(actor.locationId, originalId, sharedUploadId)).object_key;
    const outsideKey = `${otherLocation}/uploads/${outsideUploadId}/original`;
    const unrelatedKey = `${actor.locationId}/unrelated/item`;
    for (const [key, body] of [[ownKey, marker], [sharedKey, "shared"], [outsideKey, "outside"], [unrelatedKey, "unrelated"]]) keys.set(key, body);
    await fixture.$executeRaw`INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,legacy_key_prefix)
      VALUES(${otherLocation},${bucket},${sharedKey},'shared.ogg',${actor.locationId}::uuid)`;
    const archive = join(root, "archive");
    const backup = await run("bash", ["scripts/backup-unified-database.sh", "fixture", archive], env);
    assert.equal(backup.code, 0, backup.output);
    assert.equal(JSON.parse(readFileSync(join(archive, "erasure-watermark.json"), "utf8")).position, 0);
    const preview = await previewKnowledgeErasure(db, actor, { kind: "library", originalId });
    assert(preview);
    const requestId = randomUUID();
    await fixture.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('knowledge-erasure:'||${actor.locationId},0))`;
      await assert.rejects(requestKnowledgeErasure(fixture, journal, actor, requestId, preview), { code: "55P03" });
    });
    assert.equal(await readKnowledgeErasure(db, actor, requestId), null);
    rejectAppend = true;
    await assert.rejects(requestKnowledgeErasure(fixture, journal, actor, requestId, preview));
    assert.equal(await readKnowledgeErasure(db, actor, requestId), null);
    rejectAppend = false;
    loseWriteResponse = true;
    await assert.rejects(requestKnowledgeErasure(fixture, journal, actor, requestId, preview));
    assert.equal(await readKnowledgeErasure(db, actor, requestId), null);
    loseWriteResponse = false;
    await reconcileKnowledgeErasure(fixture, journal);
    const status = await readKnowledgeErasure(db, actor, requestId);
    assert(status);
    assert.equal(status.pending.restore, undefined);
    assert.equal(status.pendingReasons?.backup_expiry?.backup_expiry_unverified, 1);
    assert.equal(status.pendingReasons?.database_retention?.physical_database_retention_unverified, 1);
    assert.equal((await requestKnowledgeErasure(fixture, journal, actor, requestId, preview)).outcome, "accepted");

    // Age just the synthetic request past the signed-URL quarantine period.
    await fixture.$executeRaw`UPDATE studio.studio_knowledge_erasure_requests SET database_applied_at=now()-interval '2 days'
      WHERE id=${requestId}::uuid`;
    const store = { ...r2, async deleteObject(key: string, signal?: AbortSignal) {
      await r2.deleteObject(key, signal);
      if (loseDeleteReceipt) throw Error("fixture lost the DELETE response");
    } };
    loseDeleteReceipt = true;
    for (let index = 0; index < 101; index++) keys.set(`${actor.locationId}/other/${index}`, "fixture");
    const firstPage = await runStudioErasurePurge(fixture, journal, store);
    assert.deepEqual(firstPage, { scanned: 1, acknowledged: 0, failed: 0 });
    assert.deepEqual(deleted, []);
    await fixture.$executeRaw`UPDATE studio.studio_knowledge_erasure_scan SET next_scan_at=now() WHERE request_id=${requestId}::uuid`;
    const interrupted = await runStudioErasurePurge(fixture, journal, store);
    assert.equal(interrupted.failed, 1);
    assert.equal(interrupted.acknowledged, 0);
    assert.deepEqual(deleted, [ownKey]);
    assert(!keys.has(ownKey));
    await assert.rejects(fixture.$executeRaw`INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename)
      VALUES(${actor.locationId},${bucket},${ownKey},'late.ogg')`,
      (error: unknown) => (error as { meta?: { code?: string } }).meta?.code === "KW010");
    loseDeleteReceipt = false;
    await fixture.$executeRaw`UPDATE studio.studio_knowledge_erasure_object_claims SET next_attempt_at=now() WHERE request_id=${requestId}::uuid`;
    assert.equal((await runStudioErasurePurge(fixture, journal, store)).acknowledged, 1);
    assert.deepEqual(deleted, [ownKey, ownKey]);
    for (const key of [sharedKey, outsideKey, unrelatedKey]) assert(keys.has(key));
    assert.equal((await readKnowledgeErasure(db, actor, requestId))?.pendingReasons?.object?.shared_or_registered_reference, 1);

    // Check an older retired binding and prove the same inventory excludes another Location.
    const oldBinding = randomUUID();
    await fixture.$executeRaw`INSERT INTO studio.studio_knowledge_subject_sources(location_id,id,kind,name,retired_at,enabled)
      VALUES(${actor.locationId},${oldBinding}::uuid,'website','fixture retired watch',now(),false),
      (${otherLocation},gen_random_uuid(),'website','other retired watch',now(),false)`;
    assert.deepEqual((await inventoryRetiredKnowledgeWatches(db, actor)).map(row => row.id), [oldBinding]);
    assert.deepEqual(await inventoryRetiredKnowledgeWatches(db, actor, oldBinding), []);

    const entryKey = ERASURE_LEDGER_PREFIX + ledgerId + "/records/00000001.json";
    const entry = keys.get(entryKey)!;
    const secondOriginal = randomUUID(), secondRequest = randomUUID();
    await db.call("studio_save_record", { p_location_id: actor.locationId,
      p_record_id: secondOriginal, p_kind: "reference", p_title: "Second fixture",
      p_payload_patch: {}, p_expected_version: 0, p_clerk_user_id: actor.userId });
    const secondPreview = await previewKnowledgeErasure(db, actor, { kind: "library", originalId: secondOriginal });
    assert(secondPreview);
    await fixture.$executeRaw`CREATE FUNCTION studio.fixture_reject_erasure_commit() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'fixture database could not commit'; END $$`;
    await fixture.$executeRaw`CREATE CONSTRAINT TRIGGER fixture_reject_erasure_commit
      AFTER INSERT ON studio.studio_knowledge_erasure_requests DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION studio.fixture_reject_erasure_commit()`;
    await assert.rejects(requestKnowledgeErasure(fixture, journal, actor, secondRequest, secondPreview));
    assert.equal(await readKnowledgeErasure(db, actor, secondRequest), null);
    assert.equal((await journal.load()).at(-1)?.entry?.requestId, secondRequest);
    await fixture.$executeRaw`DROP TRIGGER fixture_reject_erasure_commit ON studio.studio_knowledge_erasure_requests`;
    await fixture.$executeRaw`DROP FUNCTION studio.fixture_reject_erasure_commit()`;
    await reconcileKnowledgeErasure(fixture, journal);
    assert(await readKnowledgeErasure(db, actor, secondRequest));

    const afterArchive = join(root, "after-archive");
    const afterBackup = await run("bash", ["scripts/backup-unified-database.sh", "fixture", afterArchive], env);
    assert.equal(afterBackup.code, 0, afterBackup.output);
    assert.equal(JSON.parse(readFileSync(join(afterArchive, "erasure-watermark.json"), "utf8")).position, 2);
    keys.delete(entryKey); // Simulate a forbidden stale external view.
    const stale = await run("bash", ["scripts/drill-unified-restore.sh", archive], env);
    const failedDir = readdirSync(root).find(name => name.startsWith("estio-unified-restore."));
    const fixtureLogs = ["setup.log", "restore.log", "vector.toc", "vector.sql"].flatMap(file => {
      try { return [readFileSync(join(root, failedDir!, file), "utf8").slice(-1800)]; }
      catch { return []; }
    }).join("\n");
    assert.notEqual(stale.code, 0, stale.output);
    assert.match(stale.output, /journal verification failed/, fixtureLogs);
    keys.set(entryKey, entry.replace(originalId, randomUUID()));
    const tampered = await run("bash", ["scripts/drill-unified-restore.sh", archive], env);
    assert.notEqual(tampered.code, 0, tampered.output);
    assert.match(tampered.output, /journal verification failed/);
    keys.set(entryKey, entry);
    const restore = await run("bash", ["scripts/drill-unified-restore.sh", archive], env);
    assert.equal(restore.code, 0, restore.output);
    restoredDir = restore.output.match(/stopped disposable cluster: (.+)/)?.[1];
    assert(restoredDir);
    const pgEnv = { ...env, PGHOST: join(restoredDir, "socket"), PGPORT: "55443", PGUSER: "drill", PGDATABASE: "restored" };
    const start = await run("pg_ctl", ["-D", join(restoredDir, "db"), "-l", join(restoredDir, "assert.log"),
      "-o", `-k ${pgEnv.PGHOST} -h '' -p 55443`, "-w", "start"], pgEnv);
    assert.equal(start.code, 0, start.output);
    const closed = await run("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], pgEnv, `
SELECT studio.studio_assert_knowledge_erasure_ready('${ledgerId}');`);
    assert.notEqual(closed.code, 0);
    assert.match(closed.output, /recovery has not been verified/);
    const reopened = await run("node_modules/.bin/tsx", ["scripts/knowledge-erasure-journal.ts", "replay",
      join(archive, "erasure-watermark.json")], pgEnv);
    assert.equal(reopened.code, 0, reopened.output);
    const restored = await run("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], pgEnv, `
DO $$ DECLARE t record; hit boolean;
BEGIN
  IF NOT studio.studio_assert_knowledge_erasure_ready('${ledgerId}') THEN RAISE EXCEPTION 'No recovery proof'; END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests
    WHERE id='${requestId}' AND ledger_position=1 AND database_applied_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Newer journal was not applied'; END IF;
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='studio' LOOP
    EXECUTE format('select exists(select from studio.%I r where to_jsonb(r)::text like $1)',t.tablename) INTO hit USING '%${marker}%';
    IF hit THEN RAISE EXCEPTION 'Marker found in %',t.tablename; END IF;
  END LOOP;
  BEGIN
    PERFORM studio.studio_enqueue_job('${actor.locationId}','studio.source_details',
      jsonb_build_object('recordId','${originalId}'),null,'${actor.userId}',1);
    RAISE EXCEPTION 'Late job was accepted';
  EXCEPTION WHEN SQLSTATE 'KW010' THEN NULL; END;
END $$;`);
    assert.equal(restored.code, 0, restored.output);
    client.destroy();
  } finally {
    await fixture.$disconnect();
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const dir of readdirSync(root).filter(name => name.startsWith("estio-unified-restore."))) {
      await run("pg_ctl", ["-D", join(root, dir, "db"), "-m", "immediate", "stop"], process.env);
    }
    rmSync(root, { recursive: true, force: true });
  }
});
