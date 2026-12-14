import "server-only";
import { StudioCommandError } from "./command-error";
import { requireCreationWriter } from "./creation";
import { StudioDbError } from "./db";
import { studioDb } from "./studio-db";
import { resolveStudioTextCommand } from "./text-route";
import type { SavedEvidence } from "./knowledge-evidence-policy";
import type { readSubjectCreationCommand, SubjectCreationEvidence, SubjectCreationOptions, SubjectCreationRun } from "./subject-creation-policy";

async function scope(locationId: string) {
  const access = await requireCreationWriter(locationId);
  return { access, identity: { p_location: access.locationId, p_app: access.app, p_user: access.userId } };
}

export async function subjectCreationOptions(locationId: string, recordId: string | null) {
  const { identity } = await scope(locationId);
  return studioDb.call<SubjectCreationOptions>("studio_subject_creation_options", { ...identity, p_record: recordId });
}

export async function openSubjectCreation(locationId: string, reviewId: string, apply = false) {
  const { identity } = await scope(locationId);
  const run = await studioDb.call<SubjectCreationRun | null>("studio_subject_creation_open", { ...identity, p_review: reviewId, p_apply: apply });
  if (!run) throw new StudioCommandError("Saved Knowledge work is unavailable.", 404);
  if (apply && run.state === "stale") throw new StudioCommandError("The selected Knowledge changed. Research it again.", 409);
  return run;
}

export async function executeSubjectCreation(locationId: string, cmd: ReturnType<typeof readSubjectCreationCommand>) {
  if (cmd.action === "apply") return openSubjectCreation(locationId, cmd.reviewId, true);
  const { access, identity } = await scope(locationId);
  const subject = { ...identity, p_subject: cmd.subjectId, p_focus: cmd.focus };
  try {
    if (cmd.action === "research") return { items: await studioDb.call<SubjectCreationEvidence[]>("studio_subject_creation_research", subject) };
    const plan = await resolveStudioTextCommand(access, "script_brief", cmd);
    if (!("route" in plan)) throw new StudioCommandError("The Location AI order is unavailable.", 409);
    return await studioDb.call<{ reviewId: string }>("studio_enqueue_subject_creation", {
      ...subject, p_record: cmd.recordId, p_version: cmd.version, p_request: cmd.requestId, p_route: plan.route,
    });
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "P0002")
      throw new StudioCommandError("This subject is unavailable for creation or has no usable matching evidence.", 409);
    throw error;
  }
}

export async function subjectCreationCitation(locationId: string, reviewId: string, statementId: string, revision: number, evidenceId: string) {
  const { identity } = await scope(locationId);
  const evidence = await studioDb.call<(SavedEvidence & { status: string }) | null>(
    "studio_subject_creation_citation", {
      ...identity, p_review: reviewId, p_statement: statementId, p_revision: revision, p_evidence: evidenceId,
    },
  );
  return evidence?.status === "ok" ? evidence : null;
}
