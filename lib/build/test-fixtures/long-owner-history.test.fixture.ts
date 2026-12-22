import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Generate independent, valid owner observations in bulk. No observation
// may become search evidence, even when it follows an accepted decision.
export async function fillFeedback(db: Pick<PrismaClient, "buildMemoryEvent">,
  projectId: string, subjectId: string, app: "estio" | "substo", end: number) {
  const where = { projectId, subjectId, app };
  const start = await db.buildMemoryEvent.count({ where });
  if (end <= start) throw Error("The test needs a longer history");
  const digest = (...values: unknown[]) => "owner-v1:" + createHash("sha256").update(JSON.stringify(values)).digest("hex");
  const at = new Date("2026-01-08T12:00:00.000Z");
  const actorId = "private-admin", text = "Private lunar telescope", reason = "Earlier feedback";
  await db.buildMemoryEvent.createMany({ data: Array.from({ length: end - start }, (_, i) => {
    const n = start + i + 1, recordId = "archive-" + subjectId + "-" + n, eventId = recordId + "-event";
    const sourceId = digest("submission", recordId);
    return { ...where, position: BigInt(n), actor: "owner", actorId, at, source: "feedback",
      sourceId, recordId, eventId, action: "record", text, reason, kind: "feedback", expectedRevision: 0, revision: 1,
      evidenceSourceId: sourceId, sourceRevision: digest(projectId, subjectId, app, actorId, at.toISOString(),
        "record", recordId, eventId, 0, reason, "feedback", text, sourceId) };
  }) });
}
