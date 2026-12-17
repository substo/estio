import "server-only";
import { StudioCommandError } from "./command-error";
import { expose, hasCreationState, loadRecord, requireCreationWriter, saveInitialCreationState } from "./creation";
import { SCRIPT_BRIEF_LIMIT, reviseBrief } from "./script-brief-edit-policy";

/** Only change the creation state. A brief edit must never rewrite the script, block IDs, links or approvals. */
export async function saveScriptBrief(locationId: string, recordId: string, version: number, brief: string, turnId?: string) {
  if (!Number.isSafeInteger(version) || version < 1 || typeof brief !== "string" || brief.includes("\0") || brief.length > SCRIPT_BRIEF_LIMIT) {
    throw new StudioCommandError("Use a saved draft and a brief of up to 4,000 characters.");
  }
  const access = await requireCreationWriter(locationId);
  const row = await loadRecord(access, recordId, true);
  if (!row || row.payload.knowledgeSetup || row.version !== version) {
    throw new StudioCommandError("This draft changed or is unavailable. Reload before editing the brief.", 409);
  }
  if (row.payload.creation != null && !hasCreationState(row)) throw new StudioCommandError("This draft uses an unsupported format.", 409);
  const current = expose(row);
  if (current.state.brief === brief && (!turnId || current.state.briefTurnId === turnId)) return current;
  return expose(await saveInitialCreationState(access, row, reviseBrief(current.state, brief, turnId)));
}
