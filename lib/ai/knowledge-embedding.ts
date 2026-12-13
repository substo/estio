import { z } from "zod";

export const knowledgeEmbedding = {
  id: "multilingual-e5-small",
  model: "intfloat/multilingual-e5-small",
  revision: "0a68dcd3dad5b4962a78daa930087728292b241d",
  adapter: "e5-onnx-cpu-v1",
  dimensions: 384,
  files: [
    { path: "onnx/model.onnx", minBytes: 470268510, sha256: "ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665" },
    { path: "onnx/tokenizer.json", minBytes: 17082730, sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39" },
  ],
  prefixes: { query: "query: ", passage: "passage: " },
  packages: ["onnxruntime==1.23.2", "tokenizers==0.22.1", "numpy==2.2.6", "huggingface_hub==0.36.0"],
} as const;

export const knowledgeEmbeddingVector = z.array(z.number().finite()).length(knowledgeEmbedding.dimensions)
  .refine(vector => Math.abs(vector.reduce((sum, value) => sum + value * value, 0) - 1) < 0.001);

export const knowledgeEmbeddingWork = z.object({
  lease: z.string().uuid(),
  profile: z.literal(knowledgeEmbedding.adapter),
  passages: z.array(z.string().min(1).max(4000)).min(1).max(8),
}).strict();

export const knowledgeEmbeddingReturn = z.object({
  lease: z.string().uuid(),
  profile: z.literal(knowledgeEmbedding.adapter),
  vectors: z.array(knowledgeEmbeddingVector).min(1).max(8),
}).strict();

export const knowledgeQueryEmbedding = z.object({
  profile: z.literal(knowledgeEmbedding.adapter), vector: knowledgeEmbeddingVector,
}).strict();
