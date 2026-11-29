import { blocksDoc, blocksToScript, makeBlockId, MAX_BLOCK_TEXT, narrationBlocks, parseScriptBlocks, reconcileBlocks, scriptBlockSpan } from "./script-blocks";
import { readSpeakerCue } from "./script-speakers";
import { readSourceQuoteCue } from "./script-source-quotes";
import { parseScriptTimeline } from "./video-assembly/script";

export const SHOT_DIRECTION_LIMIT = MAX_BLOCK_TEXT;

function shotBlocks(payload: { script?: unknown; scriptBlocks?: unknown }, beat: number) {
  if (typeof payload.script !== "string" || !Number.isInteger(beat) || beat < 1) return null;
  const script = payload.script;
  const blocks = reconcileBlocks(payload);
  const narration = narrationBlocks(blocks);
  const target = narration[beat - 1];
  if (!target) return null;
  const index = blocks.indexOf(target);
  const previous = beat > 1 ? blocks.indexOf(narration[beat - 2]) : -1;
  return { script, blocks, index, notes: blocks.slice(previous + 1, index)
    .filter(block => block.type === "visual" && !readSourceQuoteCue(blocksToScript([block]))) };
}

export function isShotDirectionSpan(script: string, start: number, end: number) {
  const cue = script.slice(start - 1, end + 1);
  return start > 0 && (start === 1 || script[start - 2] === "\n")
    && (end + 1 === script.length || script[end + 1] === "\r" || script[end + 1] === "\n")
    && /^\[[^\[\]\r\n]+\]$/.test(cue) && !readSpeakerCue(cue) && !readSourceQuoteCue(cue);
}

export function isShotDirectionText(text: string) {
  return !/[\[\]\r\n]/.test(text) && !readSpeakerCue(`[${text}]`) && !readSourceQuoteCue(`[${text}]`);
}

/** Use an exact span for one visual note, even when the beat has several directions. */
export function storyboardDirectionSpan(payload: { script?: unknown; scriptBlocks?: unknown }, beat: number) {
  const shot = shotBlocks(payload, beat);
  const note = shot?.notes.filter(block => block.text.trim()).at(-1);
  if (!shot || !note || blocksToScript(shot.blocks) !== shot.script) return null;
  const span = scriptBlockSpan(shot.blocks, note.id);
  return span && isShotDirectionSpan(shot.script, span.start, span.end) ? span : null;
}

/** Replace only the visual directions for this beat in the shared script. */
export function changeStoryboardDirection(
  payload: { script?: unknown; scriptBlocks?: unknown }, beat: number, input: string, id = makeBlockId,
) {
  if (typeof input !== "string" || input.length > SHOT_DIRECTION_LIMIT) return null;
  const shot = shotBlocks(payload, beat);
  if (!shot) return null;

  const text = input.replace(/[\[\]\r\n]/g, " ").trim();
  const direction = text || undefined;
  const before = parseScriptTimeline(shot.script);
  if (!before.beats[beat - 1]) return null;
  const expected = { ...before, beats: before.beats.map(b => b.index === beat ? { ...b, direction } : b) };
  const changed = shot.notes.at(-1);
  const directionId = changed?.id ?? id();
  const removed = new Set(shot.notes.map(note => note.id));
  const blocks = shot.blocks.flatMap((block, index) => {
    if (removed.has(block.id)) return [];
    return index === shot.index && direction ? [{ type: "visual" as const, id: directionId, text }, block] : [block];
  });
  const doc = parseScriptBlocks(blocksDoc(blocks));
  if (!doc) return null;
  const script = blocksToScript(doc.blocks);
  // Preserve every other beat, speaker and source clip even for old or unusual scripts.
  const after = parseScriptTimeline(script);
  if (after.beats.length !== expected.beats.length || JSON.stringify(after.quotes) !== JSON.stringify(expected.quotes)
    || after.beats.some((b, i) => b.narration !== expected.beats[i].narration || b.speaker !== expected.beats[i].speaker || b.direction !== expected.beats[i].direction)) return null;
  return { doc, script };
}
