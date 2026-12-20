import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { compileFunction } from "node:vm";
import ts from "typescript";
import type { Prisma } from "@prisma/client";
import { launchHeader, reviewEnabled } from "../../lib/auth/dearbuild-review-http";
import type { ReadLaunchAdmission, ReservedNoteEvidence } from "../../lib/build/review-launch-evidence";

type ReportInput = {
  readAdmission: ReservedNoteEvidence["readAdmission"];
  report: string;
};
type Submit = (request: Request, evidence: ReportInput) => Promise<{ eventId: string; recordedAt: string }>;

async function bindReport(request: Request, scope: Parameters<ReadLaunchAdmission>[0], bytes: Uint8Array,
  { readAdmission, report }: ReportInput) {
  // Consistency only. An authorized script can choose both values. No observer,
  // publication, identity, or second source of evidence comes from this comparison.
  const selector = request.headers.get(launchHeader);
  const digest = createHash("sha256").update("library-save-v1:" + selector + ":").update(bytes).digest("hex");
  if (report !== "library-save-v1:" + digest) throw new Error("Report mismatch");
  async function sample(tx?: Prisma.TransactionClient) {
    const value = await readAdmission(scope, tx);
    if (!value || !reviewEnabled() || request.signal.aborted) throw new Error("Admission unavailable");
    return value;
  }
  const first = await sample();
  return { release: first.serving, generation: first.generation, async recheck(tx?: Prisma.TransactionClient) {
    if (!isDeepStrictEqual(first, await sample(tx))) throw new Error("Admission changed");
  } };
}

// Isolated test variant only. Keep the actual credential, opening, authority,
// lock, storage and receipt code. Never adapt a report to readCapture or put
// the variant in the module cache. Fail on drift at either substitution.
export function reportedWriter(): Submit {
  const path = require.resolve("../../lib/build/review-authority");
  let source = readFileSync(path, "utf8");
  function substitute(before: string, after: string) {
    assert.equal(source.split(before).length, 2);
    source = source.replace(before, after);
  }
  substitute('typeof readCapture === "function"', 'typeof report === "string"');
  substitute("const { readAdmission, readCapture } = source.evidence;", "const { readAdmission, report } = source.evidence;");
  substitute("evidence: { readAdmission, readCapture }", "evidence: { readAdmission, report }");
  substitute("bindReservedNote(request, scope, bytes, captureCorrelation(session, tabProof), evidence)",
    "bindReport(request, scope, bytes, evidence)");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const api = {} as { submitReservedLibraryReviewNote: Submit };
  compileFunction(js, ["require", "exports", "bindReport"])(createRequire(path), api, bindReport);
  return api.submitReservedLibraryReviewNote;
}
