import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mock, test } from "node:test";

const writes: unknown[] = [];
let impersonating = false;
let edition: "estio" | "substo" = "substo";
test.beforeEach(() => {
  writes.length = 0;
  impersonating = false;
  edition = "substo";
});
mock.module("server-only", { namedExports: {} });
mock.module(new URL("../db.ts", import.meta.url).href, { defaultExport: {} });
const auth = async () => ({ actor: impersonating ? { sub: "operator" } : null });
mock.module("@clerk/nextjs/server", { namedExports: { auth } });
// tsx also loads Clerk's CommonJS entry.
const nodeRequire = createRequire(import.meta.url);
const clerkPath = nodeRequire.resolve("@clerk/nextjs/server");
nodeRequire.cache[clerkPath] = { id: clerkPath, filename: clerkPath, loaded: true, exports: { auth } } as never;
mock.module(new URL("../studio/access.ts", import.meta.url).href, {
  namedExports: { getStudioAccess: async (locationId: string) => locationId === "workspace"
    ? { locationId, app: edition, userId: "member", role: "MEMBER" }
    : null },
});

test("scheduled outline permission uses the signed-in account and edition in its own command", async () => {
  const { AiRoutingError, saveKnowledgeSubscriptionOptIn } = await import("./routing-service");
  edition = "estio";
  assert.deepEqual(await saveKnowledgeSubscriptionOptIn("workspace", true, "outline"), { optedIn: true });
  edition = "substo";
  assert.deepEqual(await saveKnowledgeSubscriptionOptIn("workspace", false, "outline"), { optedIn: false });
  await assert.rejects(saveKnowledgeSubscriptionOptIn("different-workspace", true, "outline"), (error: unknown) =>
    error instanceof AiRoutingError && error.status === 403);
  impersonating = true;
  await assert.rejects(saveKnowledgeSubscriptionOptIn("workspace", true, "outline"), (error: unknown) =>
    error instanceof AiRoutingError && error.status === 403);
  assert.deepEqual(writes, [
    { name: "studio_set_knowledge_maintenance_subscription", args: { p_location: "workspace", p_app: "estio", p_user: "member", p_enabled: true } },
    { name: "studio_set_knowledge_maintenance_subscription", args: { p_location: "workspace", p_app: "substo", p_user: "member", p_enabled: false } },
  ]);
});
mock.module(new URL("../studio/studio-db.ts", import.meta.url).href, {
  namedExports: { studioDb: { async call(name: string, args: { p_enabled: boolean }) {
    writes.push({ name, args });
    return { optedIn: args.p_enabled };
  } } },
});

test("members manage only their own grant in the authorized Location", async () => {
  const { AiRoutingError, saveKnowledgeSubscriptionOptIn } = await import("./routing-service");
  assert.deepEqual(await saveKnowledgeSubscriptionOptIn("workspace", true), { optedIn: true });
  assert.deepEqual(await saveKnowledgeSubscriptionOptIn("workspace", false), { optedIn: false });
  await assert.rejects(saveKnowledgeSubscriptionOptIn("different-workspace", true), (error: unknown) =>
    error instanceof AiRoutingError && error.status === 403);
  impersonating = true;
  await assert.rejects(saveKnowledgeSubscriptionOptIn("workspace", true), (error: unknown) =>
    error instanceof AiRoutingError && error.status === 403);
  assert.deepEqual(writes, [true, false].map(enabled => ({
    name: "studio_set_knowledge_subscription_optin",
    args: { p_location: "workspace", p_app: "substo", p_user: "member", p_enabled: enabled },
  })));
});
