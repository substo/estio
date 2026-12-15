import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Prisma } from "@prisma/client";
import type { AiConnection } from "./connections-model";

const location = "fixture-location";
const subject = "10000000-0000-4000-8000-000000000001";
const canDelegate = "studio_knowledge_paste_can_delegate";
const grantOwners = "studio_knowledge_subscription_optin_owners";
const grantReads: string[] = [];
let scoped = false;
let owners = ["teammate"];
const connections: AiConnection[] = [
  { id: "mac", deviceId: "mac", kind: "device_codex", ownerUserId: "teammate", scope: "device",
    label: "Codex", status: "ready", paid: false, models: [], modelsSource: "curated", defaultModel: null },
  { id: "api", kind: "openai_key", scope: "location", label: "OpenAI", status: "ready", paid: true,
    models: [], modelsSource: "catalog", defaultModel: null },
];

mock.module(new URL("../db.ts", import.meta.url).href, { defaultExport: {
  async $queryRaw(query: TemplateStringsArray | Prisma.Sql) {
    if (Array.isArray(query)) {
      assert.match(query.join(""), /from pg_proc/);
      return [
        { name: canDelegate, in_names: ["p_location", "p_subject"], in_types: ["text", "uuid"], retset: false, rettype: "boolean" },
        { name: grantOwners, in_names: ["p_location"], in_types: ["text"], retset: false, rettype: "jsonb" },
      ].map(signature => ({ ...signature, defaults: 0, typtype: "b" }));
    }
    const sql = query as Prisma.Sql;
    if (sql.text.includes("from studio.studio_location_ai_settings")) {
      assert.equal(sql.values.at(-1), location);
      return [{ v: { monthly_budget_micros: 10_000, held: 1, paid_fallback_enabled: true } }];
    }
    if (sql.text.includes(`studio.${canDelegate}(`)) {
      assert.deepEqual(sql.values, [JSON.stringify({ p_location: location, p_subject: subject })]);
      grantReads.push(canDelegate);
      return [{ v: !scoped }];
    }
    assert.match(sql.text, /studio\.studio_knowledge_subscription_optin_owners\(/);
    assert.deepEqual(sql.values, [JSON.stringify({ p_location: location })]);
    grantReads.push(grantOwners);
    return [{ v: owners }];
  },
} });
mock.module(new URL("./connections.ts", import.meta.url).href, { namedExports: {
  getAiConnections: async (id: string) => { assert.equal(id, location); return { connections }; },
} });
mock.module(new URL("../settings/service.ts", import.meta.url).href, { namedExports: {
  settingsService: { async getDocument({ scopeId }: { scopeId: string }) {
    assert.equal(scopeId, location);
    return { payload: { aiRouting: { version: 1, chain: connections.map(({ kind }) => ({ kind, model: null })) } } };
  } },
} });

test("the router reads current, Location-scoped grants only for eligible background pastes", async () => {
  const { resolveLocationAiRoute } = await import("./location-ai-route");
  const options = { background: true, actorId: "requester", authorizedBackgroundMac: true, pasteSubjectId: subject };
  const granted = await resolveLocationAiRoute(location, "knowledge_paste", options);
  assert.deepEqual(granted.candidates.map(c => [c.deviceId, c.delegated, c.paid]), [["mac", true, false]]);
  assert.deepEqual(grantReads.splice(0), [canDelegate, grantOwners]);

  owners = [];
  assert.deepEqual((await resolveLocationAiRoute(location, "knowledge_paste", options)).candidates, []);
  assert.deepEqual(grantReads.splice(0), [canDelegate, grantOwners]);

  scoped = true;
  owners = ["teammate"];
  assert.deepEqual((await resolveLocationAiRoute(location, "knowledge_paste", options)).candidates, []);
  assert.deepEqual(grantReads.splice(0), [canDelegate]);
});

test("ordinary routes skip the grants and keep the budget and background restrictions", async () => {
  const { resolveLocationAiRoute } = await import("./location-ai-route");
  const options = { actorId: "requester", pasteSubjectId: subject };
  const capped = await resolveLocationAiRoute(location, "knowledge_curate", options);
  assert.equal(capped.candidates.length, 0);
  assert.match(capped.stopReason ?? "", /monthly cap reached/);
  const unattended = await resolveLocationAiRoute(location, "knowledge_curate", { ...options, background: true });
  assert.equal(unattended.candidates.length, 0);
  assert.match(unattended.stopReason ?? "", /needs explicit approval to spend/);
  const personal = await resolveLocationAiRoute(location, "knowledge_curate", { ...options, actorId: "teammate" });
  assert.deepEqual(personal.candidates.map(c => [c.deviceId, c.paid]), [["mac", false]]);
  assert.deepEqual(grantReads, []);
});
