/**
 * Studio Trends phase 3: call budgets and per-adapter call costs. Pure TypeScript.
 *
 * Who owns what (do not duplicate across the line):
 * | Rule | Owner |
 * | --- | --- |
 * | Reserving calls per claim, the daily keys `monitor:<id>`, `connection:<id>`, `location:<provider>`, settling and refunds | SQL (`claim_due_monitors`, `commit_page`, `fail_run`) |
 * | Idle backoff `cadence x 2^min(idle_streak,4)`, failure backoff, budget hold to the next UTC midnight | SQL |
 * | The numbers passed as `p_caps`, and what one adapter run costs | this module |
 * | The per-monitor `daily_call_budget` (1..10000, default 100) | the monitor row; set through `studio_trends_monitor_save` |
 *
 * Unit: one provider HTTP request is one unit. For YouTube every request this phase makes (`videos.list`,
 * `playlistItems.list`, `channels.list`) costs 1 quota unit, so units equal calls; `search.list` (100 units) is never used.
 * Meta and TikTok count requests. The numbers below are Studio's own conservative defaults, not the providers' limits.
 */
import type { TrendsPlatform, TrendsScope } from "../contract";
import type { MonitorMode } from "./types";

export type BudgetProvider = "google" | "meta" | "tiktok";

/** The SQL `studio_trends_provider_of` mapping: YouTube is `google`, Instagram and Facebook are `meta`. */
export function budgetProviderOf(platform: TrendsPlatform): BudgetProvider {
  return platform === "youtube" ? "google" : platform === "tiktok" ? "tiktok" : "meta";
}

/** Owner-only Instagram Insights are read for at most this many media per run (one call per media). */
export const INSIGHTS_MEDIA_PER_RUN = 3;

interface RunCost { discover: number; observe: number }

/**
 * Worst-case provider calls of one adapter run, from the adapters' own call plans:
 * - Instagram own: one `media` call (+ up to `INSIGHTS_MEDIA_PER_RUN` insights calls when an insights grant is used).
 * - Instagram rival: one Business Discovery call.
 * - Facebook own: `me/accounts` (the Page token) + one `posts` call. Rival: one public Page call.
 * - TikTok own: one `video/list` (discover) or one `video/query` (observe).
 * - YouTube own: `channels` + `playlistItems` + `videos` (discover), one `videos` (observe).
 * - YouTube public: `playlistItems` + `videos` for metadata + `videos` for metrics, with notified ids batched into metadata (discover, 3 at most); one `videos` for metrics (observe).
 */
export const ADAPTER_CALL_COST: Readonly<Record<TrendsPlatform, Readonly<Record<TrendsScope, RunCost>>>> = Object.freeze({
  instagram: { own_account: { discover: 1, observe: 1 }, rival_public: { discover: 1, observe: 1 } },
  facebook: { own_account: { discover: 2, observe: 2 }, rival_public: { discover: 1, observe: 1 } },
  tiktok: { own_account: { discover: 1, observe: 1 }, rival_public: { discover: 0, observe: 0 } },
  youtube: { own_account: { discover: 3, observe: 1 }, rival_public: { discover: 3, observe: 1 } },
});

export interface CostOptions {
  /** Instagram own monitors with an insights grant. */
  withInsights?: boolean;
}

/** Worst-case calls for one run. A TikTok rival monitor costs 0: it is refused before any call. */
export function estimateRunCalls(platform: TrendsPlatform, scope: TrendsScope, mode: MonitorMode, options: CostOptions = {}): number {
  const base = ADAPTER_CALL_COST[platform][scope][mode];
  return base + (options.withInsights && platform === "instagram" && scope === "own_account" ? INSIGHTS_MEDIA_PER_RUN : 0);
}

/** The largest worst-case run of any adapter. SQL uses this ceiling and reserves the actual adapter cost. */
export const MAX_CALLS_PER_RUN: number = Math.max(
  ...Object.values(ADAPTER_CALL_COST).flatMap(byScope => Object.values(byScope).flatMap(c => [c.discover, c.observe])),
  ADAPTER_CALL_COST.instagram.own_account.discover + INSIGHTS_MEDIA_PER_RUN,
);

/** Calls per day a monitor of this shape would spend at most: discover runs at its cadence plus `observeRunsPerDay`. */
export function estimateDailyCalls(
  platform: TrendsPlatform, scope: TrendsScope, cadenceMinutes: number, options: CostOptions & { observeRunsPerDay?: number } = {},
): number {
  const cadence = Math.min(1440, Math.max(60, Math.floor(cadenceMinutes)));
  const discoverRuns = Math.floor(1440 / cadence);
  const observeRuns = Math.max(0, Math.floor(options.observeRunsPerDay ?? 8));
  return discoverRuns * estimateRunCalls(platform, scope, "discover", options) + observeRuns * estimateRunCalls(platform, scope, "observe", options);
}

/** Ids one observe call can read. Instagram and Facebook have no read-by-id for another account: they re-read the newest page. */
export const OBSERVE_BATCH_SIZE: Readonly<Record<TrendsPlatform, number>> = Object.freeze({ youtube: 50, tiktok: 20, instagram: 50, facebook: 50 });

