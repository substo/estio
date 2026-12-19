import { z } from "zod";
import type { BuildJob, Prisma } from "@prisma/client";
import { id, jobSpec } from "./contract";
import { projectIdOf, type BuildProjectContext } from "./project-access";
import { makeStory, storyInput, type StoryInput } from "./story";

/** External work is a ledger observation, never a worker claim or execution grant. */
export const externalCommand = z.object({
  threadId: z.string().uuid(),
  // Optional: several pieces of work reported from one T3 thread each get their own record.
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/).optional(),
  revision: z.number().int().positive().optional(),
  spec: jobSpec.optional(),
  status: z.enum(["working", "blocked", "review", "done", "failed"]),
  note: z.string().trim().min(1).max(6000),
  evidence: z.array(z.string().trim().min(1).max(1000)).max(30).default([]),
  // Plain-language story shown first on the Build page; omitted keeps the current one.
  story: storyInput.optional(),
}).strict().superRefine((v, ctx) => {
  if (!v.revision && !v.spec) ctx.addIssue({ code: "custom", message: "Registration requires scope" });
  if (["review", "done"].includes(v.status) && !v.evidence.length) ctx.addIssue({ code: "custom", message: "Results require evidence" });
});
export type ExternalCommand = z.infer<typeof externalCommand>;
export function externalId(threadId: string, key?: string) { return `external-t3:${threadId}${key ? `:${key}` : ""}`; }

// Stories do not advance the revision. Lock the row before merging either kind of
// checkpoint change, even for direct callers outside the global advisory lock.
async function lockJob(tx: Prisma.TransactionClient, projectId: string, jobId: string) {
  const [job] = await tx.$queryRaw<Pick<BuildJob, "key" | "revision" | "state" | "checkpoint">[]>`
    SELECT "key", "revision", "state", "checkpoint" FROM "BuildJob"
    WHERE "projectId" = ${projectId} AND "id" = ${jobId} FOR UPDATE`;
  return job;
}

export async function trackExternal(tx: Prisma.TransactionClient, project: BuildProjectContext, input: ExternalCommand) {
  const projectId = projectIdOf(project);
  const id = externalId(input.threadId, input.key);
  const existing = await lockJob(tx, projectId, id);
  if (existing && (existing.key !== id || input.revision !== existing.revision || !existing.state.startsWith("external-"))) {
    throw new Error("External tracking revision conflict");
  }
  if (!existing && input.revision) throw new Error("External tracking record missing");
  if (existing && input.spec) throw new Error("Scope is immutable; register separate work for a new scope");

  // A registration can link the report to product records. Never attach a
  // foreign or missing node, or disclose which of those cases occurred.
  if (input.spec?.nodeIds.length) {
    const ids = [...new Set(input.spec.nodeIds)];
    const count = await tx.buildNode.count({ where: { projectId, id: { in: ids } } });
    if (count !== ids.length) throw new Error("Build record not found");
  }

  const at = new Date().toISOString();
  const old = (existing?.checkpoint ?? {}) as { external?: { history?: unknown[] }; t3?: object };
  const entry = { at, status: input.status, note: input.note, evidence: input.evidence };
  const checkpoint = {
    ...old,
    ...(input.story ? { story: makeStory(input.story, "worker") } : {}),
    external: { ...old.external, threadId: input.threadId, ...entry, history: [...(old.external?.history ?? []), entry].slice(-50) },
    t3: { ...old.t3, threadId: input.threadId }, nextStep: input.note,
  };
  const data = { state: `external-${input.status}`, checkpoint: checkpoint as Prisma.InputJsonValue };
  try {
    const job = existing
      ? await tx.buildJob.update({
        where: { projectId_key: { projectId, key: id }, id, revision: input.revision, state: existing.state },
        data: { ...data, revision: { increment: 1 } }, select: { revision: true, state: true },
      })
      : await tx.buildJob.create({
        data: { projectId, id, key: id, ...data, spec: input.spec as Prisma.InputJsonValue },
        select: { revision: true, state: true },
      });
    return { id, revision: job.revision, state: job.state, link: `/dearbuild#${id}` };
  } catch (error) {
    // Global IDs and keys still exist. Treat a collision just like a stale write.
    if (error instanceof Error && "code" in error && (error.code === "P2002" || error.code === "P2025")) {
      throw new Error("External tracking revision conflict");
    }
    throw error;
  }
}

/** Sets or replaces the story of any Build record (external or not). A story is description, not scope: no revision bump. */
export const storyCommand = z.object({ action: z.literal("story"), id, story: storyInput }).strict();
export async function setStory(tx: Prisma.TransactionClient, project: BuildProjectContext, jobId: string, story: StoryInput, by: "owner" | "worker") {
  const projectId = projectIdOf(project);
  const job = await lockJob(tx, projectId, jobId);
  if (!job) throw new Error("Build record not found");
  const written = makeStory(story, by);
  await tx.buildJob.update({ where: { projectId, id: jobId }, select: { id: true }, data: { checkpoint: { ...((job.checkpoint ?? {}) as object), story: written } as Prisma.InputJsonValue } });
  return { id: jobId, story: written, link: `/dearbuild#${jobId}` };
}
