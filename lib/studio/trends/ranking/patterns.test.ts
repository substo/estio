import assert from "node:assert/strict";
import test from "node:test";
import type { RankingEvidenceObservation } from "./evidence";
import type { RankingPatternConfirmation } from "./patterns-evidence";
import { evaluateRankingPatterns, type RankingPatternOptions, type RankingPatternSplit } from "./patterns";
import { scoreRankingEvidence } from "./score";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();
const DEADLINE = "2026-12-19T12:00:00.123456Z";
const TOPIC = [{ id: "open-house", label: "Open house", phrases: ["property showing", "openhouse"] }];
const access = { app: "estio", locationId: "test-location" } as const;
const permission = { ...access, usableUntil: DEADLINE };

function row(
  id: number, creator: string | null, hours = -5, title = "Open house this week",
  patch: Partial<RankingEvidenceObservation> = {},
): RankingEvidenceObservation {
  const observedAt = at(hours + 1);
  return {
    observationId: String(id), contenderId: "post-" + id, externalPostId: "remote-post-" + id,
    monitorId: "monitor-" + creator, channel: "channel-" + creator, channelRecordId: "channel-record-" + creator,
    runId: "run-" + id, platform: "youtube", provider: "google", scope: "rival_public", accountType: "youtube_channel",
    route: "api_hosted", provenance: "scheduled_monitor", authorExternalId: creator, author: "Same display name",
    audience: null, format: "live", sponsored: null, title, caption: null, metric: "views", definition: "youtube.viewCount.v1",
    observedAt, availableAt: observedAt, publishedAt: at(hours), ageSeconds: 3600, checkpointHours: 1,
    deleteBy: DEADLINE, usableUntil: DEADLINE, patternPermission: permission, consentVersion: "1",
    consentGrantedAt: at(-400), connectionId: null, connectionVersion: null, connectionExpiresAt: null,
    evidenceId: "collection", rankingEvidenceId: "ranking", collectionOperation: "post.read_public_metrics",
    state: "observed", precision: "exact", value: "500", isBackfill: false,
    metadataSnapshot: {
      version: 1, observedAt, availableAt: observedAt, deleteBy: DEADLINE, usableUntil: DEADLINE,
      evidenceId: "metadata", operation: "post.read_public_metadata",
    },
    ...patch,
  };
}

function evaluate(rows: RankingEvidenceObservation[], options: Partial<RankingPatternOptions> = {}) {
  return evaluateRankingPatterns(rows, { asOf: at(0), evidenceValidationAt: at(0), topics: TOPIC, access, ...options });
}

function panel(current: number, prior: number[], stable = 5, active = 5) {
  return [
    ...Array.from({ length: active }, (_, i) => row(100 + i, "creator-" + i, -5, i < current ? "Open house" : "Other post")),
    ...prior.flatMap((count, window) => Array.from({ length: stable }, (_, i) =>
      row((window + 2) * 100 + i, "creator-" + i, -5 - (4 - window) * 72, i < count ? "Property showing" : "Other post"),
    )),
  ];
}

test("three independent provider creators qualify even with identical display names and translated shape", () => {
  const rows = [
    row(1, "A", -5, "Upcoming OPEN—HOUSE"),
    row(2, "B", -6, "Ａ property showing!"),
    row(3, "C", -7, "Reserve a spot #openhouse"),
    row(4, "D", -8, "An open household post"),
  ];
  const result = evaluate(rows);
  const [pattern] = result.patterns;
  assert.equal(pattern.kind, "new_pattern");
  assert.equal(pattern.reason, "insufficient_panel_coverage");
  assert.equal(pattern.shareMultiple, null);
  assert.equal(pattern.topic, "Open house");
  assert.equal(pattern.creatorCount, 3);
  assert.ok(pattern.posts.every(post => post.countsTowardCreatorTotal));
  assert.deepEqual(pattern.posts.map(post => post.observationId), ["3", "2", "1"]);
  assert.deepEqual(evaluate(rows.toReversed()), result);
  const substo = { ...access, app: "substo" } as const;
  assert.equal(evaluate(rows, { access: substo }).patterns.length, 0);
  const substoRows = rows.map(row => ({ ...row, patternPermission: { ...permission, ...substo } }));
  assert.notEqual(evaluate(substoRows, { access: substo }).patterns[0].id, pattern.id);
});

