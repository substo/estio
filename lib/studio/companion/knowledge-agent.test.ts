import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import test from "node:test";
import { knowledgeAgentCompletion, knowledgeAgentVersion } from "../knowledge-agent/tools";
import { createKnowledgeAgentHandler } from "./knowledge-agent";

const id = "ac000000-0000-4000-8000-000000000001";
const job = {
  id, location_id: "fixture", kind: "studio.knowledge_agent", lease_token: id, attempts: 1, max_attempts: 5,
  payload: { subjectId: id, topicId: id, sourceRevisionId: id, capability: id, pasteSubmissionId: id, promptVersion: knowledgeAgentVersion },
  route: { candidates: [{ kind: "device_codex" }] },
};
const context = { workerId: "test", signal: new AbortController().signal };
const base = {
  credentials: { origin: "http://localhost", token: "studio_device_" + "a".repeat(43) }, deviceId: id,
  enabled: () => true, usage: async () => ({ codex: { remaining: 80, windows: [], at: new Date().toISOString() } }),
};

test("a lease processes one bounded paste section through the Knowledge broker", async () => {
  const calls: string[] = [];
  const section = { partId: id, ordinal: 2, startByte: 65_536, endByte: 70_000, sourceBytes: 120_000, text: "The current section.", coverage: "partial" };
  const handler = createKnowledgeAgentHandler({
    ...base,
    fetcher: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.leaseToken, job.lease_token);
      calls.push(body.tool);
      return Response.json({ ok: true, data: body.tool === "read_source_chunk" ? section : { completeRequested: true, coverage: "partial" } });
    },
    adapter: () => ({
      provider: "codex",
      readiness: async () => ({ installed: true, authenticated: true, ready: true, loginMethod: "chatgpt", models: [] }),
      generate: async request => {
        assert.match(request.prompt, /current stored paste section/);
        assert.doesNotMatch(request.prompt, /The current section/);
        const socket = createConnection(request.knowledgeAgent!.args.at(-1)!);
        try {
          const call = async (name: string, args: object) => {
            const response = once(socket, "data");
            socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
            const [bytes] = await response;
            return JSON.parse(JSON.parse(String(bytes)).result.content[0].text);
          };
          assert.deepEqual(await call("read_source_chunk", { sourceRevisionId: id }), section);
          assert.equal((await call("complete_intake", { processedPartIds: [id], proposalIds: [], skipReason: "No new change." })).coverage, "partial");
          return request.validate("Section saved.");
        } finally {
          socket.destroy();
        }
      },
    }),
  });
  const result = knowledgeAgentCompletion.parse(await handler(job, context));
  assert.equal("provider" in result && result.provider, "codex");
  assert.deepEqual(calls, ["read_source_chunk", "complete_intake"]);
});

test("recovery after the final acknowledged section skips provider generation", async () => {
  const handler = createKnowledgeAgentHandler({
    ...base,
    adapter: () => assert.fail("A final checkpoint must avoid generation"),
    fetcher: async () => Response.json({ ok: true, data: { completeRequested: true, coverage: "complete" } }),
  });
  assert.deepEqual(knowledgeAgentCompletion.parse(await handler(job, context)), { knowledgeAgent: true, capability: id, checkpointOnly: true });
});
