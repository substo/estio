import assert from "node:assert/strict";
import test from "node:test";
import { readAgentSendCommand } from "./agent-policy";
import { blocksToScript, scriptToBlocks, type ScriptBlock } from "./script-blocks";
import { scriptEditRequest } from "./script-edit-request";
import { parseDurationRequest } from "./script-length";

test("the saved draft supplies content and the confirmed request targets only the second matching phrase", () => {
  const script = "# A\n\n[Speaker: Ada]\n🎤 Match, then Match again.";
  const blocks = scriptToBlocks(script);
  const from = blocks[1].text.lastIndexOf("Match");
  const request = scriptEditRequest(blocks, 1, script, "Make it 3 minutes", { from, to: from + 5 })!;
  assert.match(request.message, /saved brief/);
  assert.match(request.message, /selected words in this narration/);
  assert.equal(parseDurationRequest(request.message), null);
  const command = readAgentSendCommand({ ...request, provider: "subscription", confirmSubscription: true, version: 1,
    recordId: "11111111-1111-4111-8111-111111111111", turnId: "22222222-2222-4222-8222-222222222222" });
  const start = script.lastIndexOf("Match");
  assert.deepEqual(command.selection, { stage: "Script", action: "rewrite", text: "Match", start, end: start + 5 });
  assert.equal(command.researchScope, "internal");
  assert.equal(command.videoBrief, undefined);
  assert.equal(scriptEditRequest(blocks, 1, script.replace("Match again", "Try again"), "", { from, to: from + 5 }), null);
});

test("whole blocks honor visual markers, missing briefs and long-script context", () => {
  const blocks: ScriptBlock[] = [{ id: "a", type: "narration", text: "a".repeat(3800) }, { id: "b", type: "visual", text: "Turn the page" }];
  const script = blocksToScript(blocks);
  const request = scriptEditRequest(blocks, 1, script, "")!;
  assert.match(request.message, /current draft/);
  assert.doesNotMatch(request.message, /saved brief/);
  assert.match(request.message, /without brackets/);
  assert.match(request.message, /read_stage at offset 3353/);
  assert.equal(script.slice(request.selection.start - 1, request.selection.end + 1), "[Turn the page]");
  assert.equal(scriptEditRequest(blocks, 0, script, ""), null);
  assert.equal(scriptEditRequest(blocks, 0, script, "", { from: 6, to: 8 })?.selection.text, "aa");
});

test("asking about an imported script never rewrites its whitespace to locate a duplicate", () => {
  const script = "## Section\r\n[Notes]\r\nRepeat.\r\n\r\nRepeat.";
  const request = scriptEditRequest(scriptToBlocks(script), 3, script, "")!;
  assert.equal(request.selection.start, script.lastIndexOf("Repeat."));
  assert.equal(request.selection.text, "Repeat.");
  assert.equal(scriptEditRequest(scriptToBlocks(script), 3, script + " Unrelated", ""), null);
});

test("a range preserves internal spaces, UTF-16 offsets and a blank speaker input", () => {
  const block = { id: "n", type: "narration" as const, speaker: "  ", text: "📘 First\nTry this one." };
  const range = { from: block.text.indexOf(" this "), to: block.text.indexOf(" one") + 1 };
  const request = scriptEditRequest([block], 0, blocksToScript([block]), "", range)!;
  assert.equal(request.selection.start, range.from);
  assert.equal(request.selection.end, range.to);
  assert.equal(request.selection.text, " this ");
});
