/**
 * Studio Trends access probe (operator CLI).
 *
 * Runs read-only official-API calls on authorized, configured accounts and writes a
 * REDACTED report of field availability at repeated times. The report holds no token,
 * id, username, URL, caption or count. Targets appear only as salted hashes.
 *
 *   npx tsx scripts/studio-trends-probe.ts --platform instagram|facebook|tiktok|youtube --app estio|substo
 *     [--samples 2] [--interval-minutes 30]
 *     [--rival NAME | --rival-video ID,ID] [--inaccessible NAME | --inaccessible-video ID]
 *     [--ig-user-id ID] [--graph-version v24.0] [--out PATH] [--dry-run]
 *
 * Credentials come ONLY from these environment variables. They are never accepted as an
 * argument and never printed:
 *   TRENDS_PROBE_META_TOKEN       Instagram and Facebook: a Meta user access token.
 *   TRENDS_PROBE_TIKTOK_TOKEN     TikTok Display API user access token.
 *   TRENDS_PROBE_YOUTUBE_API_KEY  YouTube Data API key (rival and inaccessible cases).
 *   TRENDS_PROBE_YOUTUBE_TOKEN    YouTube OAuth access token (own case).
 *
 * Before an Instagram or Facebook run, confirm the current Graph API version in Meta's
 * changelog. The default is only a starting point; pass --graph-version when it differs.
 *
 * `--dry-run` prints the plan with no network call. Default report path:
 *   documentation/2026-12-18-trends-probes/<platform>-<app>-<timestamp>.json
 *
 * Exit codes: 0 report written (even when cases are blocked), 2 bad arguments.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { parseArgs } from "node:util";
import { TRENDS_APPS, TRENDS_PLATFORMS, type TrendsApp, type TrendsPlatform } from "../lib/studio/trends/contract";
import { DEFAULT_META_GRAPH_VERSION, assertGraphVersion } from "../lib/studio/trends/http/read-only-fetch";
import { buildProbeCases, credentialEnvVar, runProbe, PROBE_ENV_VARS, type ProbeTargets } from "../lib/studio/trends/probes/probe-runner";

const USAGE = `Usage: npx tsx scripts/studio-trends-probe.ts --platform <instagram|facebook|tiktok|youtube> --app <estio|substo>
  [--samples 1-6 (default 2)] [--interval-minutes N (default 30)]
  [--rival NAME | --rival-video ID,ID] [--inaccessible NAME | --inaccessible-video ID]
  [--ig-user-id ID] [--graph-version ${DEFAULT_META_GRAPH_VERSION}] [--out PATH] [--dry-run]
Credentials: set ${Object.values(PROBE_ENV_VARS).join(", ")} in the environment.`;

class UsageError extends Error {}

const REPORT_DIR = "documentation/2026-12-18-trends-probes";
const USERNAME = /^[A-Za-z0-9._]{1,30}$/;
const PAGE_NAME = /^[A-Za-z0-9.\-]{1,80}$/;
const NUMERIC_ID = /^\d{1,30}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

interface Parsed {
  platform: TrendsPlatform;
  app: TrendsApp;
  samples: number;
  intervalMinutes: number;
  targets: ProbeTargets;
  graphVersion: string;
  out: string | null;
  dryRun: boolean;
}

function parse(argv: string[]): Parsed {
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        platform: { type: "string" }, app: { type: "string" }, samples: { type: "string" }, "interval-minutes": { type: "string" },
        rival: { type: "string" }, "rival-video": { type: "string" }, inaccessible: { type: "string" }, "inaccessible-video": { type: "string" },
        "ig-user-id": { type: "string" }, "graph-version": { type: "string" }, out: { type: "string" }, "dry-run": { type: "boolean" },
      },
    }));
  } catch {
    // The parser message can echo an argument, so it is never printed.
    throw new UsageError("Unknown or incomplete option.");
  }
  const text = (key: string): string | undefined => (typeof values[key] === "string" ? (values[key] as string) : undefined);

  const platform = text("platform");
  const app = text("app");
  if (!platform || !(TRENDS_PLATFORMS as readonly string[]).includes(platform)) throw new UsageError("--platform must be instagram, facebook, tiktok or youtube.");
  if (!app || !(TRENDS_APPS as readonly string[]).includes(app)) throw new UsageError("--app must be estio or substo.");
  const samples = text("samples") === undefined ? 2 : Number(text("samples"));
  if (!Number.isInteger(samples) || samples < 1 || samples > 6) throw new UsageError("--samples must be a whole number from 1 to 6.");
  const intervalMinutes = text("interval-minutes") === undefined ? 30 : Number(text("interval-minutes"));
  if (!Number.isFinite(intervalMinutes) || intervalMinutes < 0 || intervalMinutes > 1440) throw new UsageError("--interval-minutes must be from 0 to 1440.");

  const graphVersion = text("graph-version") ?? DEFAULT_META_GRAPH_VERSION;
  try { assertGraphVersion(graphVersion); } catch { throw new UsageError("--graph-version must look like v24.0."); }

  const igUserId = text("ig-user-id");
  if (igUserId !== undefined && !NUMERIC_ID.test(igUserId)) throw new UsageError("--ig-user-id must be a numeric id.");

  const targets: ProbeTargets = { ...(igUserId ? { igUserId } : {}) };
  const rival = text("rival");
  const inaccessible = text("inaccessible");
  const rivalVideo = text("rival-video");
  const inaccessibleVideo = text("inaccessible-video");
  if (platform === "instagram") {
    for (const [name, value] of [["--rival", rival], ["--inaccessible", inaccessible]] as const) if (value !== undefined && !USERNAME.test(value)) throw new UsageError(`${name} must be an Instagram username.`);
    if (rival) targets.rivalUsername = rival;
    if (inaccessible) targets.inaccessibleUsername = inaccessible;
  } else if (platform === "facebook") {
    for (const [name, value] of [["--rival", rival], ["--inaccessible", inaccessible]] as const) if (value !== undefined && !PAGE_NAME.test(value)) throw new UsageError(`${name} must be a Page id or name.`);
    if (rival) targets.rivalPage = rival;
    if (inaccessible) targets.inaccessiblePage = inaccessible;
  } else if (platform === "youtube") {
    const ids = (value: string | undefined): string[] | undefined => {
      if (value === undefined) return undefined;
      const list = value.split(",").map(part => part.trim()).filter(Boolean);
      if (list.length < 1 || list.length > 50 || !list.every(id => VIDEO_ID.test(id))) throw new UsageError("Video ids must be 11-character YouTube ids, separated by commas.");
      return list;
    };
    const rivalIds = ids(rivalVideo);
    const inaccessibleIds = ids(inaccessibleVideo);
    if (rivalIds) targets.rivalVideoIds = rivalIds;
    if (inaccessibleIds) targets.inaccessibleVideoIds = inaccessibleIds;
  }
  const wrongTargetOption =
    (platform === "youtube" ? rival !== undefined || inaccessible !== undefined : rivalVideo !== undefined || inaccessibleVideo !== undefined) ||
    (platform === "tiktok" && (rival !== undefined || inaccessible !== undefined || igUserId !== undefined)) ||
    (platform !== "instagram" && igUserId !== undefined);
  if (wrongTargetOption) throw new UsageError("An option does not apply to this platform.");

  return { platform: platform as TrendsPlatform, app: app as TrendsApp, samples, intervalMinutes, targets, graphVersion, out: text("out") ?? null, dryRun: values["dry-run"] === true };
}

const repoRoot = resolve(typeof __dirname === "string" ? __dirname : process.cwd(), "..");
const isSet = (name: string): boolean => (process.env[name] ?? "") !== "";

function defaultOut(platform: string, app: string, now: Date): string {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
  return resolve(repoRoot, REPORT_DIR, `${platform}-${app}-${stamp}.json`);
}

function printPlan(args: Parsed): void {
  const usesMeta = args.platform === "instagram" || args.platform === "facebook";
  console.log(`Probe plan: platform=${args.platform} app=${args.app} samples=${args.samples} interval=${args.intervalMinutes}m${usesMeta ? ` graph=${args.graphVersion}` : ""}`);
  console.log("No network call is made in a dry run.");
  for (const probeCase of buildProbeCases(args.platform, args.targets)) {
    const need = probeCase.needs === null ? "no credential needed" : `${credentialEnvVar(args.platform, probeCase.needs)}: ${isSet(credentialEnvVar(args.platform, probeCase.needs)) ? "set" : "missing"}`;
    const note = probeCase.blockedByPolicy !== null ? "blocked by policy, no call" : probeCase.missingTarget !== null ? `target missing (--${probeCase.missingTarget}${args.platform === "youtube" ? "-video" : ""}), no call` : "will run";
    console.log(`- ${probeCase.case.padEnd(12)} ${probeCase.operation.padEnd(28)} ${probeCase.evidenceId}`);
    console.log(`    ${need}; ${note}; expects ${probeCase.expectation}`);
  }
}

async function main(): Promise<number> {
  let args: Parsed;
  try { args = parse(process.argv.slice(2)); } catch (error) {
    console.error(error instanceof UsageError ? error.message : "Invalid arguments.");
    console.error(USAGE);
    return 2;
  }

  if (args.dryRun) { printPlan(args); return 0; }

  const credentials = {
    token: process.env[args.platform === "tiktok" ? PROBE_ENV_VARS.tiktok_token : args.platform === "youtube" ? PROBE_ENV_VARS.youtube_token : PROBE_ENV_VARS.meta_token] || undefined,
    apiKey: args.platform === "youtube" ? process.env[PROBE_ENV_VARS.youtube_api_key] || undefined : undefined,
  };
  if (args.platform === "instagram" || args.platform === "facebook") {
    console.log(`Graph API version ${args.graphVersion}. Confirm it is current in Meta's changelog before relying on this run.`);
  }

  const report = await runProbe({
    platform: args.platform, app: args.app, samples: args.samples, intervalMs: Math.round(args.intervalMinutes * 60_000),
    targets: args.targets, credentials, metaGraphVersion: args.graphVersion,
    fetcher: (input, init) => fetch(input, init),
    sleep: ms => new Promise(done => setTimeout(done, ms)),
  });

  const out = args.out ? (isAbsolute(args.out) ? args.out : resolve(process.cwd(), args.out)) : defaultOut(args.platform, args.app, new Date());
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o644 });

  for (const probeCase of report.cases) {
    const ok = probeCase.results.filter(result => result.outcome === "ok").length;
    const met = probeCase.expectationMet === null ? "unclear" : probeCase.expectationMet ? "as expected" : "not as expected";
    console.log(`${probeCase.case.padEnd(12)} ${probeCase.operation.padEnd(28)} ${probeCase.verdict.padEnd(24)} ${ok}/${report.samples} ok, ${met}`);
  }
  console.log(`Report written: ${out}`);
  return 0;
}

main().then(code => { process.exitCode = code; }, () => {
  // Never print the error: it could carry request details.
  console.error("The probe stopped before the report was written.");
  process.exitCode = 1;
});
