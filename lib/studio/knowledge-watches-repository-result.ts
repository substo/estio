import { z } from "zod";

export const MAX_REPOSITORY_FILE_BYTES = 16_000;
export const repositoryWatchPathPattern = /^[\w ./-]{1,160}\.md$/i;

export const repositoryWatchResult = z.object({
  repositoryFiles: z.array(z.object({
    path: z.string().regex(repositoryWatchPathPattern),
    text: z.string().min(1).max(MAX_REPOSITORY_FILE_BYTES),
  }).strict()).max(12),
  cursor: z.string().regex(repositoryWatchPathPattern).nullable(),
  history: z.string().max(800),
}).strict();
