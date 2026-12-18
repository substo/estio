import { test } from "node:test";
import assert from "node:assert/strict";
import { databaseUrl } from "./database-url";
test("pooler compatibility only for Supavisor transaction connections", () => {
  const transaction = "postgresql://user@region.pooler.supabase.com:6543/postgres?connection_limit=3";
  assert.equal(databaseUrl(transaction), transaction+"&pgbouncer=true");
  for (const url of [transaction.replace("6543","5432"), transaction+"&pgbouncer=true","postgresql://app@127.0.0.1:5432/estio"]) {
    assert.equal(databaseUrl(url), url);
  }
});
test("local development rejects live databases and host overrides", () => {
  for (const name of ["region.pooler.supabase.com/postgres","127.0.0.1/estio","localhost/dev?host=remote","localhost/dev?host=/tmp&host=remote"]) {
    assert.throws(()=>databaseUrl("postgresql://"+name,true));
  }
  const fixture="postgresql://dev@localhost:55443/dev?host=/private/tmp/test";
  assert.equal(databaseUrl(fixture,true),fixture);
});
