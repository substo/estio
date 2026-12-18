import assert from "node:assert/strict";
import test from "node:test";
import { emptyPreferences } from "./preferences";
import { REPLAY_CARD_SECONDS, replayRanking } from "./replay";
import { replayAt, syntheticReplayScenarios } from "./replay.fixture";

type Run = ReturnType<typeof replayRanking>[number];

function orders(run: Run) {
  return [run.phase4.ids, run.latest.ids, run.median.ids];
}

test("replays ordinary posts, quiet creators and a recency counterexample at equal depth", () => {
  const { early, late } = syntheticReplayScenarios();
  const [first] = replayRanking(early.history, [early.window]);
  const [second] = replayRanking(late.history, [late.window]);
  assert.deepEqual(orders(first), [
    ["quiet-guide", "vise-guide", "press-demo", "clip-reaction", "shop-tour"],
    ["new-builder", "late-guide", "clip-reaction", "shop-tour", "long-demo"],
    ["quiet-guide", "shop-tour", "clip-reaction", "vise-guide", "press-demo"],
  ]);
  assert.deepEqual(orders(second), [
    ["quiet-guide", "promo-cut"],
    ["new-builder", "late-guide"],
    ["quiet-guide", "promo-cut"],
  ]);
  for (const [run, eligible] of [[first, 9], [second, 7]] as const) {
    assert.equal(run.eligible, eligible);
    assert.equal(run.phase4.shown, run.latest.shown);
    assert.equal(run.phase4.shown, run.median.shown);
  }
  assert.deepEqual(first.patterns.map(({ kind, creatorCount }) => [kind, creatorCount]), [["new_pattern", 3]]);
  assert.equal(first.phase4.usefulPerTen, 6);
  assert.equal(first.phase4.callsPerUsefulImport, 42);
  assert.equal(first.phase4.ideasUsed, 2);
  assert.equal(first.phase4.imports, 3);
  assert.equal(first.phase4.usefulImports, 2);
  assert.equal(first.phase4.firstUsefulSeconds, REPLAY_CARD_SECONDS);
  assert.equal(second.phase4.firstUsefulSeconds, null);
  assert.equal(second.phase4.callsPerUsefulImport, null);
  assert.equal(second.breakoutLabeled, 5);
  assert.equal(second.phase4.breakoutMisses, 2);
  assert.equal(second.latest.recall, 1);
});

test("future observations, late corrections and outcome labels cannot change the prior order", () => {
  const { early: { history, window } } = syntheticReplayScenarios();
  const [before] = replayRanking(history, [window]);
  const quietSix = history.observations.find(row => row.contenderId === "quiet-guide" && row.checkpointHours === 6)!;
  const quietLater = history.observations.find(row => row.contenderId === "quiet-guide" && row.checkpointHours === 24)!;
  const lateCommit = "2026-10-01T12:00:00.000001Z";
  const [changed] = replayRanking({
    ...history,
    observations: [
      ...history.observations,
      { ...quietSix, observationId: "9990", availableAt: lateCommit, value: "500", title: "Future correction" },
      { ...quietLater, observationId: "9991", availableAt: replayAt(20), value: "23000" },
    ],
  }, [{
    ...window,
    outcomes: {
      ...window.outcomes, "quiet-guide": { ...window.outcomes["quiet-guide"], useful: { recordedAt: replayAt(1), value: false } },
    },
  }]);
  assert.deepEqual(orders(changed), orders(before));
  assert.deepEqual(changed.evidenceIds, before.evidenceIds);
  assert.deepEqual(changed.patterns, before.patterns);
  assert.equal(changed.phase4.firstUsefulSeconds, 2 * REPLAY_CARD_SECONDS);
  assert.equal(changed.phase4.useful, before.phase4.useful - 1);
  assert.equal(changed.phase4.breakoutHits, before.phase4.breakoutHits - 1);
  assert.equal(changed.breakouts, before.breakouts - 1);
});

test("ignores future metadata and observation rows from another app or Location", () => {
  const { early: { history, window } } = syntheticReplayScenarios();
  const current = history.observations.find(row => row.contenderId === "quiet-guide" && row.checkpointHours === 6)!;
  const countsOnly = { ...current, metadataSnapshot: null, format: null, title: null };
  const futureMetadata = { ...current, metadataSnapshot: { ...current.metadataSnapshot!, availableAt: replayAt(1) } };
  const [clean] = replayRanking({
    ...history, observations: history.observations.map(row => row === current ? countsOnly : row),
  }, [window]);
  const [tainted] = replayRanking({
    ...history,
    observations: [
      ...history.observations.map(row => row === current ? futureMetadata : row),
      { ...current, app: "substo", observationId: "9992" },
      { ...current, locationId: "another-estio-location", observationId: "9993" },
    ],
  }, [window]);
  assert.deepEqual(orders(tainted), orders(clean));
  assert.deepEqual(tainted.evidenceIds, clean.evidenceIds);
  assert.deepEqual(tainted.patterns, clean.patterns);
});

