import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { backfillEta } from "./knowledge-conversations-policy";

const here = (file: string) => new URL(file, import.meta.url).href;
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
let updates: Array<{ id: string; subject_id: string; action: string; statement: string; target_statement: null }> = [];
let candidates: Array<{ kind: string }> = [{ kind: "chatgpt_subscription" }];
let routeOptions: Record<string, unknown> | undefined;
let llmOptions: Record<string, unknown> | undefined;
let due: unknown[] = [];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const db = {
  async call(name: string, args: Record<string, unknown>) {
    calls.push({ name, args });
    if (name === "studio_due_knowledge_triage") return due;
    if (name === "studio_get_knowledge_triage_preferences") return { location: { rules: [{ id: uuid(9), text: "Keep concrete tactics" }], version: 1 }, subject: null };
    if (name === "studio_record_knowledge_update_triage") {
      const decided = new Set((args.p_decisions as Array<{ key: string }>).map(item => item.key));
      updates = updates.filter(update => !decided.has(update.id));
      return (args.p_decisions as unknown[]).length;
    }
    return null;
  },
  async rows() { return updates.slice(0, 60); }, // the real query is LIMIT 60
  async one() { return null; },
};
mock.module("server-only", { namedExports: {} });
mock.module(here("./studio-db.ts"), { namedExports: { studioDb: db } });
mock.module(here("./access.ts"), { namedExports: { getStudioAccess: async () => null } });
mock.module(here("./paid-workspace.ts"), { namedExports: { requireOwnStudioCommandLocation: async () => { throw new Error("A scheduled sweep has no signed-in user"); } } });
mock.module(here("../ai/routing-service.ts"), { namedExports: { resolveLocationAiRoute: async () => { throw new Error("interactive route used by the sweep"); } } });
mock.module(here("../ai/location-ai-route.ts"), { namedExports: { resolveLocationAiRoute: async (_location: string, _operation: string, options: Record<string, unknown>) => {
  routeOptions = options; return { candidates, stopReason: null };
} } });
mock.module(here("../ai/llm.ts"), { namedExports: { callLLMWithMetadata: async (_a: unknown, _b: string, prompt: string, options: Record<string, unknown>) => {
  llmOptions = options;
  const ids = [...prompt.matchAll(/\bt\d+\b/g)].map(match => match[0]).filter((id, index, all) => all.indexOf(id) === index);
  return { text: JSON.stringify({ decisions: ids.map(id => ({ id, decision: "keep", reason: "Matches: concrete tactic" })) }), route: { actual: { model: "fixture" } } };
} } });

test("the schedule sweep sorts every undecided update in bounded rounds on the actor's own route and never uses a paid key", async () => {
  const { dispatchKnowledgeTriage } = await import("./knowledge-triage");
  due = [{ location_id: "loc", target: "updates", outline_id: null, app: "substo", actor: "owner", subject_id: null }];
  updates = Array.from({ length: 130 }, (_, index) => ({ id: uuid(index + 1), subject_id: uuid(100), action: "add", statement: `Tactic ${index}`, target_statement: null }));
  calls.length = 0;
  const result = await dispatchKnowledgeTriage(db as never, 5000);
  assert.equal(result.sorted, 130);
  assert.equal(updates.length, 0);
  assert.deepEqual(routeOptions, { background: true, actorId: "owner", authorizedBackgroundMac: true });
  assert.equal(llmOptions?.executionMode, "background");
  const marks = calls.filter(call => call.name === "studio_mark_knowledge_triage_sweep");
  assert.deepEqual(marks.map(call => [call.args.p_scope, call.args.p_state]), [["updates", "done"]]);
  assert.ok(calls.filter(call => call.name === "studio_record_knowledge_update_triage").length >= 3, "processed in several bounded rounds");
});

test("an unroutable or unauthorized scope backs off instead of spending a paid API key", async () => {
  const { dispatchKnowledgeTriage } = await import("./knowledge-triage");
  due = [{ location_id: "loc", target: "updates", outline_id: null, app: "substo", actor: "owner", subject_id: null },
    { location_id: "loc", target: "updates", outline_id: null, app: "substo", actor: null, subject_id: null }];
  updates = [{ id: uuid(1), subject_id: uuid(100), action: "add", statement: "Tactic", target_statement: null }];
  candidates = [{ kind: "openai_key" }];
  llmOptions = undefined;
  calls.length = 0;
  const result = await dispatchKnowledgeTriage(db as never, 5000);
  assert.equal(result.sorted, 0);
  assert.equal(llmOptions, undefined, "no hosted call was made with a paid key");
  const marks = calls.filter(call => call.name === "studio_mark_knowledge_triage_sweep");
  assert.deepEqual(marks.map(call => call.args.p_state), ["retry", "retry"]);
  assert.equal(updates.length, 1, "nothing was decided");
});

test("the backfill estimate comes from the rate so far and stays quiet until it can be honest", () => {
  const now = Date.parse("2026-12-02T10:30:00.000Z");
  const started = "2026-12-02T10:00:00.000Z";
  assert.equal(backfillEta({ read: 0, total: 400, startedAt: started }, now), null);
  assert.equal(backfillEta({ read: 40, total: 400 }, now), null);
  assert.equal(backfillEta({ read: 400, total: 400, startedAt: started, complete: true }, now), null);
  assert.equal(backfillEta({ read: 100, total: 400, startedAt: started }, now), "about 90 min left".replace("90 min", "1.5 h"));
  assert.equal(backfillEta({ read: 200, total: 400, startedAt: started, estimated: true }, now), "roughly 30 min left");
});
