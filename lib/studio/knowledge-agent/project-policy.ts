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


const projectPathToken = z.string().regex(/^[0-9a-f]{24}$/);
export const projectDependencyPositions = z.record(projectPathToken, z.record(projectPathToken, projectOid.nullable())
  .refine(targets => Object.keys(targets).length <= 8)).refine(files => Object.keys(files).length <= 6);

export const projectHistoryPosition = z.object({
  tip: projectOid,
  base: projectOid.nullable(),
  nextOffset: z.number().int().nonnegative().nullable(),
}).strict();

export const projectMetadataPosition = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  nextOffset: z.number().int().positive().max(240),
}).strict();

export const projectOverviewCheckpoint = z.object({
  base: z.string().uuid().nullable(),
  complete: z.boolean(),
  remaining: z.number().int().nonnegative(),
  completed: z.number().int().min(0).max(8),
  conversationFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  conversationState: z.enum(["not_configured", "ready", "limited", "unavailable"]),
  conversationCount: z.number().int().min(0).max(240),
  historyPending: z.boolean(),
  history: projectHistoryPosition.optional(),
  metadataPending: z.boolean(),
  metadata: projectMetadataPosition.optional(),
  rebuilt: z.boolean(),
  dependencies: z.record(z.string().max(120), projectDependencyPositions).optional(),
}).strict();

export const projectTopicPositions = z.record(z.string().regex(/^[a-f0-9]{32}$/), z.string().regex(/^[a-f0-9]{64}$/))
  .refine(positions => Object.keys(positions).length <= 240);
export const projectTopicScope = z.object({ name: z.string().max(500), terms: z.array(z.string().max(500)).min(1).max(12) }).strict();
export const projectTopicCheckpoint = projectOverviewCheckpoint.extend({
  selection: z.string().regex(/^[a-f0-9]{64}$/), exchanges: projectTopicPositions, exchangeIndex: projectTopicPositions,
  exchangesPending: z.boolean(), awaitingReply: z.boolean(), exchangesRead: z.number().int().min(0).max(16).optional(),
});

export const projectTurnAnchor = z.object({
  conversation: z.string().regex(/^[a-f0-9]{32}$/),
  at: z.string().datetime(),
  role: z.enum(["user", "assistant", "tool"]),
  agent: z.enum(["t3_code", "codex", "claude_code"]),
}).strict();

export const projectClaimKind = z.enum(["current_behavior", "change", "rationale", "participant_decision", "proposal", "unresolved", "unimplemented_plan"]);
