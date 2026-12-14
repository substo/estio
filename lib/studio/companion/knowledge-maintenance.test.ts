import assert from "node:assert/strict";
import test from "node:test";
import { readDeviceCommand, safeDeviceCapabilities } from "../devices-policy";
import { knowledgeMaintenanceContext } from "../knowledge-maintenance-policy";
import type { StudioJob } from "../worker/queue";
import { createKnowledgeAgentHandler } from "./knowledge-agent";

const id = "ac000000-0000-4000-8000-000000000001";
const topicId = "ac000000-0000-4000-8000-000000000002";
const evidenceId = "ac000000-0000-4000-8000-000000000003";
const job: StudioJob = {
  id, location_id: "synthetic", device_id: id, kind: "studio.knowledge_agent",
  lease_token: id, attempts: 1, max_attempts: 2,
  route: { candidates: [{ kind: "device_codex", deviceId: id }] },
  payload: { maintenanceVersion: 1, subjectId: id, capability: id,
    runBudget: { deadline: new Date(Date.now() + 30_000).toISOString(), unitMs: 2000, unitTokens: 100, paidMicros: 0 } },
};
const context = { workerId: "test", signal: new AbortController().signal };
const outline = [
  { id, parentId: null, name: "Orchard", version: 0, namePinned: false, positionPinned: false },
  { id: topicId, parentId: id, name: "Permits", version: 1, namePinned: true, positionPinned: false },
];
const fact = { id, topicId, revision: 4, evidenceId, text: "Permits cover the north orchard.", quote: "A permit covers the north orchard." };
const editorial = [{ id, version: 2, text: "Use the full orchard name." }];
const proposed = { proposal: { change: {
  operation: "rename", topicId, name: "North orchard permits", reason: "The accepted permits apply only to the north orchard.",
}, evidence: [{ id, revision: 4, evidenceId }] } };

function fixture(tokens = 40, response: Record<string, unknown> = { outline, facts: [fact], editorial }) {
  const calls: string[] = [];
  const handler = createKnowledgeAgentHandler({
    deviceId: id, enabled: () => true,
    credentials: { origin: "http://localhost", token: "studio_device_" + "a".repeat(43) },
    usage: async () => ({ codex: { remaining: 80, windows: [], at: new Date().toISOString() } }),
    fetcher: async (_url, init) => {
      const body = readDeviceCommand("knowledge_agent_tool", JSON.parse(String(init?.body)));
      assert.equal(body.capability, id);
      assert.equal(body.leaseToken, job.lease_token);
      assert.equal(body.workerId, context.workerId);
      assert.deepEqual(body.input, {});
      calls.push(String(body.tool));
      return Response.json({ ok: true, data: response });
    },
    adapter: () => ({
      provider: "codex",
      readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
      generate: async request => {
        calls.push("generate");
        assert.equal(request.knowledgeAgent, undefined);
        assert.equal(request.webSearch, undefined);
        assert.equal(request.repositoryRoot, undefined);
        assert.match(request.prompt, /at most one reversible change/);
        const payload = JSON.parse(request.prompt.slice(request.prompt.lastIndexOf("\n\n") + 2));
        assert.deepEqual(payload, response);
        if (response.section) assert.match(request.prompt, /Do not propose moving or merging a topic in section.incompleteBranches/);
        else assert.doesNotMatch(request.prompt, /one section of a larger outline/);
        assert.ok(request.timeoutMs! <= 2000);
        request.onUsage?.({ input: tokens, cached: 5, output: 10 });
        return request.validate(proposed);
      },
    }),
  });
  return { calls, handler };
}

test("maintenance passes the current outline and evidence to the admitted model and validates the completion envelope", async () => {
  const { calls, handler } = fixture();
  const result = await handler(job, context);
  assert.deepEqual(calls, ["read_maintenance_context", "generate"]);
  const command = readDeviceCommand("complete", { jobId: id, workerId: "test", leaseToken: id, result });
  assert.deepEqual(command.result, { ...result, maintenance: proposed });
  assert.equal(safeDeviceCapabilities({ knowledgeAgentVersion: 1, knowledgeProjectAccessVersion: 1, knowledgeMaintenanceVersion: 1 }).knowledgeMaintenanceVersion, 1);
  assert.equal(readDeviceCommand("claim_scheduled", {
    workerId: "test", resourceMode: "normal", limit: 1, leaseSeconds: 30, knowledgeAgentReady: true, knowledgeMaintenanceVersion: 1,
  }).knowledgeMaintenanceVersion, 1);
});

test("maintenance passes partial coverage guidance while the v1 envelope accepts the bounded section", async () => {
  const section = { incompleteBranches: [topicId] };
  const response = { outline, facts: [fact], editorial, section };
  const { calls, handler } = fixture(40, response);
  const result = await handler(job, context);
  assert.deepEqual(result.maintenance, proposed);
  assert.deepEqual(calls, ["read_maintenance_context", "generate"]);
  const v1Context = knowledgeMaintenanceContext.omit({ section: true });
  assert.deepEqual(v1Context.parse(response), { outline, facts: [fact], editorial });
});

test("maintenance stops for stale scope or local-only jobs before generation and enforces the returned token use", async () => {
  const stale = fixture(40, { error: "stale_revision" });
  await assert.rejects(stale.handler(job, context), { code: "knowledge_maintenance_stale" });
  assert.deepEqual(stale.calls, ["read_maintenance_context"]);
  const local = fixture();
  await assert.rejects(local.handler({ ...job, payload: { ...job.payload, localOnly: true } }, context), { code: "invalid_job_payload" });
  assert.deepEqual(local.calls, []);
  const capped = fixture(100);
  await assert.rejects(capped.handler(job, context), { code: "knowledge_token_limit" });
});
