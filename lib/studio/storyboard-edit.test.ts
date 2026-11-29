import assert from "node:assert/strict";
import test from "node:test";
import { blocksDoc, blocksToScript, type ScriptBlock } from "./script-blocks";
import { sourceQuoteCue } from "./script-source-quotes";
import { changeStoryboardDirection, storyboardDirectionSpan } from "./storyboard-edit";
import { parseScriptTimeline } from "./video-assembly/script";

const clip = sourceQuoteCue({ asset: "f2000000-0000-4000-8000-000000000002", start: 5, end: 9, credit: "Clip credit" });

test("shot edits target its beat by position and preserve repeated narration, audio, speakers and source clips", () => {
  const blocks: ScriptBlock[] = [
    { id: "first", type: "narration", text: "The same line.", speaker: "Host" },
    { id: "title", type: "heading", text: "Insert", level: 1 },
    { id: "clip", type: "visual", text: clip },
    { id: "direction", type: "visual", text: "Hold the wide shot." },
    { id: "second", type: "narration", text: "The same line.", speaker: "Host",
      audio: { hash: "a".repeat(14), uploadId: "f2000000-0000-4000-8000-000000000002", voiceId: "f2000000-0000-4000-8000-000000000003", at: "2026-11-01" } },
  ];
  const payload = { script: blocksToScript(blocks), scriptBlocks: blocksDoc(blocks) };
  const updated = changeStoryboardDirection(payload, 2, "Move to an overhead shot.");
  assert.ok(updated);
  assert.deepEqual(updated.doc.blocks.filter(b => b.id !== "direction"), blocks.filter(b => b.id !== "direction"));
  const parsed = parseScriptTimeline(updated.script);
  assert.equal(parsed.beats[0].direction, undefined);
  assert.equal(parsed.beats[1].direction, "Move to an overhead shot.");
  assert.deepEqual(parsed.quotes, parseScriptTimeline(payload.script).quotes);
  const span = storyboardDirectionSpan(payload, 2);
  assert.ok(span);
  assert.equal(payload.script.slice(span.start, span.end), "Hold the wide shot.");
  assert.equal(storyboardDirectionSpan(payload, 1), null);
});

test("legacy shots support adding and removing directions without altering other beats", () => {
  const script = "Same words.\n\n[Opening]\n[Wide shot.]\n\nSame words.\n\nThird.";
  const insert = changeStoryboardDirection({ script }, 3, "Show the exported clip.", () => "new");
  assert.ok(insert);
  assert.deepEqual(parseScriptTimeline(insert.script).beats.map(b => b.direction), [undefined, "Opening; Wide shot.", "Show the exported clip."]);
  const cleared = changeStoryboardDirection({ script: insert.script, scriptBlocks: insert.doc }, 2, "");
  assert.ok(cleared);
  assert.equal(parseScriptTimeline(cleared.script).beats[2].direction, "Show the exported clip.");
  assert.equal(changeStoryboardDirection({ script }, 4, "Missing"), null);
  assert.equal(changeStoryboardDirection({ script }, 2, clip), null);
});
