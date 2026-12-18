// Run under the maintenance lease with the frozen source, before application startup.
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const {readFileSync,writeFileSync,linkSync,unlinkSync,existsSync} = require("node:fs");
const path = require("node:path");
const {receiptPath,verify} = require("./connection.cjs");
const sha = v=>createHash("sha256").update(v).digest("hex");
const root="/root/.config/estio/postgres";
const archive=path.join(root,"final-export");

function compare(source,target) {
  const lines=source.trim().split("\n");
  if (source!==target || lines.filter(l=>l.startsWith("table:")).length!==301 ||
      !lines.includes("migrations|295") || !lines.some(l=>l.startsWith("table:public._prisma_migrations|")) ||
      !lines.some(l=>l.startsWith("table:public.UserLocationRole|")) ||
      !lines.some(l=>l.startsWith("view:studio.studio_location_members|")) || !lines.some(l=>l.startsWith("function:")) || !lines.some(l=>l.startsWith("sequence:"))) {
    throw Error("Source and destination inventory must match the reviewed 301-table snapshot");
  }
  return sha(source);
}
function main() {
  if (process.getuid()!==0 || !existsSync("/home/martin/.deploy-state/postgres-claims-held") ||
      existsSync(receiptPath) || process.env.PGSERVICEFILE!==root+"/services") throw Error("Unexpected operator state");
  execFileSync("sha256sum",["--check","SHA256SUMS"],{cwd:archive});
  const read=(service,args)=>execFileSync("psql",["-XwqAt","-v","ON_ERROR_STOP=1","service="+service,...args],
    {encoding:"utf8",maxBuffer:8*1024*1024});
  const owner="estio_estio_owner";
  const checkErasure=()=>execFileSync("node_modules/.bin/tsx",["scripts/knowledge-erasure-journal.ts",
    "verify-inactive-restore","original",archive+"/erasure-watermark.json"],{env:{...process.env,PGSERVICE:owner}});
  checkErasure();
  const inventory=["-f",path.join(__dirname,"inventory.sql")];
  const target=read(owner,inventory);
  const source=read("original",inventory);
  const copyDigest=compare(source,target);
  writeFileSync(archive+"/matched.inventory",target,{flag:"wx",mode:0o600});
  const runtime=read("estio_estio_app",["-c",`select current_database(),current_user,inet_server_addr(),
    has_schema_privilege('public','create'),has_table_privilege('public._prisma_migrations','update'),
    has_function_privilege('studio.studio_claim_jobs(text,integer,integer)','execute'),
    studio.studio_assert_knowledge_erasure_ready(null),studio.studio_readiness_snapshot()->>'schema'`]);
  if(runtime.trim()!=="estio|estio_app|127.0.0.1|f|f|t|t|29") throw Error("Unexpected runtime identity or permissions");
  const receipt={version:1,verified:true,verifiedAt:new Date().toISOString(),database:sha(process.env.DATABASE_URL),
    migrationDigest:sha(readFileSync("prisma/migrations/20261028100000_studio_schema/migration.sql")),
    copyDigest,archiveDigest:sha(readFileSync(archive+"/database.dump")),
    cluster:read(owner,["-c","select system_identifier from pg_control_system()"]).trim()};
  verify(process.env,receipt,readFileSync("prisma/migrations/20261028100000_studio_schema/migration.sql"));
  const offsite=JSON.parse(readFileSync(root+"/final.json","utf8"));
  if(!offsite.verifiedAt || !offsite.key.startsWith("postgres-backups/estio/manual/") ||
    !/^[a-f0-9]{64}$/.test(offsite.sha256)) throw Error("Missing verified backup");
  checkErasure();
  const tmp=receiptPath+"."+process.pid;
  writeFileSync(tmp,JSON.stringify(receipt)+"\n",{flag:"wx",mode:0o600});
  linkSync(tmp,receiptPath);
  unlinkSync(tmp);
  console.log("Matched source and target, verified erasure, permissions and archive. Installed new receipt.");
}
if(require.main===module) main();
module.exports={compare};
