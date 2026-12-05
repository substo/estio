import { splitReadingBullet, type ReadingLevels } from "./knowledge-reading-levels-policy";

export type CascadeStatus = "waiting" | "queued" | "review" | "applied" | "unchanged" | "skipped" | "failed";
export type CascadeKind = "levels" | "parent" | "subject";

export type CascadeStep = {
  id: string;
  step: 2 | 3 | 4;
  kind: CascadeKind;
  targetKind: "takeaway" | "topic";
  targetId: string;
  name: string | null;
  status: CascadeStatus;
  decision: "update" | "unchanged" | null;
  reason: string | null;
  jobId: string | null;
  jobStatus: string | null;
  insightId: string | null;
  updatedAt: string;
  revision: string | null;
  /** Saved levels while a proposal is open, so the owner sees before and after. */
  before: ReadingLevels | null;
  proposal: ReadingLevels | null;
};

export type CascadeChain = { id: string; insightId: string | null; source: string | null; steps: CascadeStep[] };

export const isCascadeActive = (chain: CascadeChain) => {
  const next = chain.steps.find(step => !["applied", "unchanged", "skipped"].includes(step.status));
  return next?.status === "waiting" || next?.status === "queued";
};

/** The status line shown for a step. The wording follows the owner's request: what is happening, then what happened. */
export function cascadeStepLabel(step: Pick<CascadeStep, "kind" | "status" | "name">): string {
  const what = step.kind === "levels" ? "bullets" : step.kind === "subject" ? "subject overview" : `${step.name ?? "Parent"} overview`;
  switch (step.status) {
    case "waiting": return step.kind === "levels" ? "Waiting to update bullets" : `Waiting to check the ${what}`;
    case "queued": return step.kind === "levels" ? "Updating bullets…" : `Checking the ${what}…`;
    case "review": return step.kind === "levels" ? "Bullets update ready" : `${step.kind === "subject" ? "Subject overview" : "Overview"} update ready`;
    case "applied": return step.kind === "levels" ? "Bullets updated" : `${step.kind === "subject" ? "Subject overview" : "Overview"} updated`;
    case "unchanged": return step.kind === "levels" ? "Bullets unchanged" : `${step.kind === "subject" ? "Subject overview" : "Overview"} unchanged`;
    case "skipped": return step.kind === "levels" ? "Bullets update skipped" : `${step.kind === "subject" ? "Subject overview" : "Overview"} check skipped`;
    case "failed": return `Stopped at the ${what}`;
  }
}

/** A headline and bullets as one block of text, so the same word diff shows what a step would change. */
export function levelsText(levels: ReadingLevels | null | undefined): string {
  if (!levels) return "";
  return [levels.headline, ...levels.bullets.flatMap(bullet => {
    const { main, subs } = splitReadingBullet(typeof bullet === "string" ? bullet : bullet.text);
    return [`• ${main}`, ...subs.map(sub => `    – ${sub}`)];
  })].join("\n");
}