test("copies and duplicate stable post IDs cannot turn three rows into three creatives", () => {
  const title = "Open house this Saturday with the same tour and our walkthrough";
  const copies = [row(1, "A", -5, title), row(2, "B", -6, title.toUpperCase()), row(3, "C", -7, title + "!")];
  const result = evaluate(copies);
  assert.equal(result.patterns.length, 0);
  assert.equal(result.evaluations[0].creatorCount, 1);
  assert.equal(result.evaluations[0].reason, "insufficient_creators");
  assert.equal(new Set([...result.creativeGroups.values()].map(group => group.id)).size, 1);
  assert.deepEqual([...result.creativeGroups.get("post-1")!.observationIds].sort(), ["1", "2", "3"]);
  const sameId = copies.map((post, index) => ({ ...post, title: "Open house " + index, externalPostId: "same" }));
  assert.equal(evaluate(sameId).evaluations[0].creatorCount, 1);
  const otherScope = { ...copies[1], scope: "own_account" } as const;
  assert.equal(evaluate([copies[0], otherScope]).creativeGroups.size, 0);

  const withOriginal = [...copies.slice(0, 2), row(4, "A"), row(5, "C", -6, "Open house and gardens")];
  assert.equal(evaluate(withOriginal).patterns[0].creatorCount, 3);
});

test("unknown identity, unknown format, and incompatible partitions cannot supply creator votes", () => {
  const valid = [row(1, "A"), row(2, "B")];
  const variants = [
    row(3, null),
    row(3, "C", -5, "Open house", { format: null }),
    row(3, "C", -5, "Open house", { externalPostId: null }),
    row(3, "C", -5, "Open house", { scope: "own_account" }),
    row(3, "C", -5, "Open house", { platform: "facebook", provider: "meta", accountType: "facebook_page" }),
    row(3, "C", -5, "Open house", { audience: "different" }),
    row(3, "C", -5, "Open house", { patternPermission: { ...permission, app: "substo" } }),
    row(3, "C", -5, "Open house", { patternPermission: { ...permission, locationId: "other-location" } }),
  ];
  for (const variant of variants) assert.equal(evaluate([...valid, variant]).patterns.length, 0);
  assert.equal(evaluate([row(1, "A"), row(2, "A"), row(3, "A")]).evaluations[0].creatorCount, 1);
});

test("only time-fenced market and linked creator confirmations affect a partition", () => {
  const rows = [row(1, "A"), row(2, "B"), row(3, "C")];
  const confirmed = (patch: Partial<RankingPatternConfirmation>) => ({ availableAt: at(-2), usableUntil: at(2), ...patch });
  const links = new Map([
    ["1", confirmed({ linkedCreatorId: "same" })],
    ["2", confirmed({ linkedCreatorId: "same" })],
  ]);
  assert.equal(evaluate(rows, { confirmations: links }).evaluations[0].creatorCount, 2);
  links.set("2", confirmed({ linkedCreatorId: "same", availableAt: at(1) }));
  assert.equal(evaluate(rows, { confirmations: links }).patterns[0].creatorCount, 3);
  const markets = new Map(rows.map(post => [post.observationId, confirmed({ market: "PAPHOS" })]));
  markets.delete("3");
  assert.equal(evaluate(rows, { confirmations: markets }).patterns.length, 0);
  markets.set("3", confirmed({ market: "Paphos" }));
  const shown = evaluate(rows, { confirmations: markets }).patterns[0];
  assert.equal(shown.market, "paphos");
  assert.equal(shown.evidenceExpiresAt, at(2));
  assert.equal(evaluate(rows, { confirmations: markets, evidenceValidationAt: at(2) }).patterns[0].market, null);
});

test("four ordered equivalent windows use the fixed panel and accept exactly twice the baseline", () => {
  const rows = panel(4, [2, 1, 3, 2]);
  const [pattern] = evaluate(rows).patterns;
  assert.equal(pattern.kind, "trend");
  assert.equal(pattern.reason, "share_increased");
  assert.equal(pattern.coverage.stablePanelCreators, 5);
  assert.equal(pattern.currentPanelShare, 0.8);
  assert.equal(pattern.baselinePanelShare, 0.4);
  assert.equal(pattern.shareMultiple, 2);
  assert.deepEqual(pattern.coverage.windows.map(window => window.panelCreatorsUsingPattern), [2, 1, 3, 2, 4]);
  assert.deepEqual(pattern.coverage.windows.map(window => window.endInclusive), [-288, -216, -144, -72, 0].map(at));
  assert.deepEqual(pattern.coverage.windows.map(window => window.startExclusive), [-360, -288, -216, -144, -72].map(at));
  const below = evaluate(panel(4, [2, 2, 3, 2]));
  assert.equal(below.patterns.length, 0);
  assert.equal(below.evaluations[0].reason, "below_share_threshold");
});

test("panel coverage has a 60 percent floor and sparse or zero history has no multiplier", () => {
  const threshold = evaluate(panel(3, [1, 1, 1, 1], 3, 5)).patterns[0];
  assert.equal(threshold.coverage.currentPanelCoverage, 0.6);
  assert.equal(threshold.shareMultiple, 3);
  const low = evaluate(panel(3, [1, 1, 1, 1], 3, 6)).patterns[0];
  assert.equal(low.reason, "insufficient_panel_coverage");
  assert.equal(low.shareMultiple, null);
  for (const [history, reason] of [
    [[0, 0, 0, 0], "zero_baseline"], [[0, 0, 3, 0], "sparse_baseline"],
  ] as const) {
    const [pattern] = evaluate(panel(3, [...history])).patterns;
    assert.equal(pattern.kind, "new_pattern");
    assert.equal(pattern.reason, reason);
    assert.equal(pattern.shareMultiple, null);
  }
  const changedPanel = panel(0, [1, 1, 1, 1]);
  changedPanel[0].title = "Open house";
  changedPanel.push(row(801, "new-1"), row(802, "new-2"));
  assert.equal(evaluate(changedPanel).evaluations[0].reason, "insufficient_panel_support");
});

