/**
 * Studio Trends phase 1: access probe harness.
 *
 * An operator runs this on authorized, configured accounts to capture REDACTED field
 * availability at repeated times (plan "Delivery order" step 1). One own, one rival
 * and one inaccessible case per platform. Cases run once per sample; the report holds
 * outcomes, error codes and redacted shapes. It never holds a token, API key, id,
 * username, URL, caption or count. Targets appear only as `hashRef`.
 *
 * Read-only: every platform call goes through the read-only fetch layer. A case that
 * needs a credential which is missing makes no network call. A case the register marks
 * blocked (TikTok rival) makes no network call either.
 */
import { randomBytes } from "node:crypto";
import type { TrendsAccountType, TrendsApp, TrendsOperation, TrendsPlatform, TrendsScope } from "../contract";
import { CAPABILITY_REGISTER, findEvidence } from "../capability-register";
import {
  DEFAULT_META_GRAPH_VERSION, TrendsFetchError, createReadOnlyFetch, type ReadOnlyFetch, type TrendsFetcher,
} from "../http/read-only-fetch";
import { createInstagramClient, firstLinkedInstagramUserId } from "../platforms/instagram";
import { createFacebookClient } from "../platforms/facebook";
import { createTikTokClient } from "../platforms/tiktok";
import { createYoutubeClient } from "../platforms/youtube";
import { countsChanged, fieldPaths, hashRef, redactShape, type CountChanges, type Shape } from "./redact";

export type ProbeCaseKind = "own" | "rival" | "inaccessible";
export type ProbeNeeds = "token" | "apiKey" | null;
export type ProbeOutcome = "ok" | "error" | "blocked_by_policy" | "blocked_no_credential";

export interface ProbeTargets {
  /** Instagram: the connected professional account id. Found through /me/accounts when omitted. */
  igUserId?: string;
  rivalUsername?: string;
  inaccessibleUsername?: string;
  /** Facebook: a public Page id or vanity name. */
  rivalPage?: string;
  inaccessiblePage?: string;
  /** YouTube. */
  rivalVideoIds?: readonly string[];
  inaccessibleVideoIds?: readonly string[];
}

export interface ProbeCredentials { token?: string; apiKey?: string }

export interface ProbeEnv {
  http: ReadOnlyFetch;
  graphVersion: string;
  token?: string;
  apiKey?: string;
}

type Outputs = Record<string, unknown>;

export interface ProbeCase {
  case: ProbeCaseKind;
  operation: TrendsOperation;
  evidenceId: string;
  needs: ProbeNeeds;
  /** "access": the capability should work. "no_access": the target should be refused or empty. */
  expectation: "access" | "no_access";
  /** Register reason when policy blocks this case. No network call is made. */
  blockedByPolicy: string | null;
  /** Name of the target option this case needs, when it was not supplied. */
  missingTarget: string | null;
  run(env: ProbeEnv): Promise<Outputs>;
  count(outputs: Outputs): number | undefined;
}

class ProbeCaseError extends Error {
  constructor(readonly code: string) { super(`Probe case stopped: ${code}.`); this.name = "ProbeCaseError"; }
}

/** Environment variable names per credential. The CLI reads credentials only from these. */
export const PROBE_ENV_VARS = Object.freeze({
  meta_token: "TRENDS_PROBE_META_TOKEN",
  tiktok_token: "TRENDS_PROBE_TIKTOK_TOKEN",
  youtube_api_key: "TRENDS_PROBE_YOUTUBE_API_KEY",
  youtube_token: "TRENDS_PROBE_YOUTUBE_TOKEN",
});

export function credentialEnvVar(platform: TrendsPlatform, needs: Exclude<ProbeNeeds, null>): string {
  if (platform === "instagram" || platform === "facebook") return PROBE_ENV_VARS.meta_token;
  if (platform === "tiktok") return PROBE_ENV_VARS.tiktok_token;
  return needs === "apiKey" ? PROBE_ENV_VARS.youtube_api_key : PROBE_ENV_VARS.youtube_token;
}

const ACCOUNT_TYPE: Record<TrendsPlatform, TrendsAccountType> = {
  instagram: "instagram_professional", facebook: "facebook_page", tiktok: "tiktok_user", youtube: "youtube_channel",
};

function evidenceFor(platform: TrendsPlatform, operation: TrendsOperation, scope: TrendsScope) {
  return findEvidence(CAPABILITY_REGISTER, { platform, accountType: ACCOUNT_TYPE[platform], operation, scope, route: "api_hosted" });
}

