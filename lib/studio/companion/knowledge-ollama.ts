import { request as httpRequest } from "node:http";
import { availableParallelism, totalmem } from "node:os";
import { Readable } from "node:stream";
import { z } from "zod";
import { StudioJobError } from "../worker/handlers";
import type { NativeUsage } from "./providers";
import { ollamaModelName, type OllamaKnowledgeModel } from "./knowledge-ollama-policy";
import type { ResourceSample } from "./metrics";

const origin = "http://127.0.0.1:11434";
const listing = z.object({ models: z.array(z.unknown()) });
const installedModel = z.object({ name: z.string().max(120).regex(ollamaModelName), digest: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().positive().safe(),
  remote_model: z.string().nullish(), remote_host: z.string().nullish() });
const modelInfo = z.object({ capabilities: z.array(z.string()), model_info: z.record(z.unknown()),
  remote_model: z.string().optional(), remote_host: z.string().optional() });
const result = z.object({ model: z.string(), done: z.literal(true), done_reason: z.literal("stop"),
  message: z.object({ content: z.string().max(24_000) }),
  prompt_eval_count: z.number().int().nonnegative(), eval_count: z.number().int().nonnegative(),
  prompt_eval_cached_count: z.number().int().nonnegative().optional(), remote_model: z.string().optional(), remote_host: z.string().optional() });

const unavailable = () => new StudioJobError("local_model_unavailable",
  "Open Ollama, disable its cloud features, and select an installed text model in AI settings.", false);

// Bypass ambient proxy configuration. The request address is always the Mac's loopback interface.
const loopbackRequest: typeof fetch = async (target, options) => new Promise((resolve, reject) => {
  const request = httpRequest(String(target), { agent: false, method: options?.method,
    headers: Object.fromEntries(new Headers(options?.headers)), signal: options?.signal ?? undefined }, response => {
    if (response.statusCode !== 200) {
      response.destroy();
      reject(unavailable());
      return;
    }
    resolve(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>));
  });
  request.once("error", reject);
  request.end(typeof options?.body === "string" ? options.body : undefined);
});

type Message = { role: "system" | "user" | "assistant"; content: string };

export class OllamaContextLimit extends StudioJobError {
  constructor(message: string) { super("knowledge_context_limit", message, false); }
}

const MiB = 1024 ** 2;
function contextThatFits(info: Record<string, unknown>, arch: string, size: number, sample?: ResourceSample) {
  const integer = (key: string) => {
    const value = info[arch + "." + key];
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
  };
  const context = integer("context_length");
  const layers = integer("block_count");
  const heads = integer("attention.head_count");
  const kvHeads = integer("attention.head_count_kv") || heads;
  const headWidth = Math.ceil(integer("embedding_length") / heads);
  const key = integer("attention.key_length") || headWidth;
  const value = integer("attention.value_length") || headWidth;
  // Size the KV cache for F16 keys and values, with room for weights, runtime buffers and the OS.
  const bytesPerToken = 2 * layers * kvHeads * (key + value);
  if (!Number.isSafeInteger(bytesPerToken) || bytesPerToken <= 0) return 0;
  const total = sample?.totalBytes ?? totalmem();
  const available = sample ? total * sample.freePercent / 100 : total;
  const budget = Math.min(available - 768 * MiB, total - Math.max(2560 * MiB, total * 0.3));
  const fitted = Math.floor((budget - size * 1.15 - 768 * MiB) / bytesPerToken / 1024) * 1024;
  return Math.min(context, fitted, 96_000);
}

export class KnowledgeOllama {
  private proof = new Set<string>();

  constructor(private readonly request: typeof fetch = loopbackRequest,
    private readonly resources?: () => ResourceSample | undefined) {}

