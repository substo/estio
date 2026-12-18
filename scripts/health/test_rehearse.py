import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from rehearse import digest, rehearse, configuration


class Drill(unittest.TestCase):
    def test_roundtrip(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            root = Path(tmp)
            env = dict(COPYFILE_DISABLE="1", PATH=os.environ["PATH"], LC_ALL="C", PGHOST=tmp, PGUSER="fixture",
                       PGDATABASE="postgres", PGPORT="55493")

            def cmd(*args, out=subprocess.DEVNULL):
                subprocess.run(args, check=True, cwd=tmp, env=env, stdout=out, stderr=subprocess.DEVNULL)

            cmd("age-keygen", "-o", "identity")
            with open(root/"recipient", "wb") as out:
                cmd("age-keygen", "-y", "identity", out=out)
            cmd("initdb", "-D", "data", "-U", "fixture", "-A", "trust", "--no-locale", "-E", "UTF8")
            cmd("pg_ctl", "-D", "data", "-l", "fixture.log", "-o",
                "-k " + tmp + " -h '' -p 55493 -c shared_preload_libraries=pg_stat_statements", "-w", "start")
            try:
                cmd("psql", "-Xw", "-v", "ON_ERROR_STOP=1", "-c", """
                    CREATE SCHEMA extensions; CREATE EXTENSION pg_stat_statements WITH SCHEMA extensions;
                    CREATE SCHEMA studio; CREATE TABLE studio.studio_media_objects(
                    id uuid primary key,location_id text,bucket_id text,object_key text,byte_size bigint,sha256 text);
                    CREATE TABLE public."Location"(id text primary key,"authRealm" text);
                    INSERT INTO public."Location" VALUES ('synthetic','estio');
                    INSERT INTO studio.studio_media_objects VALUES(gen_random_uuid(),'synthetic','fixtures','synthetic/key',1,null);
                    ALTER TABLE studio.studio_media_objects ADD COLUMN legacy_key_prefix uuid;
                    CREATE TABLE public."_prisma_migrations"(migration_name text,finished_at timestamptz);
                    INSERT INTO public."_prisma_migrations" VALUES ('20261028100000_studio_schema',now());
                    CREATE TABLE studio.studio_location_members(location_id text,location_app text);
                    INSERT INTO studio.studio_location_members VALUES ('synthetic','estio');
                    CREATE FUNCTION studio.studio_readiness_snapshot() RETURNS jsonb
                      LANGUAGE sql AS $$ SELECT jsonb_build_object('schema',29) $$;
                    CREATE ROLE reader LOGIN; GRANT USAGE ON SCHEMA extensions,studio TO reader;
                    GRANT SELECT ON ALL TABLES IN SCHEMA public,studio TO reader;
                    """)
                subprocess.run(["node","--import","tsx","scripts/health/socket-test.ts"],check=True,env={**env,"PGUSER":"reader"})
                (root/"in").mkdir()
                cmd("pg_dump", "-Fc", "-f", "in/database.dump")
                with open(root/"in/database.toc","wb") as out:
                    cmd("pg_restore", "-l", "in/database.dump", out=out)
            finally:
                cmd("pg_ctl", "-D", "data", "-m", "fast", "-w", "stop")
            (root/"in/service-functions.tsv").write_text("studio.studio_readiness_snapshot()\n")
            (root/"in/erasure-watermark.json").write_text(json.dumps(dict(inactive=True,exportStartedAt="2026-01-01T10:00:00Z")))
            (root/"in/SHA256SUMS").write_text("".join(digest(f)+"  "+f.name+"\n" for f in (root/"in").iterdir()))
            cmd("bash", Path.cwd()/"scripts/postgres/backup-archive.sh", "in", tmp, "recipient")
            encrypted=root/"backup.tar.age"
            sha=digest(encrypted)
            receipt=root/(sha+".json")
            receipt.write_text(json.dumps(dict(sha256=sha,bytes=encrypted.stat().st_size,verifiedAt="2026-01-01T10:05:00.000Z",
                key="postgres-backups/estio/scheduled/2026-01-01/2026-01-01T100500.000Z-12345678-1234-1234-1234-123456789abc.tar.age")))
            receipt.chmod(0o600)
            encrypted.rename(receipt.with_suffix(".tar.age"))
            with patch("rehearse.shutil.disk_usage") as disk:
                disk.return_value.free=40*2**30
                evidence=rehearse(receipt,root/"identity",root,{})
                self.assertEqual(evidence["stage"],"verified")
                self.assertFalse(evidence["isolated"] or evidence["config"])
                config={k:"synthetic" for k in ("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY","CLERK_SECRET_KEY","CLERK_ENCRYPTION_KEY",
                    "STUDIO_R2_BUCKET_NAME","STUDIO_R2_ACCESS_KEY_ID","STUDIO_R2_SECRET_ACCESS_KEY","GCP_KMS_KEY_PATH")}
                config.update(SUBSTO_CLERK_PUBLISHABLE_KEY="other",SUBSTO_CLERK_SECRET_KEY="other",
                    GCP_KMS_CREDENTIALS_FILE=str(receipt),STUDIO_SECRETS_KEY="YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE=")
                self.assertTrue(configuration(config))
                config["SUBSTO_CLERK_SECRET_KEY"]=config["CLERK_SECRET_KEY"]
                self.assertFalse(configuration(config))
                svc=root/"service"
                svc.write_text("[synthetic]\nhost="+tmp+"\nport=55493\nuser=fixture\ndbname=postgres\n")
                svc.chmod(0o600)
                cmd("pg_ctl", "-D", "data", "-l", "fixture.log", "-o",
                    "-k " + tmp + " -h '' -p 55493", "-w", "start")
                try:
                    with patch.dict(os.environ, {"PGSERVICEFILE":str(svc)}):
                        restored=rehearse(receipt,root/"identity",root,{},"synthetic")
                        self.assertTrue(restored["isolated"])
                        self.assertEqual(restored["stage"],"restored")
                        print("Synthetic two-cluster drill ms",restored["elapsed"])
                        with self.assertRaises(subprocess.CalledProcessError):
                            rehearse(receipt,root/"identity",root,{},"unreachable")
                finally:
                    cmd("pg_ctl", "-D", "data", "-m", "fast", "-w", "stop")

                with self.assertRaises(Exception):
                    rehearse(receipt,root/"identity",root,{"STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID":"active"})
                disk.return_value.free=8*2**30
                with self.assertRaises(Exception):
                    rehearse(receipt,root/"identity",root,{})
                disk.return_value.free=40*2**30
                receipt.with_suffix(".tar.age").write_bytes(b"corrupt")
                with self.assertRaises(Exception):
                    rehearse(receipt,root/"identity",root,{})
            print("Synthetic independent archive verification ms",evidence["elapsed"])


if __name__=="__main__":
    os.umask(0o077)
    unittest.main()
