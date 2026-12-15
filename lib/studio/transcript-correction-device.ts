import { buildCorrectionGroups } from "./transcript-correction-matching";
import type { StudioDb } from "./db";
import {
  correctionBatchSize, resolveCorrectionIds, type CorrectionGroup, type SpeechPosition, type VocabularySource,
} from "./transcript-correction-policy";

type Span = Pick<CorrectionGroup, "chunkIndex" | "segment" | "from" | "through">;

interface Snapshot {
  speech: SpeechPosition[];
  sources: VocabularySource[];
  excluded: Span[];
  staged: Span[];
  fingerprint: string;
  route: unknown;
  batch: number;
}

const maxBatchBytes = 24 * 1024;
const forDevice = (group: CorrectionGroup) => ({
  ...group,
  choices: group.choices.map(option => ({ ...option, evidence: { ...option.evidence, ranges: [] } })),
});

function overlaps(a: Span, b: Span) {
  return a.chunkIndex === b.chunkIndex && a.segment === b.segment && a.from < b.through && a.through > b.from;
}

const deviceBytes = (group: CorrectionGroup) => Buffer.byteLength(JSON.stringify(forDevice(group))) + 1;

function boundedGroup(group: CorrectionGroup) {
  if (deviceBytes(group) <= maxBatchBytes) return group;
  // A metadata phrase can contain a very long separator. Keep the span in
  // coverage, and offer only choices whose exact evidence fits in the prompt.
  const bounded: CorrectionGroup = { ...group, choices: [] };
  for (const choice of group.choices) {
    bounded.choices.push(choice);
    if (deviceBytes(bounded) > maxBatchBytes) bounded.choices.pop();
  }
  return bounded;
}

export function correctionBatches(groups: CorrectionGroup[]) {
  // The matcher emits groups in native speech order and increasing start offset.
  // Keep connected overlaps together whenever the component fits in one batch.
  const batches: CorrectionGroup[][] = [[]];
  let bytes = 0;
  let component: CorrectionGroup[] = [];
  let componentBytes = 0;
  let right = 0;
  const append = (next: CorrectionGroup[], nextBytes: number) => {
    const current = batches[batches.length - 1];
    if (current.length && (current.length + next.length > correctionBatchSize || bytes + nextBytes > maxBatchBytes)) {
      batches.push([]);
      bytes = 0;
    }
    batches[batches.length - 1].push(...next);
    bytes += nextBytes;
  };
  const flush = () => {
    if (component.length > correctionBatchSize || componentBytes > maxBatchBytes) {
      // A dense component can exceed one turn. Earlier accepted spans then
      // exclude overlapping choices in subsequent turns.
      for (const group of component) append([group], deviceBytes(group));
    } else {
      append(component, componentBytes);
    }
    component = [];
    componentBytes = 0;
    right = 0;
  };
  for (const candidate of groups) {
    const group = boundedGroup(candidate);
    if (component.length && (group.line !== component[0].line || group.from >= right)) flush();
    component.push(group);
    componentBytes += deviceBytes(group);
    right = Math.max(right, group.through);
  }
  flush();
  return batches;
}

export async function executeTranscriptCorrection(db: StudioDb, tokenHash: string, app: string,
  estioAuthorizedBy: string | null, operation: "video_correction_plan" | "video_correction_check", body: Record<string, unknown>) {
  const planning = operation === "video_correction_plan";
  if (!planning && body.batch === undefined) return false;
  const args = { p_token_hash: tokenHash, p_app: app, p_estio_authorized_by: estioAuthorizedBy, p_body: body };
  const snapshot = await db.call<Snapshot | { done: true } | { receipt: boolean } | null>("studio_read_transcript_correction_batch", args);
  if (!snapshot) return planning ? null : false;
  if ("receipt" in snapshot) return !planning && snapshot.receipt;
  if ("done" in snapshot) return planning ? snapshot : false;
  if (!planning && (body.fingerprint !== snapshot.fingerprint || body.batch !== snapshot.batch)) return false;

  const batches = correctionBatches(buildCorrectionGroups(snapshot));
  const pending = batches[snapshot.batch];
  if (!pending) return planning ? null : false;
  const groups = pending.filter(group => group.choices.length && !snapshot.staged.some(change => overlaps(change, group)));
  if (planning) return {
    done: false, fingerprint: snapshot.fingerprint, batch: snapshot.batch, route: snapshot.route,
    groups: groups.map(forDevice),
  };
  const changes = resolveCorrectionIds(groups, body.ids as string[]);
  if (!changes || (groups.length > 0) !== Boolean(body.provider)) return false;
  return db.call<boolean>("studio_apply_transcript_correction_batch", {
    ...args, p_changes: changes, p_batches: batches.length, p_groups: pending.length,
  });
}
