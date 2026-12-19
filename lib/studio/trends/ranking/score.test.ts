import assert from "node:assert/strict";
import test from "node:test";
import { checkpointForAge } from "../monitoring/planner";
import type { RankingEvidenceObservation } from "./evidence";
import { RANKING_SCORE_VERSION, scoreRankingEvidence, type RankingScoreOptions } from "./score";

const HOUR = 3_600_000;
const PUBLICATION = Date.parse("2026-12-16T00:00:00Z");
const DEADLINE = "2026-12-31T01:02:03.123456Z";

function at(hours: number): string {
  return new Date(PUBLICATION + hours * HOUR).toISOString();
}

function observation(
  id: number, contenderId: string, publication: number, actualAge: number, value: number | string | null,
  patch: Partial<RankingEvidenceObservation> = {},
): RankingEvidenceObservation {
  const ageSeconds = Math.floor(actualAge * 3600);
  const observedAt = at(publication + actualAge);
  return {
    observationId: String(id), contenderId, value: value === null ? null : String(value), monitorId: "monitor",
    runId: "run", platform: "tiktok", provider: "tiktok", accountType: "tiktok_user", scope: "rival_public",
    route: "api_hosted", provenance: "scheduled_monitor", channel: "channel", channelRecordId: "channel-record",
    externalPostId: contenderId,
    metadataSnapshot: {
      version: 1, observedAt, availableAt: observedAt, deleteBy: DEADLINE,
      usableUntil: DEADLINE, evidenceId: "metadata-permission", operation: "account.read_own_media",
    },
    format: "short", author: null, authorExternalId: null, title: null, caption: null, sponsored: false, audience: null,
    metric: "views", definition: "tiktok.view_count.v1", precision: "exact",
    state: value === null ? "hidden" : "observed", observedAt, availableAt: observedAt, publishedAt: at(publication),
    ageSeconds, checkpointHours: checkpointForAge(ageSeconds), isBackfill: false, deleteBy: DEADLINE,
    usableUntil: DEADLINE, evidenceId: "collection-permission", collectionOperation: "post.read_public_metrics",
    rankingEvidenceId: "ranking-permission", consentVersion: "1", consentGrantedAt: at(-5000),
    connectionId: null, connectionVersion: null, connectionExpiresAt: null, ...patch,
  };
}

function candidate(
  id: number, actualAge: number, value: number | string | null, patch?: Partial<RankingEvidenceObservation>,
): RankingEvidenceObservation {
  return observation(id, "candidate", 0, actualAge, value, patch);
}

function peers(count: number, checkpoints: readonly (readonly [number, number | string])[] = [[6, 6000]]) {
  return Array.from({ length: count }, (_, i) => checkpoints.map(([age, value], j) =>
    observation(100 + (i * 10) + j, `peer-${i}`, -24 * (i + 1), age, value),
  )).flat();
}

function score(rows: RankingEvidenceObservation[], asOf = at(6), options: Partial<RankingScoreOptions> = {}) {
  const scores = scoreRankingEvidence(rows, { asOf, evidenceValidationAt: asOf, ...options });
  const result = scores.find(result => result.contenderId === "candidate");
  assert.ok(result);
  return result;
}

test("24,000 at six hours is 4× a 6,000 median despite one enormous historical hit", () => {
  const baseline = peers(15);
  baseline[0].value = "9007199254740993";
  const result = score([...baseline, candidate(1, 6, 24_000)]);
  assert.equal(result.version, RANKING_SCORE_VERSION);
  assert.equal(result.latest.actualAgeSeconds, 21_600);
  assert.equal(result.latest.checkpointHours, 6);
  assert.equal(result.lift?.median, "6000");
  assert.equal(result.lift?.p90, "6000");
  assert.equal(result.lift?.numerator, "24000");
  assert.equal(result.lift?.lift, 4);
  assert.equal(result.lift?.percentile, 100 * 14 / 15);
  assert.equal(result.lift?.comparators[0].value, "9007199254740993");
  assert.equal(result.lift?.confidence, "strong");
  assert.equal(result.historicalBreakout?.breakout, true);
  assert.equal(result.strongPick, true);
});

test("above p90 is strict and the lift threshold includes exactly 2×", () => {
  const baseline = peers(15);
  baseline[0].value = "12000";
  const target = candidate(1, 6, 12_000);
  assert.equal(score([...baseline, target]).lift?.breakout, true);
  baseline[1].value = "12000";
  const tie = score([...baseline, target]);
  assert.equal(tie.lift?.lift, 2);
  assert.equal(tie.lift?.p90, "12000");
  assert.equal(tie.strongPick, false);
});

