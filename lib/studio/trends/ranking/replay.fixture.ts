import { checkpointForAge } from "../monitoring/planner";
import { emptyPreferences } from "./preferences";
import type { ReplayHistory, ReplayOutcome, ReplayWindow } from "./replay";

const START = Date.parse("2026-10-01T12:00:00Z");
export const replayAt = (hours: number) => new Date(START + hours * 3600_000).toISOString();

type Channel = {
  id: string;
  ordinary: readonly [number, number, number];
  everyHours: number;
  history: number;
  breakoutViews: number;
  format?: "short" | "long_video";
};
type CurrentPost = {
  id: string;
  channel: Channel;
  title: string;
  arrival: number;
  trajectory: readonly [number, number, number | null];
  useful: boolean;
  imported?: true;
  idea?: true;
  deadline?: number;
  futureDelay?: number;
};

const quiet: Channel = { id: "quiet", ordinary: [4000, 6000, 12_000], everyHours: 72, history: 16, breakoutViews: 24_000 };
const active: Channel = { id: "active", ordinary: [14_000, 20_000, 55_000], everyHours: 12, history: 22, breakoutViews: 110_000 };
const regular: Channel = { id: "regular", ordinary: [2500, 4000, 12_000], everyHours: 30, history: 16, breakoutViews: 24_000 };
const emerging: Channel = { id: "emerging", ordinary: [1800, 2400, 8000], everyHours: 168, history: 3, breakoutViews: 16_000 };
const longForm: Channel = {
  id: "active", ordinary: [800, 1400, 5600], everyHours: 96, history: 9, breakoutViews: 11_200, format: "long_video",
};

function fixture(app: ReplayHistory["access"]["app"], locationId: string, cutoff: number, posts: readonly CurrentPost[], collectionCalls: number | null) {
  const access = { app, locationId, userId: `${locationId}-reviewer` };
  const observations: ReplayHistory["observations"][number][] = [];
  const candidates: ReplayHistory["candidates"][number][] = [];
  const outcomes: Record<string, ReplayOutcome> = {};
  function observation(id: string, channel: Channel, published: number, age: number, views: number | null,
    title: string, expires = cutoff + 120, delay = 0) {
    const observedAt = replayAt(published + age);
    const availableAt = replayAt(published + age + delay);
    const usableUntil = replayAt(expires);
    observations.push({
      app, locationId,
      observationId: String(observations.length + 1), contenderId: id, value: views === null ? null : String(views),
      monitorId: `monitor-${channel.id}`, runId: `run-${id}-${age}`,
      platform: "youtube", provider: "google", accountType: "youtube_channel", scope: "rival_public",
      route: "api_hosted", provenance: "scheduled_monitor", channel: channel.id, channelRecordId: channel.id,
      externalPostId: id, metadataSnapshot: {
        version: 1, observedAt, availableAt, deleteBy: usableUntil, usableUntil,
        evidenceId: `post-${channel.id}`, operation: "post.read_public_metadata",
      },
      format: channel.format ?? "short", author: channel.id, authorExternalId: channel.id,
      title, caption: null, sponsored: false, audience: null, metric: "views", definition: "youtube.viewCount.v1",
      precision: "exact", state: views === null ? "hidden" : "observed", observedAt, availableAt,
      publishedAt: replayAt(published), ageSeconds: age * 3600, checkpointHours: checkpointForAge(age * 3600),
      isBackfill: false, deleteBy: usableUntil, usableUntil, evidenceId: `metrics-${channel.id}`,
      collectionOperation: "post.read_public_metrics", rankingEvidenceId: "rank",
      patternPermission: { app, locationId, usableUntil },
      consentVersion: "1", consentGrantedAt: replayAt(cutoff - 1600),
      connectionId: null, connectionVersion: null, connectionExpiresAt: null,
    });
  }
  for (const channel of new Set(posts.map(post => post.channel))) {
    for (let index = 0; index < channel.history; index++) {
      const published = cutoff - 38 - channel.everyHours * index;
      const id = `${channel.id}-${channel.format ?? "short"}-older-${index}`;
      const counts = channel === quiet && index === 3 ? [31_000, 85_000, 220_000] : channel.ordinary;
      const variation = index % 4 === 0 ? 0.9 : index % 4 === 1 ? 1.1 : 1;
      for (const [slot, age] of [3, 6, 24].entries()) {
        observation(id, channel, published, age, Math.round(counts[slot] * variation), `Ordinary channel post ${index}`);
      }
    }
  }
  for (const post of posts) {
    const published = cutoff - 6;
    const arrived = replayAt(cutoff - 3 + post.arrival / 3);
    candidates.push({
      candidate: { id: post.id, createdAt: arrived, topic: null, language: "en", market: null },
      visible: true, state: "new", creator: post.channel.id, recordedAt: arrived,
    });
    for (const [slot, age] of [3, 6, 24].entries()) {
      observation(post.id, post.channel, published, age, post.trajectory[slot], post.title, post.deadline,
        age === 24 ? post.futureDelay : 0);
    }
    outcomes[post.id] = {
      useful: { value: post.useful, recordedAt: replayAt(cutoff + 1) },
      ...(post.imported ? { importedAt: replayAt(cutoff + 3) } : {}),
      ...(post.idea ? { usedAsIdeaAt: replayAt(cutoff + 8) } : {}),
      breakoutViews: String(post.channel.breakoutViews),
    };
  }
  const team = { ...emptyPreferences, version: 1, topics: ["repair guide"], aliases: [{ topic: "repair guide", phrases: ["bench repair"] }] };
  const history: ReplayHistory = {
    access, observations, candidates, preferences: [{ recordedAt: replayAt(cutoff - 48), value: { team, personal: emptyPreferences } }],
    splits: [], grantLosses: [],
  };
  const window: ReplayWindow = { asOf: replayAt(cutoff), outcomes, collectionCalls };
  return { history, window };
}

