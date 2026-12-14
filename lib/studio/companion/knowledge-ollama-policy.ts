import { z } from "zod";

// Exact installed Ollama name and tag. Remote selectors and URL-like names are excluded.
export const ollamaModelName = /^(?:[\w-]+\/)?[\w][\w.-]{0,78}:(?!cloud$|local$|[^:]*-cloud$)[\w][\w.-]{0,39}$/i;
export const ollamaKnowledgeModel = z.object({
  name: z.string().max(120).regex(ollamaModelName),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  context: z.number().int().min(4096).max(96_000),
});
export type OllamaKnowledgeModel = z.infer<typeof ollamaKnowledgeModel>;
