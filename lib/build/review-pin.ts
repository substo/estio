import "server-only";
import type { BuildReviewPinCorrection } from "@prisma/client";
import db from "../db";
import { ownerPinCorrectionsEnabled } from "./owner-filing-access";
import { readOwnerRequest } from "./owner-request";
import { BuildForbidden } from "./project-access";
import { pinLibraryOwner } from "./review-note-history";
import { matchesCorrection, pinCommand, pinPageSize, pinResponseFor, pinRow, type PinCommand, type PinRow } from "./review-pin-api";

function project({ revision, target, controlVersion, recordedAt }: BuildReviewPinCorrection) {
  return pinRow.parse({ revision, target, controlVersion, recordedAt: recordedAt.toISOString() });
}
async function checkGate() {
  if (!ownerPinCorrectionsEnabled()) throw new BuildForbidden();
}

export async function reviewPin(request: Request) {
  if (!ownerPinCorrectionsEnabled() || request.headers.get("x-dearbuild-routing") !== "pin-v1")
    return { status: 404 } as const;
  const owner = await pinLibraryOwner(request, db);
  let input: PinCommand;
  try { input = await readOwnerRequest(request, pinCommand); }
  catch {
    await owner.run(null, false, async () => null, checkGate);
    return { status: 400 } as const;
  }
  const { eventId } = input;
  const result = await owner.run(eventId, input.action === "correct-pin", async (tx, _note, _actor, projectId) => {
    const table = tx.buildReviewPinCorrection;
    const where = { projectId, eventId };
    let receipt: PinRow | undefined;
    if (input.action === "correct-pin") {
      const { changeId, expectedRevision, target, controlVersion } = input;
      // The pinned owner transaction serializes changes. Return a recovered
      // receipt separately so a later correction stays current.
      const prior = await table.findUnique({where:{projectId_changeId:{projectId,changeId}}});
      if (prior) {
        if (prior.eventId !== eventId || !matchesCorrection(project(prior), input)) return {status:409} as const;
        receipt = project(prior);
      } else {
        const head = await table.findFirst({where,orderBy:{revision:"desc"}});
        if ((head?.revision ?? 0) !== expectedRevision || (!target && !head?.target)) return {status:409} as const;
        const [quota] = await tx.$queryRaw<{available:boolean}[]>`
          SELECT count(*) < 100 AS available FROM public."BuildReviewPinCorrection"
          WHERE "projectId"=${projectId} AND "recordedAt">=statement_timestamp()-interval '24 hours'`;
        if (!quota?.available) return {status:429} as const;
        receipt = project(await table.create({data:{
          ...where, changeId, target, controlVersion, previous:head?.revision, revision:expectedRevision+1,
        }}));
      }
    }
    const before = input.action === "read-pin" ? input.before : undefined;
    const rows = await table.findMany({
      where:{...where,revision:{lt:before}},orderBy:{revision:"desc"},take:pinPageSize,
    });
    if (before && (rows[0]?.revision ?? 0) !== before-1) return {status:409} as const;
    return { result: pinResponseFor(input).parse({eventId,history:rows.map(project),receipt}) };
  },checkGate);
  if (!result) throw new BuildForbidden();
  return result;
}
