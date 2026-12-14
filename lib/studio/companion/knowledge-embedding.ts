import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { knowledgeEmbedding, knowledgeEmbeddingVector, knowledgeEmbeddingWork } from "../../ai/knowledge-embedding";
import { hubFolder } from "../local-models";
import type { DeviceCredentials } from "./config";
import { deviceCall } from "./http-queue";
import { embeddingVenv, hubDirectory } from "./model-manager";
import { runNativeProcess } from "./process";

export class LocalKnowledgeEncoder {
  private verified: string | undefined;
  private running = false;

  constructor(
    private readonly snapshot = join(hubDirectory(), hubFolder(knowledgeEmbedding.model), "snapshots", knowledgeEmbedding.revision),
    private readonly python = join(embeddingVenv(), "bin", "python"),
    private readonly run = runNativeProcess,
    private readonly batchSize = 8,
  ) {}

  async ready() {
    try {
      const paths = knowledgeEmbedding.files.map(file => join(this.snapshot, file.path));
      const stats = await Promise.all([...paths, this.python].map(path => stat(path)));
      const stamp = stats.map(file => [file.ino, file.size, file.mtimeMs, file.ctimeMs].join(":")).join("/");
      if (this.verified === stamp) return true;
      for (const [index, path] of paths.entries()) {
        const hash = createHash("sha256");
        for await (const bytes of createReadStream(path)) hash.update(bytes);
        if (hash.digest("hex") !== knowledgeEmbedding.files[index].sha256) return false;
      }
      this.verified = stamp;
      return true;
    } catch { return false; }
  }

  async encode(kind: keyof typeof knowledgeEmbedding.prefixes, texts: string[], signal: AbortSignal) {
    if (this.running || texts.length < 1 || texts.length > 8 || texts.some(text => !text || text.length > 4000)) {
      throw new Error("knowledge_encoder_unavailable");
    }
    this.running = true;
    try {
      if (!await this.ready()) throw new Error("knowledge_encoder_unavailable");
      const { stdout } = await this.run({
        command: this.python,
        args: ["-I", fileURLToPath(new URL("../../../scripts/studio-knowledge/embed.py", import.meta.url)),
          this.snapshot, knowledgeEmbedding.prefixes[kind], String(this.batchSize)],
        input: JSON.stringify(texts), cwd: tmpdir(), signal, timeoutMs: 30_000, maxOutputBytes: 90_000, niceness: 10,
        env: { PATH: "/usr/bin:/bin", HF_HUB_OFFLINE: "1", TOKENIZERS_PARALLELISM: "false",
          OMP_NUM_THREADS: "2", VECLIB_MAXIMUM_THREADS: "2" },
      });
      return z.array(knowledgeEmbeddingVector).length(texts.length).parse(JSON.parse(stdout));
    } finally { this.running = false; }
  }
}

export async function runKnowledgeEmbeddingBatch(
  credentials: DeviceCredentials, encoder: Pick<LocalKnowledgeEncoder, "encode">, enabled: () => boolean, signal: AbortSignal,
  call = deviceCall,
) {
  if (signal.aborted || !enabled()) return;
  const { origin, token } = credentials;
  const work = await call(origin, token, "knowledge_embedding_claim", {}, knowledgeEmbeddingWork.nullable());
  if (!work || signal.aborted || !enabled()) return;
  const vectors = await encoder.encode("passage", work.passages, signal);
  if (!signal.aborted && enabled()) {
    await call(origin, token, "knowledge_embedding_return", { lease: work.lease, profile: work.profile, vectors }, z.boolean());
  }
}
