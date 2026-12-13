import assert from "node:assert/strict";
import test from "node:test";
import { AI_WORKFLOW_CAPABILITIES } from "../../ai/workflow-capabilities";
import { knowledgeEmbedding } from "../../ai/knowledge-embedding";
import { readDeviceCommand, safeDeviceCapabilities } from "../devices-policy";

test("Knowledge embeddings expose exactly the pinned local adapter", () => {
  assert.deepEqual(AI_WORKFLOW_CAPABILITIES.knowledge_embedding.routes, ["location_paired_mac_e5_onnx"]);
  assert.equal(AI_WORKFLOW_CAPABILITIES.knowledge_embedding.paidApi, false);
  assert.deepEqual(safeDeviceCapabilities({ knowledgeEmbeddingProfile: "gemini", key: "secret" }), {});
  assert.deepEqual(safeDeviceCapabilities({ knowledgeEmbeddingProfile: knowledgeEmbedding.adapter }),
    { knowledgeEmbeddingProfile: knowledgeEmbedding.adapter });
});

test("embedding return rejects wrong profiles, dimensions and non-unit vectors", () => {
  const valid = [1, ...Array(383).fill(0)];
  const request = { lease: "11111111-1111-4111-8111-111111111111", profile: knowledgeEmbedding.adapter, vectors: [valid] };
  assert.deepEqual(readDeviceCommand("knowledge_embedding_return", request), request);
  for (const bad of [[1], [Infinity, ...valid.slice(1)], [0, ...valid.slice(1)]]) {
    assert.throws(() => readDeviceCommand("knowledge_embedding_return", { ...request, vectors: [bad] }));
  }
  assert.throws(() => readDeviceCommand("knowledge_embedding_return", { ...request, profile: "paid-api" }));
  assert.throws(() => readDeviceCommand("knowledge_embedding_claim", { locationId: "other" }));
});
