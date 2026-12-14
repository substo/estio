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
      { name: model.name, digest, size: 2 ** 30 }, { name: "orchard:cloud", digest },
      { name: "orchard:remote", digest, remote_host: "https://example.invalid" },
      { name: "orchard:embedding", digest, size: 2 ** 29 },
    ] });
    assert.equal(path, "/api/show");
    const { model: selected } = JSON.parse(String(init?.body));
    const capabilities = selected === "orchard:embedding" ? ["embedding"] : ["completion"];
    return Response.json({ capabilities, model_info: { "general.architecture": "orchard", "orchard.context_length": model.context, "orchard.block_count": 24, "orchard.attention.head_count": 8, "orchard.attention.head_count_kv": 2, "orchard.embedding_length": 1024 } });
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

test("uses installed weight and KV metadata to cap context on 8 GiB and releases each model load", async () => {
  const size = 3.25 * 1024 ** 3;
  const sample = { totalBytes: 8 * 1024 ** 3, level: 1, freePercent: 70, swapUsedMb: 1000, cpuLoad: 0.6 };
  let contextSent = 0;
  let loaded = false;
  const ollama = new KnowledgeOllama(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/status") return Response.json({ cloud: { disabled: true } });
    if (path === "/api/tags") return Response.json({ models: [{ ...model, size }, { ...model, name: "large:latest", size: 6 * 1024 ** 3 }] });
    if (path === "/api/show") return Response.json({ capabilities: ["completion"], model_info: {
      "general.architecture": "orchard", "orchard.context_length": 96_000, "orchard.block_count": 24,
      "orchard.attention.head_count": 8, "orchard.attention.head_count_kv": 2, "orchard.embedding_length": 1024,
    } });
    assert.equal(path, "/api/chat");
    assert.equal(loaded, false);
    loaded = true;
    const body = JSON.parse(String(init?.body));
    contextSent = body.options.num_ctx;
    assert.equal(body.keep_alive, 0);
    assert.equal(body.truncate, false);
    assert.equal(body.messages[0].content, "Synthetic question");
    loaded = false;
    return Response.json({ model: model.name, done: true, done_reason: "stop", message: { content: "{}" }, prompt_eval_count: 7, eval_count: 2 });
  }, () => sample);
  const [fitted, rejected] = await ollama.discover(signal);
  assert.equal(rejected, undefined);
  assert.ok(fitted.context < model.context && fitted.context >= 4096);
  await ollama.generate(fitted, [{ role: "user", content: "Synthetic question" }], {}, 8000, signal);
  assert.ok(contextSent <= fitted.context);
  assert.equal(loaded, false);
});
