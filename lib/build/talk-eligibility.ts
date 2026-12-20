import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { catalogSpec, difficulty, profilesSpec, selectProfile, usageSpec, type JobSpec } from "./contract";
import { projectIdOf, type BuildProjectContext } from "./project-access";
import { routing } from "./store";

const review = { taskType: "review", tools: ["git-read"], quality: difficulty.hard, profileId: "auto" } as JobSpec;
const workerPolicy = z.object({
  catalog: catalogSpec.optional(), quotaBuckets: z.record(z.unknown()).optional(), usage: usageSpec.optional(),
});

// JSONB can reorder object keys. Reject lossy parsing, ambiguous IDs and malformed
// options (even inherited option names that can throw in the shared validator).
function allowedProfiles(raw: unknown, worker: unknown) {
  const meta = workerPolicy.safeParse(worker);
  if (!meta.success) return [];
  try {
    const policy = profilesSpec.safeParse(raw);
    if (!policy.success || !isDeepStrictEqual(policy.data, raw)) return [];
    const catalog = meta.data.catalog;
    return policy.data.filter(p => !catalog || catalog.some(c => c.provider === p.provider && c.model === p.model));
  } catch {
    return [];
  }
}

/** Use only inside the calling transaction, after locking the conversation.
 * A later dispatch must read policy again and check its own locked saved profile. */
export async function lockTalkPolicy(tx: Prisma.TransactionClient, project: BuildProjectContext) {
  const [control] = await tx.$queryRaw<{ profiles: unknown; worker: unknown }[]>`
    SELECT profiles, worker FROM "BuildControl" WHERE "projectId" = ${projectIdOf(project)} AND id = 'build' FOR SHARE`;
  return talkPolicy(control);
}

/** Evaluate one policy snapshot. This alone cannot authorize a dispatch. */
export function talkPolicy(control: { profiles: unknown; worker: unknown } | undefined) {
  const profiles = allowedProfiles(control?.profiles, control?.worker);
  const observed = routing(control?.worker ?? {});
  function choose(id?: string) {
    return selectProfile(id ? profiles.filter(p => p.id === id) : profiles, review, observed);
  }
  return {
    worker: control?.worker,
    choose,
    // Equality with a strictly validated entry checks the entire saved snapshot.
    // Never use Auto, a fallback, or just a provider/model pair for an existing Talk.
    pinned(saved: unknown) {
      const match = profiles.find(p => isDeepStrictEqual(p, saved));
      return match ? choose(match.id) : null;
    },
  };
}
