import assert from "node:assert/strict";
import test from "node:test";
import { businessProfileSchema } from "@/lib/business-profile/schema";
import type { RankingCandidate } from "../inbox-service";
import { rankingActivation } from "./activation";
import type { RankingEvidenceObservation } from "./evidence";
import { businessRankingSuggestions, emptyPreferences, type RankingPreferencePair } from "./preferences";
import { scoreRankingEvidence, type RankingCreativeGroup } from "./score";
import { selectRecommendations } from "./selection";

const HOUR = 3600_000;
const asOf = "2026-12-18T12:00:00.000Z";
const expires = "2026-12-19T12:00:00.000Z";
const before = (ms: number) => new Date(Date.parse(asOf) - ms).toISOString();
type Input = {
  id: string;
  peers?: number;
  metric?: string;
  definition?: string;
  scope?: RankingEvidenceObservation["scope"];
  author?: string;
  signal?: number;
  minutes?: number;
  text?: string;
  market?: string;
  language?: string;
  external?: string;
  state?: RankingEvidenceObservation["state"];
  expires?: string;
};

function setup(inputs: Input[]) {
  const observations: RankingEvidenceObservation[] = [];
  const candidates: RankingCandidate[] = [];
  for (const input of inputs) {
    const { id, peers = 16, metric = "views", definition = "youtube.viewCount.v1", scope = "rival_public" } = input;
    for (let n = 0; n <= peers; n++) {
      const current = n === peers;
      const contenderId = current ? id : `${id}-peer-${n}`;
      const state = current ? input.state ?? "observed" : "observed";
      const since = (peers - n) * HOUR * 12 + (input.minutes ?? 10) * 60_000;
      const observedAt = before(since);
      const usableUntil = current ? input.expires ?? expires : expires;
      observations.push({
        observationId: String(observations.length + 1), contenderId, value: state === "observed" ? String(6000 * (current ? input.signal ?? 4 : 1)) : null,
        monitorId: id, runId: contenderId, platform: "youtube", provider: "google", accountType: "youtube_channel",
        scope, route: "api_hosted", provenance: "scheduled_monitor", channel: id, channelRecordId: id,
        externalPostId: current ? input.external ?? id : contenderId,
        metadataSnapshot: { version: 1, observedAt, availableAt: observedAt, deleteBy: usableUntil, usableUntil,
          evidenceId: "private-fixture", operation: "post.read_public_metadata" },
        format: "live", author: "Test channel name", authorExternalId: input.author ?? id, title: current ? input.text ?? null : null,
        caption: null, sponsored: null, audience: null, metric, definition, precision: "exact", state, observedAt, availableAt: observedAt,
        publishedAt: before(since + 6 * HOUR), ageSeconds: 21600, checkpointHours: 6, isBackfill: false,
        deleteBy: usableUntil, usableUntil, evidenceId: "private-fixture", collectionOperation: "post.read_public_metrics",
        rankingEvidenceId: "private-fixture", consentVersion: "1", consentGrantedAt: before(400 * HOUR),
        connectionId: null, connectionVersion: null, connectionExpiresAt: null,
      });
    }
    candidates.push({ id, topic: null, language: input.language ?? null, market: input.market ?? null, createdAt: before(0) });
  }
  return { observations, candidates };
}

function select(
  data: ReturnType<typeof setup>, preferences: RankingPreferencePair = { team: emptyPreferences, personal: emptyPreferences },
  creativeGroups = new Map<string, RankingCreativeGroup>(), validationAt = asOf,
) {
  const assessments = scoreRankingEvidence(data.observations, { asOf, evidenceValidationAt: validationAt, creativeGroups });
  return selectRecommendations({
    ...data, assessments, creativeGroups, preferences, validationAt, topicFilter: null, risingOnly: false,
  });
}

test("eight proven and two evidenced exploration places with creator and creative limits", () => {
  const data = setup([
    ...Array.from({ length: 10 }, (_, n) => ({ id: `strong-${n}`, minutes: n })),
    ...Array.from({ length: 4 }, (_, n) => ({ id: `explore-${n}`, peers: 8, minutes: n })),
  ]);
  assert.equal(select(data).topPicks.length, 10);
  assert.deepEqual(select(data).topPicks.map(pick => pick.explanation.kind), [
    ...Array(8).fill("proven"), ...Array(2).fill("exploration"),
  ]);
  assert.deepEqual(select({ observations: [...data.observations].reverse(), candidates: [...data.candidates].reverse() }).topPicks, select(data).topPicks);

  const repeated = setup([
    { id: "one", author: "same-author", minutes: 1 },
    { id: "two", author: "same-author", minutes: 2 },
    { id: "three", author: "same-author", minutes: 3 },
    { id: "copied", minutes: 4 },
    { id: "same-external", external: "one", minutes: 5, scope: "own_account" },
  ]);
  const proofIds = repeated.observations.filter(row => ["one", "copied"].includes(row.contenderId)).map(row => row.observationId);
  const copies = new Map(["one", "copied"].map(id => [id, { id: "copy", observationIds: proofIds, usableUntil: expires }]));
  assert.deepEqual(select(repeated, undefined, copies).topPicks.map(pick => pick.id), ["one", "two"]);
});

