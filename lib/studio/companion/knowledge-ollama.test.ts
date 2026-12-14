import assert from "node:assert/strict";
import test from "node:test";
import { KnowledgeOllama } from "./knowledge-ollama";

const model = { name: "orchard:4b", digest: "a".repeat(64), context: 16_384 };
const signal = new AbortController().signal;

test("local readiness excludes remote and incompatible models and rechecks the digest", async () => {
  let digest = model.digest;
  const paths: string[] = [];
  const ollama = new KnowledgeOllama(async (url, init) => {
    const path = new URL(String(url)).pathname;
    paths.push(path);
    if (path === "/api/status") return Response.json({ cloud: { disabled: true } });
    if (path === "/api/tags") return Response.json({ models: [
      { name: model.name, digest }, { name: "orchard:cloud", digest },
      { name: "orchard:remote", digest, remote_host: "https://example.invalid" },
      { name: "orchard:embedding", digest },
    ] });
    assert.equal(path, "/api/show");
    const { model: selected } = JSON.parse(String(init?.body));
    const capabilities = selected === "orchard:embedding" ? ["embedding"] : ["completion"];
    return Response.json({ capabilities, model_info: { "general.architecture": "orchard", "orchard.context_length": model.context } });
  });
  assert.deepEqual(await ollama.discover(signal), [model]);
  assert.deepEqual(paths, ["/api/status", "/api/tags", "/api/show", "/api/show"]);
  await ollama.check(model, signal);
  digest = "b".repeat(64);
  await assert.rejects(ollama.check(model, signal), { code: "local_model_unavailable" });
});

test("oversized whole input stops before any inference or other network call", async () => {
  const ollama = new KnowledgeOllama(async () => { throw new Error("Unexpected request"); });
  await assert.rejects(ollama.generate(model, [{ role: "user", content: "x".repeat(model.context) }], {}, 96_000, signal),
    { code: "knowledge_context_limit" });
});
