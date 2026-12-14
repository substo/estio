import { z } from "zod";
import { redactEvidenceSecrets } from "../companion/knowledge-conversation-redaction";

const rootPath = z.string().max(1024).regex(/^\/[^\x00-\x1f\x7f]+$/)
  .refine(path => path.slice(1).split("/").every(part => part && part !== "." && part !== ".."));
export const projectOid = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
export const projectRef = z.string().max(160).regex(/^refs\/(?:heads|remotes)\/[\w./-]+$/)
  .refine(ref => !ref.includes("..") && ref.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock")));
const relativePath = z.string().max(255).regex(/^[\w.\/()@+ [\]-]+$/)
  .refine(path => path.split("/").every(part => part && part !== "." && part !== ".."));
const unique = (values: string[]) => new Set(values).size === values.length;
const projectProvider = z.enum(["codex", "claude"]);
export const projectSourcePolicy = z.object({
  root: rootPath,
  ref: projectRef,
  exclude: z.array(relativePath).max(40).refine(unique),
  include: z.array(relativePath).max(40).refine(unique),
  providers: z.array(projectProvider).max(2).refine(unique),
  conversationRoots: z.array(rootPath).max(10).refine(unique),
  conversationProviders: z.array(z.enum(["t3", "codex", "claude"])).max(3).refine(unique),
  localOnly: z.boolean(),
  preferences: z.string().trim().max(600).transform(text => redactEvidenceSecrets(text)),
}).strict();

export const projectAccessGrant = z.object({
  version: z.literal(1),
  id: z.string().uuid(),
  locationId: z.string().min(1),
  app: z.enum(["estio", "substo"]),
  subjectId: z.string().uuid(),
  requester: z.string().min(1),
  deviceId: z.string().uuid(),
  registration: z.string().uuid(),
  rootId: z.string().regex(/^[0-9a-f]{64}$/),
  policy: projectSourcePolicy,
}).strict();

export const projectAccessRequest = z.object({ commit: projectOid.optional() }).strict();
export type ProjectSourcePolicy = z.infer<typeof projectSourcePolicy>;