test("relevance precedes same-group ratios and incompatible groups use recency", () => {
  const data = setup([
    { id: "more-lift", signal: 5, minutes: 20 },
    { id: "less-lift", signal: 3, minutes: 1 },
    { id: "other-metric", metric: "likes", definition: "likes.v1", signal: 3, minutes: 10 },
    { id: "other-scope", signal: 30, minutes: 30, scope: "own_account" },
    { id: "other-definition", signal: 50, minutes: 40, definition: "views.other" },
    { id: "matched-topic", text: "Discover a HOME-TOUR now", signal: 3, minutes: 45 },
  ]);
  const preferences = { team: { ...emptyPreferences, topics: ["Property"], aliases: [{ topic: "Property", phrases: ["home tour"] }] }, personal: emptyPreferences };
  const top = select(data, preferences).topPicks;
  assert.deepEqual(top.map(pick => pick.id), ["matched-topic", "other-metric", "more-lift", "other-scope", "other-definition", "less-lift"]);
  assert.equal(top[0].explanation.matchedTopic, "Property");
  assert.equal(new Set(top.map(pick => pick.explanation.group.id)).size, 4);
  assert.doesNotMatch(JSON.stringify(top.map(pick => pick.explanation)), /private-fixture|observationId/);
});

test("known exclusions and missing evidence never fill open places", () => {
  const data = setup([
    { id: "included", text: "Market news", language: "en-GB" },
    { id: "other-market", market: "Athens", language: "en-GB" },
    { id: "other-language", language: "el" },
    { id: "excluded-topic", text: "A PAID promotion", language: "en-GB" },
    { id: "hidden", state: "hidden", language: "en-GB" },
    { id: "missing", state: "unavailable", language: "en-GB" },
    { id: "sparse", peers: 7, language: "en-GB" },
    { id: "stale", minutes: 20 * 60, language: "en-GB" },
    { id: "expired", expires: before(5_000), language: "en-GB" },
    { id: "normal", signal: 1, language: "en-GB" },
  ]);
  const preferences = {
    team: { ...emptyPreferences, markets: ["Nicosia"], languages: ["en"] },
    personal: { ...emptyPreferences, excludedTopics: ["Ads"], aliases: [{ topic: "Ads", phrases: ["paid promotion"] }] },
  };
  assert.deepEqual(select(data, preferences).topPicks.map(pick => pick.id), ["included"]);
  assert.equal(select(data, preferences, undefined, expires).topPicks.length, 0);
});

test("a strong pace estimate with provisional lift is exploration in Rising", () => {
  const data = setup([{ id: "rising", peers: 8 }]);
  const assessments = scoreRankingEvidence(data.observations, { asOf, evidenceValidationAt: asOf }).map(row =>
    row.contenderId === "rising" && row.pace ? {
      ...row, rising: true, pace: { ...row.pace, rising: true, paceMultiple: 3, peerCount: 15, confidence: "strong" as const },
    } : row,
  );
  const result = selectRecommendations({
    ...data, assessments, creativeGroups: new Map(), preferences: { team: emptyPreferences, personal: emptyPreferences },
    topicFilter: null, validationAt: asOf, risingOnly: true,
  });
  assert.equal(result.topPicks[0]?.explanation.kind, "exploration");
  assert.equal(result.topPicks[0]?.explanation.reason, "rising");
});

test("rollout switches are independent and Business profile suggestions require explicit confirmation", () => {
  const location = "fixture-location";
  assert.deepEqual(rankingActivation(location, {}), { ranking: false, patterns: false });
  assert.deepEqual(rankingActivation(location, {
    STUDIO_TRENDS_RANKING_ENABLED: "1", STUDIO_TRENDS_RANKING_LOCATION_IDS: location,
    STUDIO_TRENDS_PATTERNS_ENABLED: "1",
  }), { ranking: true, patterns: false });
  assert.deepEqual(rankingActivation(location, {
    STUDIO_TRENDS_PATTERNS_ENABLED: "1", STUDIO_TRENDS_PATTERNS_LOCATION_IDS: location,
    STUDIO_TRENDS_RANKING_ENABLED: "1", STUDIO_TRENDS_RANKING_LOCATION_IDS: "someone-else",
  }), { ranking: false, patterns: true });
  const fact = <T>(value: T, confirmedAt: string | null = asOf) => ({ status: "known", value, confirmedAt, sources: [] });
  const profile = businessProfileSchema.parse({
    schemaVersion: 1, brandVoice: { contentPillars: fact([fact("Homes"), fact("Unconfirmed", null)]) },
    offer: { services: fact([fact("Homes"), fact("Tours")]), products: fact([fact("Unconfirmed collection")], null) },
    audienceMarket: { countryName: fact("Cyprus"), supportedLanguages: fact([fact("en"), fact("el", null)]) },
  });
  assert.deepEqual(businessRankingSuggestions(profile), { topics: ["Homes", "Tours"], markets: ["Cyprus"], languages: ["en"] });
});