test("publication, correction, grant, and observed availability fences apply on each replay", () => {
  const rows = [row(1, "A"), row(2, "B"), row(3, "C")];
  const corrected = { ...row(5, "C", -5, "Different topic"), contenderId: rows[2].contenderId, availableAt: at(-1) };
  assert.equal(evaluate([...rows, corrected], { asOf: at(-2) }).patterns[0].creatorCount, 3);
  assert.equal(evaluate([...rows, corrected]).patterns.length, 0);

  const ineligible = [
    row(3, "C", -72), row(3, "C", 1), row(3, "C", -5, "Open house", { availableAt: "2026-12-18T12:00:00.000001Z" }),
    row(3, "C", -5, "Open house", { patternPermission: undefined }),
    row(3, "C", -5, "Open house", { usableUntil: at(0) }),
    row(3, "C", -5, "Open house", { metadataSnapshot: { ...rows[2].metadataSnapshot!, availableAt: at(1) } }),
    row(3, "C", -5, "Open house", { metadataSnapshot: { ...rows[2].metadataSnapshot!, usableUntil: at(0) } }),
  ];
  for (const post of ineligible) assert.equal(evaluate([...rows.slice(0, 2), post]).patterns.length, 0);
  const nearDeadline = { ...rows[2], patternPermission: { ...permission, usableUntil: "2026-12-18T12:00:00.000001Z" } };
  assert.equal(evaluate([...rows.slice(0, 2), nearDeadline]).patterns[0].evidenceExpiresAt, nearDeadline.patternPermission.usableUntil);
  assert.equal(evaluate([...rows.slice(0, 2), nearDeadline], { evidenceValidationAt: at(1) }).patterns.length, 0);

  const boundary = row(10, "past", -73, "Open house");
  assert.equal(evaluate([...rows, boundary]).patterns[0].coverage.windows[3].activeCreators, 1);
  const delayedBoundary = { ...boundary, availableAt: "2026-12-15T12:00:00.000001Z" };
  assert.equal(evaluate([...rows, delayedBoundary]).patterns[0].coverage.windows[3].activeCreators, 0);
});

test("splits change one event and one contender only after the decision time", () => {
  const rows = [row(1, "A"), row(2, "B"), row(3, "C")];
  const [pattern] = evaluate(rows).patterns;
  const split: RankingPatternSplit = {
    patternId: pattern.id, contenderId: "post-3", asOf: at(0), decidedAt: at(0.5),
  };
  assert.equal(evaluate(rows, { splits: [split] }).patterns[0].creatorCount, 3);
  const after = evaluate(rows, { asOf: at(1), splits: [split] });
  assert.equal(after.patterns.length, 0);
  assert.equal(after.evaluations[0].creatorCount, 2);
  assert.ok(!after.evaluations[0].posts.some(post => post.contenderId === "post-3"));
  assert.equal(evaluate([...rows, row(4, "C", 0.25)], { asOf: at(2), splits: [split] }).patterns[0].creatorCount, 3);
  assert.equal(evaluate(rows, { asOf: at(1), splits: [{ ...split, patternId: "another" }] }).patterns.length, 1);
  assert.equal(evaluate(rows, { asOf: at(1), splits: [{ ...split, asOf: at(-6) }] }).patterns.length, 1);
});

test("observation-backed creative groups plug into the scorer and share the permission deadline", () => {
  const title = "Open house this Saturday with the same tour and full walkthrough";
  const expiry = at(1);
  const target = row(1, "A", -2, title, { patternPermission: { ...permission, usableUntil: expiry }, value: "25000" });
  const duplicate = row(2, "A", -27, title, { value: "20000" });
  const peers = Array.from({ length: 15 }, (_, i) => row(10 + i, "A", -50 - i, "Separate post " + i, { value: "1000" }));
  const rows = [target, duplicate, ...peers];
  const { creativeGroups } = evaluate(rows);
  const assess = (validationAt: string) => scoreRankingEvidence(rows, {
    asOf: at(0), evidenceValidationAt: validationAt, creativeGroups,
  }).find(assessment => assessment.contenderId === target.contenderId)!;
  assert.equal(assess(at(0)).evidenceExpiresAt, expiry);
  assert.ok(!assess(at(0)).lift?.comparators.some(peer => peer.contenderId === duplicate.contenderId));
  assert.ok(assess(at(1)).lift?.comparators.some(peer => peer.contenderId === duplicate.contenderId));
});