test("observation counts and medians preserve exact decimals beyond Number safe integers", () => {
  const baseline = peers(16, [[6, "9007199254740993"]]);
  for (const point of baseline.slice(8)) point.value = "9007199254740994";
  const result = score([...baseline, candidate(1, 6, "18014398509481987")]);
  assert.equal(result.lift?.median, "9007199254740993.5");
  assert.equal(result.lift?.lift, 2);
  assert.equal(result.lift?.breakout, true);
});

test("zero and tiny denominators suppress lift until the configured absolute gain clears", () => {
  const zero = score([...peers(15, [[6, 0]]), candidate(1, 6, 24_000)]);
  assert.equal(zero.lift?.median, "0");
  assert.equal(zero.lift?.lift, null);
  assert.deepEqual(zero.lift?.reasons, ["zero_median"]);
  assert.equal(zero.strongPick, false);

  const tiny = peers(15, [[6, 1]]);
  assert.equal(score([...tiny, candidate(1, 6, 99)]).lift?.lift, null);
  const cleared = score([...tiny, candidate(1, 6, 101)]);
  assert.equal(cleared.lift?.lift, 101);
  assert.equal(cleared.strongPick, true);
});

test("eight peers are provisional and seven peers are cold start", () => {
  const row = candidate(1, 6, 24_000);
  const provisional = score([...peers(8), row]);
  assert.equal(provisional.lift?.confidence, "provisional");
  assert.equal(provisional.historicalBreakout?.breakout, true);
  assert.equal(provisional.strongPick, false);
  const cold = score([...peers(7), row]);
  assert.equal(cold.lift?.confidence, "cold_start");
  assert.equal(cold.lift?.lift, null);
  assert.deepEqual(cold.lift?.reasons, ["insufficient_peers"]);
});

test("cohorts isolate format, sponsored, audience, channel, scope, platform, and provider definitions", () => {
  const row = candidate(1, 6, 24_000);
  const known = peers(7);
  const changes: Partial<RankingEvidenceObservation>[] = [
    { format: "long_video" }, { sponsored: true }, { sponsored: null }, { scope: "own_account" },
    { audience: "subscribers" }, { channel: "different-channel" }, { definition: "tiktok.views.v2" },
    { platform: "youtube", provider: "google", definition: "youtube.viewCount.v1" },
    { metadataSnapshot: null }, { format: "unknown" }, { format: null },
  ];
  const other = changes.map((patch, i) => observation(300 + i, `other-${i}`, -200 - i, 6, 6000, patch));
  assert.equal(score([...known, ...other, row]).lift?.peerCount, 7);

  const futureMetadata = candidate(1, 6, 24_000, {
    metadataSnapshot: { ...row.metadataSnapshot!, availableAt: at(7) },
  });
  const unknown = peers(15).map((point, i) => ({
    ...point, observationId: String(500 + i), contenderId: `unknown-${i}`, externalPostId: `unknown-${i}`,
    metadataSnapshot: null,
  }));
  const result = score([...unknown, ...known, futureMetadata]);
  assert.equal(result.group.format, null);
  assert.equal(result.group.sponsored, null);
  assert.equal(result.lift?.peerCount, 15);
  assert.equal(result.lift?.confidence, "provisional");
  assert.equal(result.strongPick, false);
});

test("known formats can rank when the provider omits sponsorship", () => {
  const baseline = peers(15).map(row => ({ ...row, sponsored: null }));
  const post = candidate(1, 6, 24_000, { sponsored: null });
  const result = score([...baseline, ...peers(7).map((row, i) => ({
    ...row, observationId: String(800 + i), contenderId: `sponsor-${i}`, externalPostId: `sponsor-${i}`,
  })), post]);
  assert.equal(result.group.sponsored, null);
  assert.equal(result.lift?.peerCount, 15);
  assert.equal(result.lift?.confidence, "strong");
  assert.equal(result.strongPick, true);
});

test("hidden likes retain historical evidence without current lift, pace, or zero", () => {
  const likes = { metric: "likes", definition: "tiktok.like_count.v1" };
  const baseline = peers(15).map(row => ({ ...row, ...likes }));
  const past = candidate(1, 6, 24_000, likes);
  const hidden = candidate(2, 12, null, { ...likes, metadataSnapshot: null });
  const result = score([...baseline, past, hidden], at(12));
  assert.equal(result.status, "hidden");
  assert.equal(result.latest.value, null);
  assert.equal(result.lastObserved?.value, "24000");
  assert.equal(result.lift, null);
  assert.equal(result.pace, null);
  assert.equal(result.historicalBreakout?.observation.observationId, "1");
  assert.equal(result.strongPick, false);
});

