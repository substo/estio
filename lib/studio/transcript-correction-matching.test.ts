import test from "node:test";
import assert from "node:assert/strict";
import { correctionBatches } from "./transcript-correction-device";
import { buildCorrectionGroups } from "./transcript-correction-matching";
import { correctionGroup, resolveCorrectionIds, type SpeechPosition, type VocabularySource } from "./transcript-correction-policy";

const speech = (segment: number, start: number, text: string): SpeechPosition =>
  ({ chunkIndex: 0, segment, start, end: start + 3, text });
const source = (key: string, text: string, starts: number[], kind: VocabularySource["kind"] = "slide"): VocabularySource =>
  ({ key, version: "exact-fixture-version", kind, text, ranges: starts.map(start => ({ start, end: start + 2 })) });

test("repeated overlapping evidence keeps confidence within the device schema and preserves ranking", () => {
  const [group] = buildCorrectionGroups({
    fingerprint: "capture-overlap",
    speech: [speech(1, 10, "OrcherdBoard")],
    sources: Array.from({ length: 10 }, (_, key) => source(String(key), "OrchardBoard OrchardBoord", [10])),
  });
  correctionGroup.parse(group);
  assert.deepEqual(group.choices.map(option => option.replacement), ["OrchardBoard", "OrchardBoord"]);
  assert.ok(group.choices[0].confidence > group.choices[1].confidence);
});

test("two speech errors use nearby repeated spelling, with no change to the already correct word", () => {
  const sources = Array.from({ length: 14 }, (_, key) => source(String(key), "Mobbin reference", [500 + key * 5]));
  sources[0].ranges.push({ start: 116, end: 118 });
  sources[1].ranges.push({ start: 330, end: 332 });
  const result = buildCorrectionGroups({
    fingerprint: "capture-one", sources,
    speech: [speech(1, 100, "🎬 Open Maubin now."), speech(2, 300, "Use Maubin for it."), speech(3, 500, "Find Mobbin here.")],
  });
  assert.deepEqual(result.map(group => [group.original, group.choices[0].replacement, group.choices[0].distanceSeconds, group.choices[0].frames]),
    [["Maubin", "Mobbin", 13, 14], ["Maubin", "Mobbin", 27, 14]]);
  assert.equal(result[0].from, 7);
  assert.deepEqual(result[0].choices[0].evidence.ranges, [{ start: 500, end: 502 }, { start: 116, end: 118 }]);
  assert.equal(resolveCorrectionIds(result, [])?.length, 0);
  assert.equal(resolveCorrectionIds(result, result.map(group => group.choices[0].id))?.length, 2);
  assert.equal(resolveCorrectionIds(result, ["invented"]), null);
  assert.equal(resolveCorrectionIds(result, [result[0].choices[0].id, result[0].choices[0].id]), null);
});

test("supports exact n-grams and metadata, excludes undo spans, and skips distant weak matches", () => {
  const input = {
    fingerprint: "capture-two",
    sources: [source("title", "Road Map", [], "title"), source("description", "A team using Brinley", [], "description"),
      source("channel", "Maven Studio", [], "channel"), source("4", "Tmux", [146]), source("5", "Claud", [197])],
    speech: [speech(1, 2, "Use Rod Map."), speech(2, 4, "Ask Brenley."), speech(3, 6, "Mavin gave a talk."),
      speech(4, 97, "Try Timux."), speech(5, 95, "Open Cloud Code."), speech(6, 90, "Arc is useful.")],
  };
  const groups = buildCorrectionGroups(input);
  assert.deepEqual(groups.map(group => group.choices[0].replacement), ["Road Map", "Brinley", "Maven"]);
  const excluded = groups.slice(0, 1);
  assert.deepEqual(buildCorrectionGroups({ ...input, excluded }).map(group => group.original), ["Brenley", "Mavin"]);
  const foreign = buildCorrectionGroups({ ...input, fingerprint: "new-capture" });
  assert.equal(resolveCorrectionIds(foreign, [groups[0].choices[0].id]), null);
});

test("batches keep fitting overlap groups together and retain an oversized overlap tail", () => {
  const sources = [source("0", "Mobbin Studio", [10])];
  const initial = Array.from({ length: 31 }, (_, i) => speech(i + 1, 10, "Open Maubin now."));
  const repeated = speech(32, 10, "Maubin Studio. Maubin appears again.");
  const groups = buildCorrectionGroups({ fingerprint: "capture-boundary", speech: [...initial, repeated], sources });
  const partition = correctionBatches(groups);
  assert.deepEqual(partition.map(batch => batch.length), [31, 3]);
  assert.deepEqual(partition.flat(), groups);

  // The matcher can emit a transitive component with more spans than one turn.
  const dense = Array.from({ length: 106 }, (_, i) => ({ ...groups[0], from: i, through: i + 2 }));
  const overflow = correctionBatches(dense);
  assert.deepEqual(overflow.map(batch => batch.length), [32, 32, 32, 10]);
  assert.deepEqual(overflow.flat(), dense);
});

test("an oversized exact evidence choice leaves its group covered and keeps the remaining choices", () => {
  const sources = [source("title", "Road" + "\t".repeat(19_000) + "Map", [], "title"),
    source("description", "Road Map", [], "description")];
  const groups = buildCorrectionGroups({ fingerprint: "capture-spacing", speech: [speech(1, 10, "Use Rod Map.")], sources });
  assert.equal(groups[0].choices.length, 2);
  const [[bounded]] = correctionBatches(groups);
  assert.deepEqual(bounded.choices.map(choice => choice.replacement), ["Road Map"]);
  assert.deepEqual([bounded.from, bounded.through], [groups[0].from, groups[0].through]);
});
