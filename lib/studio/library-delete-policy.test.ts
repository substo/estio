import assert from "node:assert/strict";
import test from "node:test";
import { cascadeSentence, defaultChoice, pointsRejectedWithoutKeep, toDeleteArguments, travellingParts, type LibraryCascade } from "./library-delete-policy";

const cascade: LibraryCascade = {
  id: "v", title: "Video", kind: "reference", archived: false, version: 3, processing: { active: false, reasons: [] },
  slides: 44, transcript: { segments: 300, chars: 9000 }, summary: true, uploads: { count: 0, names: [] }, highlights: 2,
  knowledge: { excerpts: 3, points: 5, approved: 4, pending: 1, onlyThisApproved: 2, onlyThisPending: 1, samples: [] },
  scripts: [{ id: "s1", title: "A", hasScript: true }, { id: "s2", title: "B", hasScript: false }], linkedRecords: 0,
};

test("the preview sentence names counts the way the owner reads them", () => {
  assert.equal(cascadeSentence(cascade), "44 slides, saved transcript, summary, 2 highlights, 3 Knowledge excerpts cited by 4 approved points and 1 pending point, 2 scripts");
  assert.deepEqual(travellingParts({ ...cascade, slides: 1, summary: false, highlights: 0 }), ["1 slide", "saved transcript"]);
  assert.equal(cascadeSentence({ ...cascade, scripts: [], knowledge: { ...cascade.knowledge, excerpts: 0, points: 0, approved: 0, pending: 0 } }), "44 slides, saved transcript, summary, 2 highlights");
});

test("by default everything you made or approved is kept", () => {
  assert.deepEqual(defaultChoice(cascade), { keepScripts: ["s1", "s2"], keepKnowledge: true });
});

test("only scripts that belong to this item can be named as kept", () => {
  assert.deepEqual(toDeleteArguments(cascade, { keepScripts: ["s1", "other"], keepKnowledge: false }), { keepScripts: ["s1"], keepKnowledge: false });
});

test("not keeping Knowledge affects only points resting solely on the item", () => {
  assert.equal(pointsRejectedWithoutKeep(cascade), 3);
});
