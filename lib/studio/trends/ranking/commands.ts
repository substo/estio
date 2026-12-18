import { z } from "zod";
import type { BusinessProfile } from "@/lib/business-profile/schema";
import type { StudioDb } from "../../db";
import { failure, isUuid, mapTrendsStoreError } from "../inbox-policy";
import type { TrendsInboxAccess } from "../inbox-service";
import type { RankingEvidenceAccess } from "./evidence";
import {
  businessRankingSuggestions, emptyPreferences, rankingPreferenceCommandSchema,
  type RankingPreferenceBoard, type RankingPreferencePair, type RankingPreferences, type RankingPreferenceSaveResponse,
} from "./preferences";

const version = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const feedbackBase = {
  expectedReviewVersion: version.min(1),
  idempotencyKey: z.string().refine(isUuid),
};
export const rankingFeedbackCommandSchema = z.discriminatedUnion("action", [
  z.object({ ...feedbackBase, action: z.literal("used_as_idea"), expectedVersion: z.literal(0) }).strict(),
  z.object({
    ...feedbackBase, action: z.literal("usefulness"), expectedVersion: version, value: z.enum(["useful", "not_useful"]),
  }).strict(),
]);

export type RankingFeedbackCommand = z.input<typeof rankingFeedbackCommandSchema>;
type FeedbackEvent = { version: number; recordedAt: string };
export type IdeaFeedback = FeedbackEvent & { action: "used_as_idea"; value: null };
export type UsefulnessFeedback = FeedbackEvent & { action: "usefulness"; value: "useful" | "not_useful" };
export type RankingFeedbackReceipt = IdeaFeedback | UsefulnessFeedback;
export interface RankingFeedbackResponse { feedback: RankingFeedbackReceipt }
export interface RankingFeedbackState {
  reviewVersion: number;
  usedAsIdea: IdeaFeedback | null;
  usefulness: UsefulnessFeedback | null;
}

type CommandDeps = {
  db: Pick<StudioDb, "call">;
  getAccess(locationId: string): Promise<TrendsInboxAccess | null>;
  isImpersonating(): Promise<boolean>;
  readBusinessProfile(locationId: string): Promise<BusinessProfile | null>;
};

const invalid = failure(400, "invalid_request", "Check the request details and try again.");
const notFound = failure(404, "not_found", "This link is not in the Trends inbox.");
const good = <T>(data: T) => ({ ok: true as const, data });
const bad = (error: ReturnType<typeof failure>) => ({ ok: false as const, error });

export function rankingAccessError(context: TrendsInboxAccess | null, locationId: string) {
  if (!context?.member || context.access.locationId !== locationId) return failure(403, "not_member", "You are not a member of this Location.");
  if (!context.available) return failure(403, "trends_unavailable", "Trends is not available for this Location.");
  if (!context.enabled) return failure(403, "trends_disabled", "Trends is turned off for this Location.");
  return null;
}

const principal = (access: RankingEvidenceAccess) => ({
  p_location_id: access.locationId, p_app: access.app, p_user: access.userId,
});

export function createRankingCommands(deps: CommandDeps) {
  const readPreferences = async (access: RankingEvidenceAccess): Promise<RankingPreferencePair> => {
    const data = await deps.db.call<RankingPreferencePair>("studio_trends_read_ranking_preferences", principal(access));
    return { team: { ...emptyPreferences, ...data.team }, personal: { ...emptyPreferences, ...data.personal } };
  };

  async function contextFor(locationId: string, write = false, admin = false) {
    const context = await deps.getAccess(locationId);
    const error = rankingAccessError(context, locationId);
    if (!context || error) return bad(error ?? invalid);
    if (write && await deps.isImpersonating()) {
      return bad(failure(403, "forbidden", "End impersonation before changing Trends."));
    }
    if (admin && !context.isAdmin) return bad(failure(403, "admin_required", "Only a Location admin can edit team preferences."));
    return good(context);
  }

  return {
    readPreferences,
    async preferences(locationId: string) {
      try {
        const gate = await contextFor(locationId);
        if (!gate.ok) return gate;
        const [preferences, profile] = await Promise.all([
          readPreferences(gate.data.access), deps.readBusinessProfile(locationId).catch(() => null),
        ]);
        const data: RankingPreferenceBoard = {
          ...preferences, canManageTeam: gate.data.isAdmin, suggestions: businessRankingSuggestions(profile),
        };
        return good(data);
      } catch (error) {
        return bad(mapTrendsStoreError(error, "read"));
      }
    },
    async savePreferences(locationId: string, input: unknown) {
      const parsed = rankingPreferenceCommandSchema.safeParse(input);
      if (!parsed.success) return bad(invalid);
      const { scope, expectedVersion, preferences } = parsed.data;
      try {
        const gate = await contextFor(locationId, true, scope === "team");
        if (!gate.ok) return gate;
        const saved = await deps.db.call<RankingPreferences>("studio_trends_set_ranking_preferences", {
          ...principal(gate.data.access), p_scope: scope, p_expected_version: expectedVersion, p_preferences: preferences,
        });
        return good<RankingPreferenceSaveResponse>({ scope, preferences: saved });
      } catch (error) {
        const mapped = mapTrendsStoreError(error, "decide");
        return bad(mapped.code === "conflict" ? failure(409, "conflict", "Preferences changed. Reload them and try again.") : mapped);
      }
    },
    async feedback(locationId: string, contenderId: string) {
      if (!isUuid(contenderId)) return bad(notFound);
      try {
        const gate = await contextFor(locationId);
        if (!gate.ok) return gate;
        return good(await deps.db.call<RankingFeedbackState>("studio_trends_read_feedback", {
          ...principal(gate.data.access), p_contender_id: contenderId,
        }));
      } catch (error) {
        return bad(mapTrendsStoreError(error, "read"));
      }
    },
    async recordFeedback(locationId: string, contenderId: string, input: unknown) {
      const parsed = rankingFeedbackCommandSchema.safeParse(input);
      if (!parsed.success) return bad(invalid);
      if (!isUuid(contenderId)) return bad(notFound);
      const command = parsed.data;
      try {
        const gate = await contextFor(locationId, true);
        if (!gate.ok) return gate;
        const feedback = await deps.db.call<RankingFeedbackReceipt>("studio_trends_record_feedback", {
          ...principal(gate.data.access), p_contender_id: contenderId, p_request_key: command.idempotencyKey,
          p_action: command.action, p_usefulness: command.action === "usefulness" ? command.value : null,
          p_review_version: command.expectedReviewVersion, p_expected_version: command.expectedVersion,
        });
        return good<RankingFeedbackResponse>({ feedback });
      } catch (error) {
        const mapped = mapTrendsStoreError(error, "decide");
        if (mapped.code === "request_key_reused") return bad(failure(409, "request_key_reused", "This request was already used for different feedback."));
        return bad(mapped.code === "conflict" ? failure(409, "conflict", "Feedback or review changed. Reload this link and try again.") : mapped);
      }
    },
  };
}

export type RankingCommands = ReturnType<typeof createRankingCommands>;
