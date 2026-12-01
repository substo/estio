import type { KnowledgeAuthority } from "./knowledge-base-policy";

export interface KnowledgeWatchIntake {
  locationId: string;
  recordId: string;
  subjectId: string;
  watchId: string;
  authority: KnowledgeAuthority;
}

/** Loaded only when a watch has saved changed evidence. The curator lands in Phase 2. */
export async function enqueueKnowledgeWatchIntake(input: KnowledgeWatchIntake) {
  // @ts-ignore Phase 2 module is supplied when the feature branches are integrated.
  const { enqueueKnowledgeIntake } = await import("./knowledge-curator") as {
    enqueueKnowledgeIntake(input: KnowledgeWatchIntake): Promise<unknown>;
  };
  return enqueueKnowledgeIntake(input);
}