  private async json(path: "/api/version" | "/api/status" | "/api/tags" | "/api/show" | "/api/chat", signal: AbortSignal, payload?: object) {
    const response = await this.request(origin + path, {
      method: payload ? "POST" : "GET", signal, redirect: "error", cache: "no-store",
      ...(payload ? { headers: { "content-type": "application/json" }, body: JSON.stringify(payload) } : {}),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw unavailable();
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1024 * 1024) throw unavailable();
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  }

  private async requireOffline(signal: AbortSignal) {
    // Older servers without this status endpoint cannot prove that the local daemon has cloud disabled.
    const status = z.object({ cloud: z.object({ disabled: z.literal(true) }) }).safeParse(await this.json("/api/status", signal));
    if (!status.success) throw unavailable();
  }

  private async installed(signal: AbortSignal) {
    await this.requireOffline(signal);
    return listing.parse(await this.json("/api/tags", signal)).models.flatMap(model => {
      const row = installedModel.safeParse(model);
      return row.success && !row.data.remote_model && !row.data.remote_host ? [row.data] : [];
    });
  }

  private async inspect({ name, digest, size }: z.infer<typeof installedModel>, signal: AbortSignal, sample?: ResourceSample): Promise<OllamaKnowledgeModel> {
    const info = modelInfo.parse(await this.json("/api/show", signal, { model: name }));
    const arch = info.model_info["general.architecture"];
    if (!info.capabilities.includes("completion") || info.remote_model || info.remote_host
      || typeof arch !== "string") throw unavailable();
    const context = contextThatFits(info.model_info, arch, size, sample);
    if (context < 4096) throw unavailable();
    return { name, digest, context };
  }

  async discover(signal: AbortSignal) {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
    try {
      const models: OllamaKnowledgeModel[] = [];
      for (const installed of (await this.installed(bounded)).slice(0, 20)) {
        const model = await this.inspect(installed, bounded, this.resources?.()).catch(() => null);
        if (model) models.push(model);
      }
      return models;
    } catch { return []; }
  }

  async check(model: OllamaKnowledgeModel, signal: AbortSignal, sample = this.resources?.()) {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
    try {
      if (this.resources && !sample) throw unavailable();
      const installed = (await this.installed(bounded)).find(row => row.name === model.name && row.digest === model.digest);
      if (!installed) throw unavailable();
      const current = await this.inspect(installed, bounded, sample);
      return Math.min(model.context, current.context);
    } catch {
      signal.throwIfAborted();
      throw unavailable();
    }
  }

  async admit(model: OllamaKnowledgeModel, signal: AbortSignal) {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
    try {
      model = { ...model, context: await this.check(model, bounded) };
      const { version } = z.object({ version: z.string().max(40).regex(/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/) }).parse(await this.json("/api/version", bounded));
      const key = JSON.stringify([version, model.name, model.digest, model.context]);
      if (this.proof.has(key)) return model;
      const check = await this.generate(model, [{ role: "user", content: 'Synthetic format check. Return {"ready":true}.' }], {
        type: "object", properties: { ready: { const: true } }, required: ["ready"], additionalProperties: false,
      }, 8192, bounded);
      z.object({ ready: z.literal(true) }).strict().parse(check.value);
      if (this.proof.size >= 20) this.proof.clear();
      this.proof.add(key);
      return model;
    } catch {
      signal.throwIfAborted();
      throw unavailable();
    }
  }

  async generate(model: OllamaKnowledgeModel, messages: Message[], schema: object, remainingTokens: number, signal: AbortSignal, authorize?: () => Promise<void>) {
    signal.throwIfAborted();
    // Budget prompt framing and each message in UTF-8 bytes before sending the whole prompt.
    const inputBound = 512 + Buffer.byteLength(JSON.stringify(messages)) + Buffer.byteLength(JSON.stringify(schema));
    if (model.context - inputBound < 256 || remainingTokens - inputBound < 256) throw this.contextLimit(inputBound);
    const sample = this.resources?.();
    const context = await this.check(model, signal, sample);
    const maxOutput = Math.min(4096, context - inputBound, remainingTokens - inputBound);
    if (maxOutput < 256) throw this.contextLimit(inputBound);
    const cpuLoad = sample?.cpuLoad ?? 0.5;
    const threads = Math.max(1, Math.min(4, Math.floor(availableParallelism() * (1 - cpuLoad))));
    await authorize?.();
    signal.throwIfAborted();
    const raw = result.parse(await this.json("/api/chat", signal, {
      model: model.name, messages, format: schema, stream: false, think: false, truncate: false, shift: false, keep_alive: 0,
      options: { num_ctx: Math.max(4096, inputBound + maxOutput), num_predict: maxOutput, num_thread: threads, temperature: 0 },
    }));
    if (raw.model !== model.name || raw.remote_host || raw.remote_model) throw unavailable();
    const cached = Math.min(raw.prompt_eval_cached_count ?? 0, raw.prompt_eval_count);
    const usage = { input: raw.prompt_eval_count, cached, output: raw.eval_count } satisfies NativeUsage;
    if (usage.input + usage.output > remainingTokens) throw new StudioJobError("knowledge_token_limit",
      "The local model used the available tokens. Earlier complete sections are saved.", false);
    return { value: JSON.parse(raw.message.content) as unknown, usage };
  }
  private contextLimit(inputBound: number) {
    return new OllamaContextLimit(
      `The full prompt needs at least ${inputBound + 256} context tokens by the safe estimate. Choose an installed Research model with enough available context or use a new allowance if this one is exhausted.`);
  }
}
