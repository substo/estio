import { z } from "zod";
import type { StudioDb } from "../../db";
import { failure, isUuid, mapTrendsStoreError, type TrendsFailure } from "../inbox-policy";
import type { TrendsInboxAccess } from "../inbox-service";
import { envOptInSource, type TrendsOptInSource } from "../opt-in";
import {
  type RankingEvidenceAccess, type RankingEvidenceObservation, type createRankingPatternScanReader,
} from "./evidence";
import {
  evaluateRankingPatterns, RANKING_PATTERN_THRESHOLDS, type RankingPatternEvaluation, type RankingPatternRules, type RankingPatternSplit,
} from "./patterns";
import { rankingTimestamp as time, rankingTimestampText as timeText } from "./time";

export const rankingPatternSplitSchema = z.object({
  action: z.literal("split"),
  patternId: z.string().regex(/^[0-9a-f]{64}$/),
  contenderId: z.string().refine(isUuid).transform(value => value.toLowerCase()),
  asOf: z.string().max(40).refine(value => time(value) !== null).transform(value => timeText(time(value)!)),
  idempotencyKey: z.string().refine(isUuid).transform(value => value.toLowerCase()),
}).strict();

export type RankingPatternSplitCommand = z.input<typeof rankingPatternSplitSchema>;
export interface RankingPatternSplitReceipt extends RankingPatternSplit {
  idempotencyKey: string;
}

export interface RankingPatternSplitResponse {
  split: RankingPatternSplitReceipt;
}

type SplitHistory = { revision: string; splits: RankingPatternSplit[] };
type Result<T> = { ok: true; data: T } | { ok: false; error: TrendsFailure };
type SplitDependencies = {
  db: Pick<StudioDb, "call">;
  getAccess(locationId: string): Promise<TrendsInboxAccess | null>;
  isImpersonating(): Promise<boolean>;
  scan: ReturnType<typeof createRankingPatternScanReader>;
  deploymentOptIn?: TrendsOptInSource;
  loadRules?: (access: RankingEvidenceAccess, asOf: string) => Promise<RankingPatternRules>;
  now?: () => Date;
};

const HOUR = BigInt(3_600_000_000);
const WINDOW = BigInt(RANKING_PATTERN_THRESHOLDS.windowHours) * HOUR;
const UNAVAILABLE = failure(503, "trends_unavailable", "Trends patterns are unavailable for this Location.");
const CHANGED = failure(409, "conflict", "This pattern changed. Reload Trends and check the latest examples.");
const DISABLED = failure(403, "trends_disabled", "Trends is turned off for this Location.");
const NOT_MEMBER = failure(403, "not_member", "You are not a member of this Location.");
const FORBIDDEN = failure(403, "forbidden", "End impersonation before changing a pattern.");
const INVALID = failure(400, "invalid_request", "Check the pattern details and try again.");
const bad = (error: TrendsFailure) => ({ ok: false as const, error });
const good = <T>(data: T) => ({ ok: true as const, data });

function mapError(error: unknown): TrendsFailure {
  const mapped = mapTrendsStoreError(error, "decide");
  if (mapped.code === "conflict") return CHANGED;
  if (mapped.code === "request_key_reused") {
    return failure(409, "request_key_reused", "This request was already used for a different split.");
  }
  return mapped;
}

const principal = (access: RankingEvidenceAccess) => ({
  p_location_id: access.locationId, p_app: access.app, p_user: access.userId,
});