test("an unavailable observation keeps its state when a positive value was previously available", () => {
  const latest = candidate(2, 12, null, { state: "unavailable" });
  const result = score([...peers(15), candidate(1, 6, 24_000), latest], at(12));
  assert.equal(result.status, "unavailable");
  assert.equal(result.latest.value, null);
  assert.equal(result.lastObserved?.observationId, "1");
  assert.equal(result.historicalBreakout?.numerator, "24000");
  assert.equal(result.strongPick, false);
});

test("Rising uses actual elapsed hours and separate matching at both actual endpoint ages", () => {
  const onAge = peers(15, [[3.3, 3000], [6.6, 6000]]);
  const wrongStart = observation(400, "wrong-age", -12, 2.6, 2000);
  const rightEnd = observation(401, "wrong-age", -12, 6.6, 6000);
  const targetStart = candidate(1, 3.3, 4000);
  const targetEnd = candidate(2, 6.6, 10_000);
  const result = score([...onAge, wrongStart, rightEnd, targetStart, targetEnd], at(6.6));
  assert.equal(result.lift?.peerCount, 16);
  assert.equal(result.lift?.breakout, false);
  assert.equal(result.pace?.peerCount, 15);
  assert.equal(result.pace?.interval?.gain, "6000");
  assert.equal(result.pace?.interval?.elapsedHours, 3.3);
  assert.equal(result.pace?.paceMultiple, 2);
  assert.equal(result.rising, true);
  assert.equal(result.strongPick, true);

  const justBelowLift = score([...onAge, candidate(1, 3.3, 1499), candidate(2, 6.6, 7499)], at(6.6));
  assert.equal(justBelowLift.pace?.paceMultiple, 2);
  assert.equal(justBelowLift.rising, false);
});

test("both absolute ages must match the candidate even inside the same nominal checkpoint", () => {
  const wrongEnd = peers(8, [[3.3, 3000], [5.2, 6000]]);
  const result = score([...wrongEnd, candidate(1, 3.3, 4000), candidate(2, 6.6, 10_000)], at(6.6));
  assert.equal(result.lift?.peerCount, 0);
  assert.equal(result.pace?.peerCount, 0);
  assert.equal(result.rising, false);
});

test("an interior reset invalidates a pace interval even after the counter recovers", () => {
  const ordinary = peers(15, [[3, 3000], [6, 6000]]);
  const start = candidate(1, 3, 3000);
  const rise = candidate(2, 4, 5000);
  const reset = candidate(3, 5, 800);
  const end = candidate(4, 6, 10_000);
  const result = score([...ordinary, start, rise, reset, end]);
  assert.equal(result.pace?.interval, null);
  assert.deepEqual(result.pace?.reasons, ["counter_reset"]);
  assert.deepEqual(result.pace?.sourceObservationIds, ["1", "2", "3", "4"]);
  assert.equal(result.rising, false);

  const peerReset = observation(301, "peer-0", -24, 4, 2000);
  const comparator = score([...ordinary, peerReset, start, end]);
  assert.equal(comparator.pace?.peerCount, 14);
  assert.equal(comparator.pace?.confidence, "provisional");
  assert.equal(comparator.strongPick, false);
});

test("a breakout can slow down and stale counts stop both current signals", () => {
  const ordinary = peers(15, [[1, 500], [3, 3000], [6, 6000], [12, 12_000]]);
  const rows = [...ordinary, candidate(1, 1, 500), candidate(2, 3, 3000), candidate(3, 6, 24_000), candidate(4, 12, 24_300)];
  const current = score(rows, at(12));
  assert.equal(current.pace?.trend, "slowing");
  assert.equal(current.pace?.interval?.gain, "300");
  assert.equal(current.rising, false);
  assert.equal(current.historicalBreakout?.breakout, true);

  const genuinelyOld = score(rows, at(28));
  assert.equal(genuinelyOld.status, "stale");
  assert.ok(genuinelyOld.reasons.includes("missed_checkpoint"));
  assert.equal(genuinelyOld.lastObserved?.value, "24300");
  assert.equal(genuinelyOld.lift, null);
  assert.equal(genuinelyOld.pace, null);
  assert.equal(genuinelyOld.strongPick, false);
  assert.equal(genuinelyOld.historicalBreakout?.evidenceExpiresAt, DEADLINE);
});

