import { z } from "zod";
import type { BusinessProfile } from "@/lib/business-profile/schema";
import { normalizePatternPhrase } from "./patterns-evidence";
import type { RankingPatternRules } from "./patterns";

const text = z.string().trim().min(1).max(80).refine(value => !/[\u0000-\u001f\u007f]/.test(value));
const language = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/);
export const preferenceValuesSchema = z.object({
  topics: z.array(text).max(20),
  markets: z.array(text).max(20),
  languages: z.array(language).max(10),
  excludedTopics: z.array(text).max(20),
  excludedMarkets: z.array(text).max(20),
  excludedLanguages: z.array(language).max(10),
  aliases: z.array(z.object({ topic: text, phrases: z.array(text).max(8) }).strict()).max(20),
}).strict();

export const rankingPreferenceCommandSchema = z.object({
  scope: z.enum(["team", "personal"]),
  expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  preferences: preferenceValuesSchema,
}).strict();

export type RankingPreferenceValues = z.infer<typeof preferenceValuesSchema>;
export type RankingPreferenceCommand = z.input<typeof rankingPreferenceCommandSchema>;
export type RankingPreferences = RankingPreferenceValues & { version: number };
export interface RankingPreferenceSaveResponse {
  scope: RankingPreferenceCommand["scope"];
  preferences: RankingPreferences;
}
export interface RankingPreferencePair { team: RankingPreferences; personal: RankingPreferences }
export interface RankingPreferenceBoard extends RankingPreferencePair {
  canManageTeam: boolean;
  suggestions: Pick<RankingPreferenceValues, "topics" | "markets" | "languages">;
}

export const emptyPreferences: RankingPreferences = {
  version: 0, topics: [], markets: [], languages: [], excludedTopics: [], excludedMarkets: [], excludedLanguages: [], aliases: [],
};

export function preferenceTopics(prefs: RankingPreferenceValues) {
  const aliases = new Map<string, Set<string>>();
  const labels = new Map<string, string>();
  for (const label of [...prefs.topics, ...prefs.excludedTopics, ...prefs.aliases.map(alias => alias.topic)]) {
    const key = normalizePatternPhrase(label);
    if (!key || labels.has(key)) continue;
    labels.set(key, label);
    aliases.set(key, new Set());
  }
  for (const rule of prefs.aliases) {
    const target = aliases.get(normalizePatternPhrase(rule.topic));
    if (target) for (const phrase of rule.phrases.map(normalizePatternPhrase).filter(Boolean)) target.add(phrase);
  }
  return [...labels].map(([id, label]) => ({ id, label, phrases: [...aliases.get(id)!] }));
}

export function teamPatternRules(team: RankingPreferences): RankingPatternRules {
  return { topics: preferenceTopics(team), excludedTopics: team.excludedTopics };
}

type Fact<T> = { status: "known"; confirmedAt: string | null; value: T } | { status: string };
function confirmed<T>(fact: Fact<T> | undefined): T | undefined {
  return fact?.status === "known" && "value" in fact && fact.confirmedAt ? fact.value : undefined;
}

function suggestionsOf(values: Array<string | undefined>, schema: typeof text | typeof language, limit: number) {
  const suggestions = new Map<string, string>();
  for (const value of values) {
    const parsed = schema.safeParse(value);
    if (parsed.success && !suggestions.has(parsed.data.toLowerCase())) suggestions.set(parsed.data.toLowerCase(), parsed.data);
  }
  return [...suggestions.values()].slice(0, limit);
}

export function businessRankingSuggestions(profile: BusinessProfile | null): RankingPreferenceBoard["suggestions"] {
  const market = profile?.audienceMarket;
  return {
    topics: suggestionsOf([
      ...(confirmed(profile?.brandVoice?.contentPillars) ?? []).map(confirmed),
      ...(confirmed(profile?.offer?.products) ?? []).map(confirmed),
      ...(confirmed(profile?.offer?.services) ?? []).map(confirmed),
    ], text, 20),
    markets: suggestionsOf([
      ...(confirmed(market?.serviceAreas) ?? []).map(area => confirmed(area.label)),
      confirmed(market?.countryName),
    ], text, 20),
    languages: suggestionsOf((confirmed(market?.supportedLanguages) ?? []).map(confirmed), language, 10),
  };
}