function lengthAt(root: unknown, path: readonly string[]): number | undefined {
  let value: unknown = root;
  for (const key of path) {
    if (!value || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return Array.isArray(value) ? value.length : undefined;
}

function makeCase(platform: TrendsPlatform, spec: {
  kind: ProbeCaseKind; operation: TrendsOperation; scope: TrendsScope; needs: ProbeNeeds; expectation?: "access" | "no_access";
  missingTarget?: string | null; blockedByPolicy?: string | null; run?: ProbeCase["run"]; count?: ProbeCase["count"];
}): ProbeCase {
  const entry = evidenceFor(platform, spec.operation, spec.scope);
  return {
    case: spec.kind,
    operation: spec.operation,
    evidenceId: entry?.id ?? `${platform}.unregistered.${spec.scope}.${spec.operation}`,
    needs: spec.needs,
    expectation: spec.expectation ?? "access",
    blockedByPolicy: spec.blockedByPolicy ?? null,
    missingTarget: spec.missingTarget ?? null,
    run: spec.run ?? (async () => { throw new ProbeCaseError("not_runnable"); }),
    count: spec.count ?? (() => undefined),
  };
}

const PROBE_ITEM_LIMIT = 5;

export function buildProbeCases(platform: TrendsPlatform, targets: ProbeTargets = {}): ProbeCase[] {
  if (platform === "instagram") {
    const ig = (env: ProbeEnv) => createInstagramClient({ http: env.http, token: env.token as string, graphVersion: env.graphVersion });
    async function igUser(env: ProbeEnv, out: Outputs): Promise<string> {
      if (targets.igUserId) return targets.igUserId;
      const list = await ig(env).listLinkedInstagramAccounts();
      out.listLinkedInstagramAccounts = list;
      const id = firstLinkedInstagramUserId(list);
      if (!id) throw new ProbeCaseError("no_linked_account");
      return id;
    }
    return [
      makeCase(platform, {
        kind: "own", operation: "account.read_own_media", scope: "own_account", needs: "token",
        count: out => lengthAt(out, ["ownMedia", "data"]),
        async run(env) {
          const out: Outputs = {};
          out.listLinkedInstagramAccounts = await ig(env).listLinkedInstagramAccounts();
          const id = targets.igUserId ?? firstLinkedInstagramUserId(out.listLinkedInstagramAccounts as Record<string, unknown>);
          if (!id) throw new ProbeCaseError("no_linked_account");
          out.ownMedia = await ig(env).ownMedia(id, PROBE_ITEM_LIMIT);
          return out;
        },
      }),
      makeCase(platform, {
        kind: "own", operation: "account.read_own_insights", scope: "own_account", needs: "token",
        count: out => lengthAt(out, ["mediaInsights", "data"]),
        async run(env) {
          const out: Outputs = {};
          const id = await igUser(env, out);
          const media = await ig(env).ownMedia(id, PROBE_ITEM_LIMIT);
          out.ownMedia = media;
          const first = Array.isArray(media.data) ? (media.data[0] as Record<string, unknown> | undefined) : undefined;
          if (!first || typeof first.id !== "string") throw new ProbeCaseError("no_media");
          out.mediaInsights = await ig(env).mediaInsights(first.id);
          return out;
        },
      }),
      makeCase(platform, {
        kind: "rival", operation: "account.discover_public", scope: "rival_public", needs: "token",
        missingTarget: targets.rivalUsername ? null : "rival",
        count: out => lengthAt(out, ["businessDiscovery", "business_discovery", "media", "data"]),
        async run(env) {
          const out: Outputs = {};
          const id = await igUser(env, out);
          out.businessDiscovery = await ig(env).businessDiscovery(id, targets.rivalUsername as string, PROBE_ITEM_LIMIT);
          return out;
        },
      }),
      makeCase(platform, {
        kind: "inaccessible", operation: "account.discover_public", scope: "rival_public", needs: "token", expectation: "no_access",
        missingTarget: targets.inaccessibleUsername ? null : "inaccessible",
        count: out => lengthAt(out, ["businessDiscovery", "business_discovery", "media", "data"]),
        async run(env) {
          const out: Outputs = {};
          const id = await igUser(env, out);
          out.businessDiscovery = await ig(env).businessDiscovery(id, targets.inaccessibleUsername as string, PROBE_ITEM_LIMIT);
          return out;
        },
      }),
    ];
  }

  if (platform === "facebook") {
    const fb = (env: ProbeEnv) => createFacebookClient({ http: env.http, token: env.token as string, graphVersion: env.graphVersion });
    const publicCase = (kind: "rival" | "inaccessible", page: string | undefined): ProbeCase => makeCase(platform, {
      kind, operation: "account.discover_public", scope: "rival_public", needs: "token", expectation: kind === "rival" ? "access" : "no_access",
      missingTarget: page ? null : kind,
      count: out => lengthAt(out, ["publicPage", "posts", "data"]),
      async run(env) { return { publicPage: await fb(env).publicPage(page as string, PROBE_ITEM_LIMIT) }; },
    });
    return [
      makeCase(platform, {
        kind: "own", operation: "account.read_own_media", scope: "own_account", needs: "token",
        count: out => lengthAt(out, ["ownPagePosts", "data"]),
        async run(env) {
          const client = fb(env);
          const pages = await client.listManagedPages();
          const first = pages[0];
          if (!first) throw new ProbeCaseError("no_managed_page");
          return { listManagedPages: { data: pages }, ownPagePosts: await client.ownPagePosts(first.id, PROBE_ITEM_LIMIT) };
        },
      }),
      publicCase("rival", targets.rivalPage),
      publicCase("inaccessible", targets.inaccessiblePage),
    ];
  }

  if (platform === "tiktok") {
    const policyReason = evidenceFor("tiktok", "account.discover_public", "rival_public")?.blockedReason
      ?? "TikTok Display API returns only the authorizing user's data; it has no rival access.";
    return [
      makeCase(platform, {
        kind: "own", operation: "account.read_own_media", scope: "own_account", needs: "token",
        count: out => lengthAt(out, ["listVideos", "data", "videos"]),
        async run(env) {
          const client = createTikTokClient({ http: env.http, token: env.token as string });
          return { userInfo: await client.userInfo(), listVideos: await client.listVideos(undefined, PROBE_ITEM_LIMIT) };
        },
      }),
      makeCase(platform, { kind: "rival", operation: "account.discover_public", scope: "rival_public", needs: null, blockedByPolicy: policyReason }),
      makeCase(platform, { kind: "inaccessible", operation: "account.discover_public", scope: "rival_public", needs: null, expectation: "no_access", blockedByPolicy: policyReason }),
    ];
  }

  const yt = (env: ProbeEnv) => createYoutubeClient({ http: env.http });
  const rivalIds = targets.rivalVideoIds ?? [];
  const publicCase = (kind: "rival" | "inaccessible", operation: TrendsOperation, ids: readonly string[]): ProbeCase => makeCase(platform, {
    kind, operation, scope: "rival_public", needs: "apiKey", expectation: kind === "rival" ? "access" : "no_access",
    missingTarget: ids.length ? null : kind,
    count: out => lengthAt(out, ["videos", "items"]),
    async run(env) { return { videos: await yt(env).videos(ids, { apiKey: env.apiKey as string }) }; },
  });
  return [
    publicCase("rival", "post.read_public_metadata", rivalIds),
    publicCase("rival", "post.read_public_metrics", rivalIds),
    makeCase(platform, {
      kind: "own", operation: "account.read_own_media", scope: "own_account", needs: "token",
      count: out => lengthAt(out, ["videos", "items"]),
      async run(env) {
        const auth = { accessToken: env.token as string } as const;
        const out: Outputs = {};
        const uploads = await yt(env).ownUploads(auth, undefined, PROBE_ITEM_LIMIT);
        out.ownUploads = uploads;
        if (uploads.videoIds.length) out.videos = await yt(env).videos(uploads.videoIds.slice(0, PROBE_ITEM_LIMIT), auth);
        return out;
      },
    }),
    publicCase("inaccessible", "post.read_public_metrics", targets.inaccessibleVideoIds ?? []),
  ];
}

// ---- Report ---------------------------------------------------------------------

export interface ProbeResult {
  sample: number;
  at: string;
  outcome: ProbeOutcome;
  errorCode?: string;
  providerCode?: number | string;
  httpStatus?: number;
  /** Register reason, for blocked_by_policy only. */
  reason?: string;
  /** Redacted shape per step. */
  shape?: Record<string, Shape>;
  itemCount?: number;
  /** Direction of change since the previous sample. Never values. */
  changes?: CountChanges;
}

export type ProbeVerdict =
  | "available_repeatedly" | "available_once" | "inconsistent" | "blocked_by_policy" | "blocked_no_credential" | `blocked:${string}`;

export interface ProbeCaseReport {
  case: ProbeCaseKind;
  operation: TrendsOperation;
  evidenceId: string;
  expectation: "access" | "no_access";
  results: ProbeResult[];
  verdict: ProbeVerdict;
  /** Whether the verdict matches what the case expects. null when the run cannot tell. */
  expectationMet: boolean | null;
}

export interface ProbeReport {
  probeVersion: 1;
  platform: TrendsPlatform;
  app: TrendsApp;
  metaGraphVersion?: string;
  startedAt: string;
  finishedAt: string;
  samples: number;
  /** Target option -> hashRef (list for several ids). */
  targets: Record<string, string | string[]>;
  cases: ProbeCaseReport[];
}

export interface RunProbeOptions {
  platform: TrendsPlatform;
  app: TrendsApp;
  /** 1 to 6. Default 2. */
  samples?: number;
  intervalMs: number;
  targets: ProbeTargets;
  credentials: ProbeCredentials;
  fetcher: TrendsFetcher;
  sleep: (ms: number) => Promise<void>;
  now?: () => Date;
  /** Per-run secret for hashRef. Random when omitted. Never written. */
  salt?: string;
  metaGraphVersion?: string;
}

function signature(shapes: Record<string, Shape> | undefined): string {
  if (!shapes) return "";
  return Object.keys(shapes).sort().map(step => `${step}={${fieldPaths(shapes[step]).join(",")}}`).join(";");
}

const ACCESS_REFUSED_CODES: ReadonlySet<string> = new Set(["not_found", "permission_denied"]);

function isRefusal(result: ProbeResult): boolean {
  if (result.outcome === "blocked_by_policy") return true;
  if (result.outcome === "ok") return result.itemCount === 0;
  if (result.outcome !== "error") return false;
  // A bad credential or a quota says nothing about whether the target is accessible.
  if (result.errorCode === "auth_invalid" || result.errorCode === "rate_limited") return false;
  if (result.errorCode && ACCESS_REFUSED_CODES.has(result.errorCode)) return true;
  // A 4xx other than auth and rate limit is a refusal of this target (for example a personal account).
  return typeof result.httpStatus === "number" && result.httpStatus >= 400 && result.httpStatus < 500 && result.httpStatus !== 401 && result.httpStatus !== 429;
}

export function verdictFor(results: readonly ProbeResult[]): ProbeVerdict {
  if (results.every(r => r.outcome === "blocked_by_policy")) return "blocked_by_policy";
  if (results.every(r => r.outcome === "blocked_no_credential")) return "blocked_no_credential";
  if (results.every(r => r.outcome === "ok")) {
    if (results.length < 2) return "available_once";
    const first = signature(results[0].shape);
    return results.every(r => signature(r.shape) === first) ? "available_repeatedly" : "inconsistent";
  }
  const code = results[0].errorCode;
  if (code && results.every(r => r.outcome === "error" && r.errorCode === code)) return `blocked:${code}`;
  return "inconsistent";
}

function expectationMet(expectation: ProbeCase["expectation"], results: readonly ProbeResult[], verdict: ProbeVerdict): boolean | null {
  // Without a credential or a target the run cannot tell either way.
  if (results.some(r => r.outcome === "blocked_no_credential" || (r.outcome === "error" && r.errorCode === "missing_target"))) return null;
  if (expectation === "access") {
    if (verdict === "available_repeatedly") return results.every(r => r.itemCount === undefined || r.itemCount > 0);
    return verdict === "available_once" ? null : false;
  }
  if (results.every(isRefusal)) return true;
  return results.some(r => r.outcome === "ok" && (r.itemCount ?? 1) > 0) ? false : null;
}

/** Throw when any credential or target string appears in the serialized report. */
export function assertReportClean(report: unknown, secrets: readonly string[]): void {
  const text = JSON.stringify(report);
  for (const secret of secrets) {
    if (typeof secret !== "string" || secret.length === 0) continue;
    // Short strings are checked as whole JSON values: a substring check would match our own keys.
    const leaked = secret.length >= 4 ? text.includes(secret) : text.includes(JSON.stringify(secret));
    if (leaked) throw new Error("Probe report refused: it contains a credential or target value.");
  }
}

function targetSecrets(targets: ProbeTargets): string[] {
  return [
    targets.igUserId, targets.rivalUsername, targets.inaccessibleUsername, targets.rivalPage, targets.inaccessiblePage,
    ...(targets.rivalVideoIds ?? []), ...(targets.inaccessibleVideoIds ?? []),
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
}

function hashedTargets(targets: ProbeTargets, salt: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of ["igUserId", "rivalUsername", "inaccessibleUsername", "rivalPage", "inaccessiblePage"] as const) {
    const value = targets[key];
    if (value) out[key] = hashRef(value, salt);
  }
  for (const key of ["rivalVideoIds", "inaccessibleVideoIds"] as const) {
    const value = targets[key];
    if (value?.length) out[key] = value.map(id => hashRef(id, salt));
  }
  return out;
}

export async function runProbe(options: RunProbeOptions): Promise<ProbeReport> {
  const samples = options.samples ?? 2;
  if (!Number.isInteger(samples) || samples < 1 || samples > 6) throw new RangeError("Probe samples must be a whole number from 1 to 6.");
  if (!Number.isFinite(options.intervalMs) || options.intervalMs < 0 || options.intervalMs > 86_400_000) throw new RangeError("Probe interval must be between 0 and 24 hours.");
  const now = options.now ?? (() => new Date());
  const salt = options.salt ?? randomBytes(16).toString("hex");
  const usesMeta = options.platform === "instagram" || options.platform === "facebook";
  const graphVersion = options.metaGraphVersion ?? DEFAULT_META_GRAPH_VERSION;
  const env: ProbeEnv = {
    http: createReadOnlyFetch({ fetcher: options.fetcher }),
    graphVersion,
    token: options.credentials.token || undefined,
    apiKey: options.credentials.apiKey || undefined,
  };

  const cases = buildProbeCases(options.platform, options.targets);
  const results: ProbeResult[][] = cases.map(() => []);
  const previous: Array<Outputs | null> = cases.map(() => null);
  const startedAt = now().toISOString();

  for (let sample = 1; sample <= samples; sample++) {
    for (let index = 0; index < cases.length; index++) {
      const probeCase = cases[index];
      const base = { sample, at: now().toISOString() };
      if (probeCase.blockedByPolicy !== null) {
        results[index].push({ ...base, outcome: "blocked_by_policy", reason: probeCase.blockedByPolicy });
        continue;
      }
      const credential = probeCase.needs === "token" ? env.token : probeCase.needs === "apiKey" ? env.apiKey : "not needed";
      if (!credential) { results[index].push({ ...base, outcome: "blocked_no_credential" }); continue; }
      if (probeCase.missingTarget !== null) { results[index].push({ ...base, outcome: "error", errorCode: "missing_target" }); continue; }
      try {
        const outputs = await probeCase.run(env);
        const shape: Record<string, Shape> = {};
        for (const [step, value] of Object.entries(outputs)) shape[step] = redactShape(value);
        const itemCount = probeCase.count(outputs);
        const prior = previous[index];
        previous[index] = outputs;
        results[index].push({
          ...base, outcome: "ok", shape, ...(itemCount !== undefined ? { itemCount } : {}),
          ...(prior ? { changes: countsChanged(prior, outputs, salt) } : {}),
        });
      } catch (error) {
        previous[index] = null;
        if (error instanceof TrendsFetchError) {
          results[index].push({
            ...base, outcome: "error", errorCode: error.code,
            ...(error.providerCode !== null ? { providerCode: error.providerCode } : {}),
            ...(error.status !== null ? { httpStatus: error.status } : {}),
          });
        } else if (error instanceof ProbeCaseError) {
          results[index].push({ ...base, outcome: "error", errorCode: error.code });
        } else {
          results[index].push({ ...base, outcome: "error", errorCode: "unexpected" });
        }
      }
    }
    if (sample < samples) await options.sleep(options.intervalMs);
  }

  const report: ProbeReport = {
    probeVersion: 1,
    platform: options.platform,
    app: options.app,
    ...(usesMeta ? { metaGraphVersion: graphVersion } : {}),
    startedAt,
    finishedAt: now().toISOString(),
    samples,
    targets: hashedTargets(options.targets, salt),
    cases: cases.map((probeCase, index) => {
      const verdict = verdictFor(results[index]);
      return {
        case: probeCase.case, operation: probeCase.operation, evidenceId: probeCase.evidenceId, expectation: probeCase.expectation,
        results: results[index], verdict, expectationMet: expectationMet(probeCase.expectation, results[index], verdict),
      };
    }),
  };

  assertReportClean(report, [options.credentials.token ?? "", options.credentials.apiKey ?? "", salt, ...targetSecrets(options.targets)]);
  return report;
}