test("a common checkpoint gap, a backfill start, and an imprecise endpoint cannot create pace", () => {
  const ordinary = peers(15, [[1, 500], [3, 3000], [6, 6000]]);
  const end = candidate(4, 6, 24_000);
  const missed = score([...ordinary, candidate(1, 1, 3000), end]);
  assert.deepEqual(missed.pace?.reasons, ["missed_checkpoint"]);
  const backfill = score([...ordinary, candidate(1, 3, 3000, { isBackfill: true }), end]);
  assert.deepEqual(backfill.pace?.reasons, ["backfill"]);
  const bootstrap = score([...ordinary, { ...end, isBackfill: true }]);
  assert.deepEqual(bootstrap.reasons, ["backfill"]);
  assert.equal(bootstrap.lift, null);
  const imprecise = score([...ordinary, { ...end, precision: "rounded" }]);
  assert.deepEqual(imprecise.reasons, ["imprecise"]);
  assert.equal(imprecise.lift, null);
});

test("stable post IDs and verified creative groups exclude copies and count each peer once", () => {
  const baseline = peers(18);
  baseline[0].externalPostId = "candidate";
  baseline[1].externalPostId = baseline[2].externalPostId;
  const creativeGroups = new Map([
    ["candidate", "same-creative"], ["peer-3", "same-creative"], ["peer-4", "second"], ["peer-5", "second"],
  ]);
  const result = score([...baseline, candidate(1, 6, 24_000)], at(6), { creativeGroups });
  assert.equal(result.lift?.peerCount, 14);
  assert.equal(result.strongPick, false);
  assert.deepEqual(result.lift?.comparators.slice(0, 3).map(row => row.contenderId), ["peer-1", "peer-4", "peer-6"]);
});

test("peer limits keep the most recent preceding publications and can shorten the 90-day window", () => {
  const target = candidate(1, 6, 24_000);
  const baseline = peers(40);
  baseline.push(observation(800, "same-publication", 0, 6, 1));
  baseline.push(observation(801, "91-days-old", -91 * 24, 6, 1));
  const result = score([...baseline, target]);
  assert.equal(result.lift?.peerCount, 30);
  assert.equal(result.lift?.comparators.at(-1)?.contenderId, "peer-29");
  assert.equal(score([...baseline, target], at(6), { maxLookbackDays: 9 }).lift?.peerCount, 9);
  assert.equal(score([baseline[41], target], at(6), { maxLookbackDays: 100 }).lift?.peerCount, 0);
});

test("cutoffs use both clocks and equal-time corrections resolve by availability then numeric ID", () => {
  const baseline = peers(15);
  const original = candidate(1, 6, 24_000);
  const correction = candidate(2, 6, 3000, { availableAt: "2026-12-16T06:00:00.000002Z" });
  const tie = candidate(10, 6, 4000, { availableAt: correction.availableAt });
  const future = candidate(11, 12, 99_999, { availableAt: at(6) });
  const latePeer = { ...baseline[0], availableAt: at(7) };
  const input = [...baseline.slice(1), latePeer, original, correction, tie, future];
  const early = score(input, "2026-12-16T06:00:00.000001Z");
  assert.equal(early.latest.observationId, "1");
  assert.equal(early.lift?.peerCount, 14);
  const corrected = score(input, "2026-12-16T06:00:00.000002Z");
  assert.equal(corrected.latest.observationId, "10");
  assert.equal(corrected.lift?.numerator, "4000");
  assert.equal(corrected.historicalBreakout, null);
  assert.equal(corrected.sourceObservationIds.includes("2"), false);
  assert.equal(score(input, at(7)).lift?.peerCount, 15);
  assert.deepEqual(score([...input].reverse(), at(7)), score(input, at(7)));
});

test("earliest exact observation, metadata, or connection deadline fences every derived result", () => {
  const baseline = peers(15);
  const original = candidate(1, 6, 24_000);
  const boundary = "2026-12-24T05:30:01.123456Z";
  const point = {
    ...baseline[0], connectionExpiresAt: "2026-12-24T05:30:01.123457Z",
    metadataSnapshot: { ...baseline[0].metadataSnapshot!, deleteBy: boundary },
  };
  const input = [point, ...baseline.slice(1), original];
  const valid = score(input, at(6), { evidenceValidationAt: "2026-12-24T05:30:01.123455Z" });
  assert.equal(valid.lift?.comparators[0].metadataSnapshot?.deleteBy, boundary);
  assert.equal(valid.evidenceExpiresAt, boundary);
  assert.ok(valid.sourceObservationIds.includes(point.observationId));
  const expired = score(input, at(6), { evidenceValidationAt: boundary });
  assert.equal(expired.lift?.peerCount, 14);
  assert.equal(expired.strongPick, false);
  assert.equal(expired.sourceObservationIds.includes(point.observationId), false);
  assert.equal(expired.evidenceExpiresAt, DEADLINE);
});