test("uses frozen preferences, splits and inbox feedback when their revisions become known", () => {
  const { early: { history, window } } = syntheticReplayScenarios();
  const [base] = replayRanking(history, [window]);
  const [pattern] = base.patterns;
  const clip = history.candidates.find(row => row.candidate.id === "clip-reaction")!;
  const shop = history.candidates.find(row => row.candidate.id === "shop-tour")!;
  const team = history.preferences[0].value.team;
  const [before, after] = replayRanking({
    ...history,
    candidates: [...history.candidates,
      { ...clip, recordedAt: replayAt(0.5), state: "dismissed" },
      { ...shop, recordedAt: replayAt(0.75), visible: false },
    ],
    preferences: [...history.preferences, {
      recordedAt: replayAt(0.5), value: {
        team, personal: { ...emptyPreferences, version: 1, excludedTopics: ["repair guide"] },
      },
    }],
    splits: [{ patternId: pattern.id, contenderId: "vise-guide", asOf: window.asOf, decidedAt: replayAt(0.75) }],
  }, [{ ...window, asOf: replayAt(1) }, window]);
  assert.equal(before.asOf, window.asOf);
  assert.deepEqual(orders(before), orders(base));
  assert.deepEqual(before.patterns, base.patterns);
  assert.equal(after.asOf, replayAt(1));
  assert.equal(after.eligible, base.eligible - 2);
  assert.ok(after.latest.ids.every(id => id !== "clip-reaction" && id !== "shop-tour"));
  assert.equal(after.patterns.length, 0);
  assert.equal(after.mode, "latest");
});

test("keeps stable tie order when observation and candidate input order changes", () => {
  const { early: { history, window } } = syntheticReplayScenarios();
  const counts = new Map(history.observations.filter(row => row.contenderId === "quiet-guide")
    .map(row => [row.checkpointHours, row.value]));
  const arrival = history.candidates.find(row => row.candidate.id === "quiet-guide")!.candidate.createdAt;
  const tied = {
    ...history,
    candidates: history.candidates.map(row => row.candidate.id === "shop-tour"
      ? { ...row, recordedAt: arrival, candidate: { ...row.candidate, createdAt: arrival } } : row),
    observations: history.observations.map(row => row.contenderId === "shop-tour"
      ? { ...row, value: counts.get(row.checkpointHours)!, title: "Repair guide for a worn drawer runner" } : row),
  };
  const [run] = replayRanking(tied, [window]);
  const [reversed] = replayRanking({
    ...tied, candidates: tied.candidates.slice().reverse(), observations: tied.observations.slice().reverse(),
  }, [window]);
  assert.deepEqual(orders(reversed), orders(run));
  assert.deepEqual(run.phase4.ids.filter(id => id === "quiet-guide" || id === "shop-tour"), ["quiet-guide", "shop-tour"]);
  assert.deepEqual(run.median.ids.filter(id => id === "quiet-guide" || id === "shop-tour"), ["shop-tour", "quiet-guide"]);
  assert.deepEqual(run.latest.ids.slice(0, 2), ["new-builder", "late-guide"]);
});

test("removes revoked and expired evidence at the cutoff and keeps an equal-depth Latest fallback", () => {
  const { fallback: { history, window } } = syntheticReplayScenarios();
  const [before, after] = replayRanking(history, [window, { ...window, asOf: replayAt(479.99) }]);
  for (const id of ["expired", "revoked"]) {
    const observed = history.observations.find(row => row.contenderId === id && row.checkpointHours === 3)!;
    assert.ok(before.evidenceIds.includes(observed.observationId));
    assert.ok(!after.evidenceIds.includes(observed.observationId));
  }
  assert.equal(before.mode, "ranked");
  assert.equal(after.mode, "latest");
  assert.equal(after.evidenceBacked, 2);
  assert.deepEqual(orders(after), [
    ["new-builder", "revoked", "expired", "routine"],
    ["new-builder", "revoked", "expired", "routine"],
    ["new-builder", "routine", "revoked", "expired"],
  ]);
  assert.deepEqual([after.phase4, after.latest, after.median].map(sample => [
    sample.shown, sample.coldStartCoverage, sample.recall, sample.callsPerUsefulImport,
  ]), [[4, 1, null, null], [4, 1, null, null], [4, 1, null, null]]);
});

test("reports absent denominators separately from measured zeros", () => {
  const { fallback: { history, window } } = syntheticReplayScenarios();
  const [unlabeled] = replayRanking(history, [{ ...window, outcomes: {}, collectionCalls: 0 }]);
  assert.equal(unlabeled.collectionCalls, 0);
  for (const sample of [unlabeled.phase4, unlabeled.latest, unlabeled.median]) {
    assert.equal(sample.shown, 4);
    assert.equal(sample.rated, 0);
    assert.equal(sample.breakoutLabeled, 0);
    assert.equal(sample.usefulPerTen, null);
    assert.equal(sample.firstUsefulSeconds, null);
    assert.equal(sample.precision, null);
    assert.equal(sample.recall, null);
    assert.equal(sample.callsPerUsefulImport, null);
  }
});
