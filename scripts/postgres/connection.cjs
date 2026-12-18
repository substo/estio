const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const receiptPath = "/home/martin/.deploy-state/studio-hetzner-ready.json";

function verify(env, receipt, migration) {
  const url = new URL(env.DATABASE_URL);
  const sha = value => createHash("sha256").update(value).digest("hex");
  if (env.STUDIO_MERGE_STATE_FILE !== receiptPath ||
      url.protocol !== "postgresql:" || url.username !== "estio_app" || !url.password ||
      url.host !== "127.0.0.1:5432" || url.pathname !== "/estio" ||
      [...url.searchParams.keys()].some(key => !["connection_limit","pool_timeout"].includes(key)) ||
      env.DIRECT_URL !== env.DATABASE_URL || receipt.version !== 1 || receipt.verified !== true ||
      !/^[a-f0-9]{64}$/.test(receipt.copyDigest) || !/^[a-f0-9]{64}$/.test(receipt.archiveDigest) ||
      receipt.database !== sha(env.DATABASE_URL) || receipt.migrationDigest !== sha(migration)) {
    throw Error("PostgreSQL target or verification receipt mismatch");
  }
}
if (require.main === module) {
  try {
    verify(process.env, JSON.parse(readFileSync(receiptPath, "utf8")),
      readFileSync("prisma/migrations/20261028100000_studio_schema/migration.sql"));
  } catch {
    console.error("PostgreSQL runtime or verification receipt unavailable");
    process.exitCode = 1;
  }
}
module.exports = {verify, receiptPath};