export function createRankingPatternService(deps: SplitDependencies) {
  const optIn = deps.deploymentOptIn ?? envOptInSource();
  const now = deps.now ?? (() => new Date());
  const loadRules = deps.loadRules ?? (async () => ({}));
  const readHistory = (access: RankingEvidenceAccess, asOf: string) =>
    deps.db.call<SplitHistory>("studio_trends_read_pattern_splits", { ...principal(access), p_as_of: asOf });

  return {
    /** Use the same Location rules and split history for read and command validation. */
    async evaluate(
      access: RankingEvidenceAccess, observations: readonly RankingEvidenceObservation[],
      clocks: { asOf: string; evidenceValidationAt: string },
    ): Promise<Result<RankingPatternEvaluation>> {
      try {
        if (!(await optIn.read(access.app, access.locationId)).enabled) return bad(UNAVAILABLE);
        const [history, rules] = await Promise.all([readHistory(access, clocks.asOf), loadRules(access, clocks.asOf)]);
        if (!(await optIn.read(access.app, access.locationId)).enabled) return bad(UNAVAILABLE);
        return good(evaluateRankingPatterns(observations, { ...rules, ...clocks, access, splits: history.splits }));
      } catch (error) {
        return bad(mapError(error));
      }
    },
    async split(locationId: string, input: unknown): Promise<Result<RankingPatternSplitResponse>> {
      try {
        const parsed = rankingPatternSplitSchema.safeParse(input);
        if (!parsed.success) return bad(INVALID);
        const command = parsed.data;
        const context = await deps.getAccess(locationId);
        if (!context?.member || context.access.locationId !== locationId) return bad(NOT_MEMBER);
        if (await deps.isImpersonating()) return bad(FORBIDDEN);
        if (!context.available) return bad(UNAVAILABLE);
        if (!context.enabled) return bad(DISABLED);
        const { access } = context;
        if (!(await optIn.read(access.app, access.locationId)).enabled) return bad(UNAVAILABLE);
        const args = {
          ...principal(access), p_request_key: command.idempotencyKey, p_pattern_id: command.patternId,
          p_event_as_of: command.asOf, p_contender_id: command.contenderId,
        };
        const findReceipt = () => deps.db.call<RankingPatternSplitReceipt | null>("studio_trends_pattern_split_receipt", args);
        const prior = await findReceipt();
        if (prior) return good({ split: prior });
        const retryOrFail = async (error: TrendsFailure) => {
          if (!(await optIn.read(access.app, access.locationId)).enabled) return bad(UNAVAILABLE);
          const receipt = await findReceipt();
          return receipt ? good({ split: receipt }) : bad(error);
        };

        const asOf = now().toISOString();
        const cutoff = time(asOf)!;
        const eventEnd = time(command.asOf)!;
        if (eventEnd > cutoff || eventEnd <= cutoff - WINDOW) return await retryOrFail(CHANGED);
        const [scan, history, shownHistory, rules, shownRules] = await Promise.all([
          deps.scan(access, asOf), readHistory(access, asOf), readHistory(access, command.asOf),
          loadRules(access, asOf), loadRules(access, command.asOf),
        ]);
        if (!scan.ok) return await retryOrFail(UNAVAILABLE);
        const options = { access, evidenceValidationAt: now().toISOString() };
        const shown = evaluateRankingPatterns(scan.observations, {
          ...shownRules, ...options, asOf: command.asOf, splits: shownHistory.splits,
        }).patterns
          .find(pattern => pattern.id === command.patternId);
        const live = evaluateRankingPatterns(scan.observations, { ...rules, ...options, asOf, splits: history.splits }).patterns
          .find(pattern => pattern.id === command.patternId);
        const livePost = live?.posts.find(post => post.contenderId === command.contenderId);
        if (!shown?.posts.some(post => post.contenderId === command.contenderId) || !live || !livePost
          || time(livePost.publishedAt)! > eventEnd) return await retryOrFail(CHANGED);
        const source = scan.observations.find(row => row.observationId === livePost.observationId);
        if (!source) return await retryOrFail(CHANGED);

        if (!(await optIn.read(access.app, access.locationId)).enabled) return bad(UNAVAILABLE);
        const split = await deps.db.call<RankingPatternSplitReceipt>("studio_trends_split_pattern", {
          ...args,
          p_scan_as_of: scan.proof.asOf, p_revision: history.revision, p_page_size: scan.proof.pageSize, p_pages: scan.proof.pages,
          p_observation_id: source.observationId, p_observed_at: source.observedAt,
          p_evidence_expires_at: time(live.evidenceExpiresAt)! < time(shown.evidenceExpiresAt)!
            ? live.evidenceExpiresAt : shown.evidenceExpiresAt,
        });
        return good({ split });
      } catch (error) {
        return bad(mapError(error));
      }
    },
  };
}