export function syntheticReplayScenarios() {
  const early = fixture("estio", "field-notes", 0, [
    { id: "quiet-guide", channel: quiet, title: "Repair guide for an old hand plane", arrival: -2, trajectory: [8000, 24_000, 38_000], useful: true, imported: true, idea: true },
    { id: "shop-tour", channel: quiet, title: "Workshop tour with no demonstration", arrival: -1, trajectory: [13_000, 15_000, 19_000], useful: false },
    { id: "press-demo", channel: active, title: "Bench repair with a threaded press", arrival: -3, trajectory: [17_000, 35_000, 142_000], useful: true, imported: true },
    { id: "clip-reaction", channel: active, title: "Reaction to a clip from last week", arrival: -0.5, trajectory: [40_000, 51_000, 73_000], useful: false, imported: true },
    { id: "vise-guide", channel: regular, title: "Repair guide for a worn vise", arrival: -2, trajectory: [3100, 8500, 20_000], useful: true, idea: true },
    { id: "late-guide", channel: active, title: "How a bench hook reduces slipping", arrival: -0.25, trajectory: [11_000, 18_000, 130_000], useful: true, imported: true },
    { id: "new-builder", channel: emerging, title: "A first attempt at flattening a workbench", arrival: -0.25, trajectory: [1600, 4900, 28_000], useful: true, idea: true },
    { id: "long-demo", channel: longForm, title: "Full demonstration with a few missing steps", arrival: -1, trajectory: [700, 1600, 8100], useful: false },
    { id: "daily-update", channel: regular, title: "An ordinary update from the workshop", arrival: -3, trajectory: [2400, 4200, 12_400], useful: false },
  ], 84);

  const late = fixture("substo", "repair-desk", 240, [
    { id: "quiet-guide", channel: quiet, title: "Repair guide teaser with no method", arrival: -5, trajectory: [13_000, 19_000, 22_000], useful: false },
    { id: "promo-cut", channel: active, title: "A quick sweep across the finished tools", arrival: -4, trajectory: [50_000, 58_000, 79_000], useful: false, imported: true },
    { id: "after-hours", channel: regular, title: "An evening clip from a tool stall", arrival: -4, trajectory: [3200, 4600, null], useful: false },
    { id: "late-guide", channel: active, title: "Detailed teardown with a parts list", arrival: -0.25, trajectory: [13_000, 21_000, 174_000], useful: true, imported: true, idea: true },
    { id: "new-builder", channel: emerging, title: "How I test a used pull saw", arrival: -0.25, trajectory: [1700, 2300, 18_000], useful: true, imported: true },
    { id: "tool-drawer", channel: regular, title: "Inventory of the spare tool drawer", arrival: -2, trajectory: [2100, 4400, 12_000], useful: false },
    { id: "overnight", channel: longForm, title: "A long sequence of sharpening passes", arrival: -1, trajectory: [900, 1800, 14_000], useful: true, futureDelay: 9 },
  ], 76);

  const fallback = fixture("substo", "new-workshop", 480, [
    { id: "expired", channel: quiet, title: "A repair guide on a worn clamp", arrival: -2, trajectory: [9000, 23_000, 37_000], useful: false, deadline: 480 },
    { id: "revoked", channel: regular, title: "A simple repair guide for a mallet", arrival: -1, trajectory: [5000, 14_000, 28_000], useful: false },
    { id: "new-builder", channel: emerging, title: "A quiet channel shares a hand-drawn plan", arrival: -0.25, trajectory: [1700, 2800, 8100], useful: true, imported: true, idea: true },
    { id: "routine", channel: emerging, title: "A short video from the workbench", arrival: -3, trajectory: [1600, 2200, 7200], useful: false },
  ], null);
  fallback.history.grantLosses = [{ evidenceId: "metrics-regular", recordedAt: replayAt(480) }];
  return { early, late, fallback };
}
