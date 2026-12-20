// Fresh process. Only synthetic keys, private socket and observation IDs
// cross the restart. No pin, capture handle, Product read or admission gate.
import assert from "node:assert/strict";
import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";

async function main() {
  const { dir, database, ids, key } = JSON.parse(readFileSync(0, "utf8"));
  assert.equal(process.env.NODE_ENV, "test");
  assert.match(dir, /^\/tmp\/dearbuild-test-[a-zA-Z0-9]+$/);
  assert.ok(database === "postgres" || database === "restored");
  delete process.env.BUILD_INVENTORY_EVIDENCE;
  process.env.DATABASE_URL = process.env.DIRECT_URL =
    `postgresql://estio_review_app@127.0.0.1:55439/${database}?host=${encodeURIComponent(dir)}`;
  const mock = (name: string, exports: object) => { require.cache[require.resolve(name)] = { exports } as NodeModule; };
  mock("server-only", {});
  mock("next/headers", { headers: async () => new Headers({ host: "estio.co" }) });
  mock("@clerk/nextjs/server", { auth: async () => ({ userId: "clerk", actor: null }) });
  const { getAdminProject } = await import("./project-access");
  const { loadPublicationMap, previewPublicationMaps } = await import("./publication-map");
  const { default: db } = await import("../db");
  try {
    const actor = await getAdminProject();
    assert.ok(actor);
    const keys = { active: { id: "history", key: createSecretKey(Buffer.from(key, "hex")) }, verifyOnly: [] };
    const [first, absent, conflicting, second, rollback] = await Promise.all(
      ids.map((id: string) => loadPublicationMap(actor, keys, id)));
    const comparisons = await Promise.all([previewPublicationMaps(actor, first, second),
      previewPublicationMaps(actor, absent, second), previewPublicationMaps(actor, conflicting, second),
      previewPublicationMaps(actor, second, rollback)]);
    process.stdout.write(JSON.stringify(comparisons));
  } finally {
    await db.$disconnect();
  }
}
main().catch(() => { process.exitCode = 1; });