test("nearest peer measurement wins and a hidden measurement cannot be skipped for an older count", () => {
  const baseline = peers(15);
  const near = observation(301, "peer-0", -24, 6.2, 7000);
  const closerHidden = observation(302, "peer-0", -24, 6.3, null);
  const target = candidate(1, 6.3, 24_000);
  const result = score([...baseline, near, target], at(6.3));
  assert.equal(result.lift?.comparators[0].observationId, "301");
  const hidden = score([...baseline, near, closerHidden, target], at(6.3));
  assert.equal(hidden.lift?.peerCount, 14);
  assert.equal(hidden.sourceObservationIds.includes("301"), false);
});

test("tiny expected interval gains need a meaningful excess and zero normal pace never divides", () => {
  const ordinary = peers(15, [[3, 500], [6, 501]]);
  const start = candidate(1, 3, 600);
  const tiny = score([...ordinary, start, candidate(2, 6, 630)]);
  assert.equal(tiny.lift?.lift, 630 / 501);
  assert.equal(tiny.pace?.interval?.gain, "30");
  assert.equal(tiny.pace?.paceMultiple, null);
  assert.deepEqual(tiny.pace?.reasons, ["small_absolute_gain"]);
  const cleared = score([...ordinary, start, candidate(2, 6, 701)]);
  assert.equal(cleared.pace?.paceMultiple, 101);
  assert.equal(cleared.rising, true);
  const zero = score([...peers(15, [[3, 500], [6, 500]]), start, candidate(2, 6, 701)]);
  assert.equal(zero.pace?.median, 0);
  assert.equal(zero.pace?.paceMultiple, null);
  assert.deepEqual(zero.pace?.reasons, ["zero_median"]);
});

test("observation-backed creative groups apply only when every proof row is current and permitted", () => {
  const baseline = peers(15);
  const deadline = "2026-12-22T00:00:00.001001Z";
  const proof = observation(300, "peer-0", -24, 6, 10, {
    availableAt: at(7), metric: "likes", definition: "tiktok.like_count.v1", deleteBy: deadline,
  });
  const original = candidate(1, 6, 24_000);
  const input = [...baseline, original, proof];
  const creativeGroups = new Map([
    ["candidate", { id: "shared", observationIds: [original.observationId] }],
    ["peer-0", { id: "shared", observationIds: [proof.observationId] }],
  ]);
  assert.equal(score(input, at(6), { creativeGroups }).lift?.peerCount, 15);
  const grouped = score(input, at(7), { creativeGroups });
  assert.equal(grouped.lift?.peerCount, 14);
  assert.ok(grouped.sourceObservationIds.includes(proof.observationId));
  assert.equal(grouped.evidenceExpiresAt, deadline);
  const expired = score(input, at(7), { creativeGroups, evidenceValidationAt: deadline });
  assert.equal(expired.lift?.peerCount, 15);
  assert.equal(expired.sourceObservationIds.includes(proof.observationId), false);
});

test("scoring is independent of evidence order across metric streams and ignores invalid clocks", () => {
  const rows = [...peers(15), candidate(1, 6, 24_000), candidate(2, 6, 100, {
    metric: "likes", definition: "tiktok.like_count.v1",
  })];
  const options = { asOf: "2026-12-16T08:00:00+02:00", evidenceValidationAt: at(6) };
  const expected = scoreRankingEvidence(rows, options);
  assert.equal(expected.filter(result => result.contenderId === "candidate").length, 2);
  assert.deepEqual(scoreRankingEvidence([...rows].reverse(), options), expected);
  assert.deepEqual(scoreRankingEvidence(rows, { ...options, asOf: "2026-12-16T06:00:00" }), []);
});

test("owner Insights uses the corresponding metric floor in a separate stream", () => {
  const insights = {
    platform: "instagram", provider: "meta", accountType: "instagram_professional", scope: "own_account",
    metric: "insights_views", definition: "instagram.insights.views.v1", format: "reel",
    collectionOperation: "account.read_own_insights",
  } satisfies Partial<RankingEvidenceObservation>;
  const baseline = peers(15, [[6, 1]]).map(row => ({ ...row, ...insights }));
  const result = score([...baseline, candidate(1, 6, 99, insights)]);
  assert.equal(result.lift?.peerCount, 15);
  assert.deepEqual(result.lift?.reasons, ["small_absolute_gain"]);
});
