import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { postgres } from "./postgres";
import { page } from "./media";
assert.match(process.env.PGHOST ?? "", /^\/tmp\/tmp[\w-]+$/);
const query = (input: string) =>
  JSON.parse(execFileSync("psql", ["-XwAt", "-v", "ON_ERROR_STOP=1"], { input, encoding: "utf8" }));
assert.equal(
  query(
    "SELECT inet_server_addr() IS NULL AND current_setting('listen_addresses')='' AS ok \\gset\nSELECT to_json(:'ok'::boolean)",
  ),
  true,
);
const start = performance.now();
const first = postgres(query, null);
assert.ok(first.db.statements);
assert.equal(page(query, null)[0].realm, "estio");
const next = postgres(query, first.next);
assert.equal(next.db.reset, false);
assert.ok(next.next.entries?.length);
console.log("Two PostgreSQL samples + media page ms", Math.round(performance.now() - start));
