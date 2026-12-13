import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { missingErasureEntries, type ErasureJournalMark } from "../lib/studio/knowledge-erasure-db";
import { productionErasureJournal, type ErasureJournal, type JournalPosition, type JournalRecord } from "../lib/studio/knowledge-erasure-journal";

type ArchiveWatermark = JournalPosition | { inactive: true };

function sql(input: string, env = process.env): string {
  return execFileSync("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1"], {
    env, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024,
  }).trim();
}

function inactiveDatabaseIdentity(env = process.env): string {
  // Use one read-only snapshot for the ledger, catalog and erasure state.
  return sql(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SET LOCAL statement_timeout = '10s';
    SET LOCAL lock_timeout = '1s';
    DO $check$
    BEGIN
      IF pg_is_in_recovery() OR NOT EXISTS (
        SELECT FROM public."_prisma_migrations"
        WHERE migration_name='20261028100000_studio_schema' AND finished_at IS NOT NULL
      ) THEN RAISE EXCEPTION 'Expected the primary unified database'; END IF;
      IF to_regclass('studio.studio_knowledge_erasure_installation') IS NOT NULL THEN
        IF NOT studio.studio_assert_knowledge_erasure_ready(NULL) OR
          EXISTS (SELECT FROM studio.studio_knowledge_erasure_ready) THEN
          RAISE EXCEPTION 'Knowledge erasure is not inactive';
        END IF;
      ELSIF to_regclass('studio.studio_knowledge_erasure_requests') IS NOT NULL
        OR to_regclass('studio.studio_knowledge_erasure_ready') IS NOT NULL
        OR EXISTS (SELECT FROM public."_prisma_migrations"
          WHERE migration_name >= '20261219235000' AND migration_name < '20261219239000')
      THEN RAISE EXCEPTION 'Ambiguous Knowledge erasure schema'; END IF;
    END $check$;
    SELECT c.system_identifier || ':' || d.oid FROM pg_control_system() c
    JOIN pg_database d ON d.datname=current_database();
    COMMIT;`, env);
}

class InactiveRestoreError extends Error {}

function verifyInactiveRestore(service: string, required?: ArchiveWatermark) {
  if (!service || !/^[a-zA-Z0-9_-]+$/.test(service) ||
      process.env.STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID !== undefined ||
      (required !== undefined && (!required || !("inactive" in required) || required.inactive !== true))) {
    throw new InactiveRestoreError("Check the inactive archive, live service name and journal configuration.");
  }
  const live = { ...process.env };
  // The target often uses a local socket. Use only the named service for the
  // live host, database and authentication settings.
  for (const key of Object.keys(live)) {
    if (key.startsWith("PG") && key !== "PGSERVICEFILE" && key !== "PGSYSCONFDIR") delete live[key];
  }
  live.PGSERVICE = service;
  live.PGCONNECT_TIMEOUT = "6";
  let targetIdentity: string, liveIdentity: string;
  try { targetIdentity = inactiveDatabaseIdentity(); }
  catch { throw new InactiveRestoreError("Could not verify the restore target's inactive state."); }
  try { liveIdentity = inactiveDatabaseIdentity(live); }
  catch { throw new InactiveRestoreError("Could not verify inactive state on the authoritative live primary."); }
  if (!/^\d+:\d+$/.test(liveIdentity) || !/^\d+:\d+$/.test(targetIdentity) || liveIdentity === targetIdentity) {
    throw new InactiveRestoreError("Live evidence must come from a separate primary database.");
  }
}
function jsonArgument(value: unknown): string {
  return `convert_from(decode('${Buffer.from(JSON.stringify(value)).toString("hex")}','hex'),'UTF8')::jsonb`;
}
function databaseMarks(): ErasureJournalMark[] {
  return JSON.parse(sql(`SELECT coalesce(jsonb_agg(x),'[]'::jsonb) FROM (
    SELECT location_id AS "locationId", id AS "requestId", ledger_position AS position, ledger_mac AS mac
    FROM studio.studio_knowledge_erasure_requests LIMIT 10001) x;`));
}

function watermark(record: JournalRecord): JournalPosition {
  return { ledgerId: record.ledgerId, position: record.position, mac: record.mac };
}

export async function executeErasureJournalCommand(
  journal: ErasureJournal, command: string, required?: ArchiveWatermark,
): Promise<JournalPosition> {
  if (command === "replay") sql("DELETE FROM studio.studio_knowledge_erasure_ready;");
  const installation = sql("SELECT ledger_id FROM studio.studio_knowledge_erasure_installation;");
  if ((installation && installation !== journal.ledgerId) || (command === "check" && !installation)) {
    throw new Error("Knowledge erasure journal does not match the database installation");
  }
  const marks = databaseMarks();
  if (command === "initialize") {
    if (marks.length) throw new Error("Cannot initialize an empty journal for a database with erasure requests");
    await journal.initialize();
  } else if (command !== "check" && command !== "replay") {
    throw new Error("Invalid Knowledge erasure journal command");
  }
  const records = await journal.load();
  const tip = records[records.length - 1];
  if (required && "inactive" in required) {
    if (required.inactive !== true || installation || marks.length) throw new Error("Archive journal state is inconsistent");
  } else if (required !== undefined) {
    const record = required && records[required.position];
    if (!record || record.ledgerId !== required.ledgerId || record.mac !== required.mac ||
      !Number.isInteger(required.position)) throw new Error("External Knowledge erasure journal is older than the archive");
  }
  const missing = missingErasureEntries(records, marks);
  await journal.verifyTip(tip);
  if (command === "replay" || command === "initialize") {
    // All operations happen on an isolated database under operator control.
    // The trigger requires a journal position even during restore.
    sql(`BEGIN;
      SELECT pg_advisory_xact_lock(hashtextextended('studio-knowledge-erasure-journal',0));
      CREATE TEMP TABLE erasure_restore_log ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset(
        ${jsonArgument(missing.map(record => ({ ...record.entry, position: record.position, mac: record.mac })))}
      ) AS j("locationId" text,"requestId" uuid,kind text,"originalId" uuid,app text,actor text,
        "createdAt" timestamptz,dependencies jsonb,position integer,mac text);
      DO $replay$
      DECLARE j record;
      BEGIN
        FOR j IN SELECT * FROM erasure_restore_log ORDER BY position LOOP
          PERFORM studio.studio_replay_knowledge_erasure(j."locationId",j."requestId",j.kind,
            j."originalId",j.app,j.actor,j."createdAt",j.dependencies);
          PERFORM studio.studio_mark_knowledge_erasure_journal(j."locationId",j."requestId",j.position,j.mac);
        END LOOP;
      END $replay$;
      COMMIT;`);
    if (missingErasureEntries(records, databaseMarks()).length) throw new Error("Knowledge erasure replay is incomplete");
    await journal.verifyTip(tip);
    const id = jsonArgument(tip.ledgerId);
    sql(`SELECT studio.studio_set_knowledge_erasure_ready((${id}#>>'{}')::uuid);`);
  }
  return watermark(tip);
}

export async function runErasureJournalCommand(journal: ErasureJournal, args: string[]) {
  const [command, backupWatermark] = args;
  const required = backupWatermark ? JSON.parse(readFileSync(backupWatermark, "utf8")) : undefined;
  const position = await executeErasureJournalCommand(journal, command, required);
  const exportStartedAt = command === "check" ? process.env.ESTIO_ERASURE_BACKUP_STARTED_AT : undefined;
  process.stdout.write(JSON.stringify({ ...position, exportStartedAt }) + "\n");
}

if (require.main === module) {
  Promise.resolve().then(() => {
    const args = process.argv.slice(2);
    if (args[0] === "verify-inactive-restore") {
      const [, service, archive] = args;
      verifyInactiveRestore(service, archive ? JSON.parse(readFileSync(archive, "utf8")) : undefined);
      process.stdout.write(JSON.stringify({ inactive: true, verifiedAgainstLivePrimary: true }) + "\n");
      return;
    }
    // Keep exporting a unified archive before the feature is activated. An
    // inactive archive still needs current live evidence at recovery time.
    if (args[0] === "check" && !process.env.STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID && sql(`
      SELECT NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_installation)
         AND NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests);`) === "t") {
      process.stdout.write(JSON.stringify({ inactive: true, exportStartedAt: process.env.ESTIO_ERASURE_BACKUP_STARTED_AT }) + "\n");
      return;
    }
    return runErasureJournalCommand(productionErasureJournal(), args);
  }).catch((error: unknown) => {
    console.error("Knowledge erasure journal verification failed. Keep the recovery target isolated.");
    if (error instanceof InactiveRestoreError) console.error(error.message);
    process.exitCode = 1;
  });
}
