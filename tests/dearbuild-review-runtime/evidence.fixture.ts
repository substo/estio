import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import db from "@/lib/db";
import type { Publication } from "@/lib/build/release-publication";
import type { ReadLaunchAdmission, ReservedNoteEvidence } from "@/lib/build/review-launch-evidence";
import { ingress, mark } from "./ingress.fixture";

const target = { origin: "https://estio.co", routeTemplate: "/studio/library", view: "saved-sources" } as const;
const api = "/api/build/review";

async function admission(...[scope, tx]: Parameters<ReadLaunchAdmission>) {
  if (!Object.isFrozen(scope) || scope.locationId !== "private-location" || scope.reviewerId !== "private-admin") return null;
  type Row = { generation: string; publication: Publication };
  const rows = tx ? await tx.$queryRaw<Row[]>`SELECT generation, publication FROM fixture_admission WHERE opened FOR SHARE`
    : await db.$queryRaw<Row[]>`SELECT generation, publication FROM fixture_admission WHERE opened`;
  if (rows.length !== 1) return null;
  const { generation, publication: serving } = rows[0];
  return { ...target, generation, serving, open: true, method: "POST" } as const;
}

export function dependencies(request: Request, form?: string) {
  const key = createSecretKey(readFileSync("launch.key"));
  const observed = ingress.getStore();
  if (!observed) mark("rejected");
  const read: ReadLaunchAdmission = async (scope, tx) => {
    if (!observed) mark("missing-sample");
    const active = await admission(scope, tx);
    if (!active || !observed) return null;
    const { target: originalTarget, action } = observed;
    if (originalTarget === target.routeTemplate && action === undefined && form) {
      return { ...active, originalTarget, action: "render", initialDocument: true, form, rendered: JSON.parse(readFileSync("rendered.json", "utf8")) };
    }
    if (originalTarget !== api || !(action === "begin" || action === "cancel" || action === "collect" || action === "exchange")) return null;
    return { ...active, originalTarget, action };
  };
  const note: ReservedNoteEvidence = {
    async readAdmission(scope, tx) {
      const active = await admission(scope, tx);
      if (!active || observed?.target !== api || observed.action !== "note") return null;
      return { ...active, originalTarget: api, action: "note" };
    },
    async readCapture(req, scope) {
      if (req !== request || !req.bodyUsed || !Object.isFrozen(scope) || scope.reviewerId !== "private-admin" ||
          scope.locationId !== "private-location") return null;
      // The test observer records the exchange and draft before the first Note.
      return JSON.parse(readFileSync("capture.json", "utf8"));
    },
  };
  return { mode: "reserved", key, read, note } as const;
}