/** `selectDueIds` options for a platform: one batch per run. */
export function dueSelectionFor(platform: TrendsPlatform): { batchSize: number; maxCalls: number } {
  return { batchSize: OBSERVE_BATCH_SIZE[platform], maxCalls: 1 };
}

// ---- Claim caps -------------------------------------------------------------------------------------------------------

/** Default daily calls per connection, across every Location that uses it (Meta allows a few hundred calls per hour per user). */
export const DEFAULT_CONNECTION_DAILY_CAP = 1000;
/** Default daily calls per Location and provider. */
export const DEFAULT_LOCATION_DAILY_CAPS: Readonly<Record<BudgetProvider, number>> = Object.freeze({ google: 2000, meta: 2000, tiktok: 1000 });
/** Trends' shared budget for both apps on one YouTube project. It resets at Pacific midnight. */
export const DEFAULT_YOUTUBE_PROJECT_DAILY_CAP = 8000;
/** Extra per-app caps across all Locations, under `global:<app>:<provider>`. */
export const DEFAULT_APP_DAILY_CAPS: Readonly<Record<BudgetProvider, number>> = Object.freeze({ google: 8000, meta: 10_000, tiktok: 5000 });
/** The minimum budget covers discovery without optional Instagram Insights. */
export function minimumDailyCallBudget(platform: TrendsPlatform, scope: TrendsScope): number {
  return Math.max(1, estimateRunCalls(platform, scope, "discover"));
}
/** Default `daily_call_budget` of a new monitor (SQL default). */
export const DEFAULT_MONITOR_DAILY_BUDGET = 100;

/** The exact `p_caps` JSON `studio_trends_claim_due_monitors` reads. A provider left out has a zero cap in SQL. */
export interface ClaimCaps {
  callsPerRun: number;
  connectionDaily: number;
  locationDaily: Partial<Record<BudgetProvider, number>>;
  /** Per provider, over every Location of the app. A provider left out has a zero cap in SQL. */
  appDaily: Partial<Record<BudgetProvider, number>>;
  youtubeProjectDaily: number;
}

export interface ClaimCapsOptions {
  callsPerRun?: number;
  connectionDaily?: number;
  /** A number sets the cap; `false` leaves the provider out (SQL then skips every monitor of that provider). Omitted = the default. */
  locationDaily?: Partial<Record<BudgetProvider, number | false>>;
  /** Same rule as `locationDaily`, for the app-wide daily cap of each provider. */
  appDaily?: Partial<Record<BudgetProvider, number | false>>;
  youtubeProjectDaily?: number;
}

const isCap = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 2_000_000_000;

/**
 * Build `p_caps`. Throws `RangeError` for a value SQL would refuse (`callsPerRun` 1..50, caps whole non-negative numbers).
 * With no options it returns the documented defaults. To stop one connector, pass `locationDaily: { meta: false }`.
 */
export function buildClaimCaps(options: ClaimCapsOptions = {}): ClaimCaps {
  const callsPerRun = options.callsPerRun ?? MAX_CALLS_PER_RUN;
  if (!Number.isInteger(callsPerRun) || callsPerRun < 1 || callsPerRun > 50) throw new RangeError("callsPerRun must be a whole number from 1 to 50.");
  const connectionDaily = options.connectionDaily ?? DEFAULT_CONNECTION_DAILY_CAP;
  if (!isCap(connectionDaily)) throw new RangeError("connectionDaily must be a whole number of calls.");
  const locationDaily: ClaimCaps["locationDaily"] = {};
  for (const provider of ["google", "meta", "tiktok"] as const) {
    const given = options.locationDaily?.[provider];
    if (given === false) continue;
    const value = given ?? DEFAULT_LOCATION_DAILY_CAPS[provider];
    if (!isCap(value)) throw new RangeError("A Location cap must be a whole number of calls.");
    locationDaily[provider] = value;
  }
  const appDaily: ClaimCaps["appDaily"] = {};
  for (const provider of ["google", "meta", "tiktok"] as const) {
    const given = options.appDaily?.[provider];
    if (given === false) continue;
    const value = given ?? DEFAULT_APP_DAILY_CAPS[provider];
    if (!isCap(value)) throw new RangeError("An app cap must be a whole number of calls.");
    appDaily[provider] = value;
  }
  const youtubeProjectDaily = options.youtubeProjectDaily ?? DEFAULT_YOUTUBE_PROJECT_DAILY_CAP;
  if (!isCap(youtubeProjectDaily)) throw new RangeError("The YouTube project cap must be a whole number of units.");
  return { callsPerRun, connectionDaily, locationDaily, appDaily, youtubeProjectDaily };
}

/** Providers named in `STUDIO_TRENDS_STOPPED_PROVIDERS`. */
export function parseStoppedProviders(raw = ""): BudgetProvider[] {
  return [...new Set(raw.split(",").map(p => p.trim().toLowerCase()).filter((p): p is BudgetProvider => p === "google" || p === "meta" || p === "tiktok"))];
}
