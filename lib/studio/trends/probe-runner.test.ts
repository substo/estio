import assert from "node:assert/strict";
import test from "node:test";
import { CAPABILITY_REGISTER } from "./capability-register";
import { assertReportClean, buildProbeCases, credentialEnvVar, runProbe, type ProbeReport, type RunProbeOptions } from "./probes/probe-runner";
import {
  FB_INACCESSIBLE_PAGE, FIXTURE_SECRET_NUMBERS, FIXTURE_SECRET_STRINGS, IG_USER_ID, INACCESSIBLE_USERNAME, META_TOKEN, RIVAL_USERNAME, TIKTOK_TOKEN, YT_API_KEY, YT_TOKEN,
  YT_VIDEO_A, YT_VIDEO_B, YT_VIDEO_GONE, defaultRouter, instagramOwnMedia, jsonResponse, metaError, recordingFetcher, youtubeError,
  type FakeHandler,
} from "./fixtures/platform-responses";

const CLOCK = () => new Date("2026-12-18T12:00:00.000Z");
const SALT = "unit-test-salt";

function options(overrides: Partial<RunProbeOptions> & Pick<RunProbeOptions, "platform">, handler?: FakeHandler) {
  const fake = recordingFetcher(handler);
  const sleeps: number[] = [];
  const opts: RunProbeOptions = {
    app: "estio", samples: 2, intervalMs: 1_800_000, targets: {}, credentials: {}, fetcher: fake.fetcher,
    sleep: async ms => { sleeps.push(ms); }, now: CLOCK, salt: SALT, ...overrides,
  };
  return { opts, fake, sleeps };
}

const INSTAGRAM_TARGETS = { rivalUsername: RIVAL_USERNAME, inaccessibleUsername: INACCESSIBLE_USERNAME };

const byCase = (report: ProbeReport, kind: string, operation?: string) =>
  report.cases.find(c => c.case === kind && (!operation || c.operation === operation))!;

test("two samples: sleep is called once with the interval, every case runs once per sample", async () => {
  const { opts, fake, sleeps } = options({ platform: "instagram", targets: INSTAGRAM_TARGETS, credentials: { token: META_TOKEN } });
  const report = await runProbe(opts);
  assert.deepEqual(sleeps, [1_800_000]);
  assert.equal(report.samples, 2);
  assert.equal(report.probeVersion, 1);
  assert.equal(report.platform, "instagram");
  assert.equal(report.app, "estio");
  assert.equal(report.metaGraphVersion, "v24.0");
  assert.equal(report.startedAt, "2026-12-18T12:00:00.000Z");
  assert.equal(report.cases.length, 4);
  for (const c of report.cases) {
    assert.equal(c.results.length, 2);
    assert.deepEqual(c.results.map(r => r.sample), [1, 2]);
    assert.deepEqual(c.results.map(r => r.outcome), ["ok", "ok"]);
  }
  assert.ok(fake.calls.length > 0);
  for (const call of fake.calls) assert.equal(call.method, "GET");
});

test("repeated identical responses give available_repeatedly with the register evidence id", async () => {
  const { opts } = options({ platform: "instagram", targets: INSTAGRAM_TARGETS, credentials: { token: META_TOKEN } });
  const report = await runProbe(opts);
  const own = byCase(report, "own", "account.read_own_media");
  assert.equal(own.verdict, "available_repeatedly");
  assert.equal(own.expectationMet, true);
  assert.equal(own.evidenceId, "instagram.instagram_professional.own_account.account.read_own_media.api_hosted");
  assert.ok(CAPABILITY_REGISTER.some(e => e.id === own.evidenceId));
  assert.equal(byCase(report, "own", "account.read_own_insights").verdict, "available_repeatedly");
  assert.equal(byCase(report, "rival").evidenceId, "instagram.instagram_professional.rival_public.account.discover_public.api_hosted");
  assert.deepEqual(Object.keys(own.results[0].shape ?? {}).sort(), ["listLinkedInstagramAccounts", "ownMedia"]);
  assert.equal(own.results[0].itemCount, 3);
});

test("counts change detection: second sample reports directions only", async () => {
  let round = 0;
  const handler: FakeHandler = call => {
    if (/\/media$/.test(call.parsed.pathname)) {
      round += 1;
      const body = structuredClone(instagramOwnMedia);
      // Calls per sample: own media, own insights. Call 3 is the own media case in sample 2.
      if (round === 3) {
        const [first, second] = body.data as unknown as Array<Record<string, number>>;
        first.like_count += 40;
        second.like_count -= 2;
        delete second.comments_count;
      }
      return jsonResponse(body);
    }
    return defaultRouter(call);
  };
  const { opts } = options({ platform: "instagram", targets: INSTAGRAM_TARGETS, credentials: { token: META_TOKEN } }, handler);
  const report = await runProbe(opts);
  const own = byCase(report, "own", "account.read_own_media");
  assert.equal(own.results[0].changes, undefined);
  const changes = own.results[1].changes ?? {};
  const values = Object.values(changes).flatMap(item => Object.values(item));
  assert.ok(values.includes("increased") && values.includes("decreased") && values.includes("same") && values.includes("disappeared"));
  assert.ok(values.every(v => ["increased", "decreased", "same", "appeared", "disappeared"].includes(v)));
  assert.ok(!JSON.stringify(changes).includes("4361"));
});

test("a field set that changes between samples is inconsistent, not repeated availability", async () => {
  let round = 0;
  const handler: FakeHandler = call => {
    if (/\/media$/.test(call.parsed.pathname) && ++round === 3) {
      const body = structuredClone(instagramOwnMedia);
      for (const item of body.data) delete (item as Record<string, unknown>).caption;
      return jsonResponse(body);
    }
    return defaultRouter(call);
  };
  const { opts } = options({ platform: "instagram", targets: INSTAGRAM_TARGETS, credentials: { token: META_TOKEN } }, handler);
  const report = await runProbe(opts);
  assert.equal(byCase(report, "own", "account.read_own_media").verdict, "inconsistent");
});

test("a 403 on every sample gives blocked:permission_denied with the provider code", async () => {
  const { opts } = options({ platform: "facebook", targets: { rivalPage: "rival.demo", inaccessiblePage: FB_INACCESSIBLE_PAGE }, credentials: { token: META_TOKEN } },
    call => (call.parsed.searchParams.get("fields")?.includes("followers_count,posts") ? jsonResponse(metaError(10), 403) : defaultRouter(call)));
  const report = await runProbe(opts);
  const rival = byCase(report, "rival");
  assert.equal(rival.verdict, "blocked:permission_denied");
  assert.deepEqual(rival.results.map(r => [r.outcome, r.errorCode, r.providerCode, r.httpStatus]), [["error", "permission_denied", 10, 403], ["error", "permission_denied", 10, 403]]);
  assert.equal(rival.expectationMet, false);
  assert.equal(byCase(report, "inaccessible").expectationMet, true, "a refused inaccessible target is the expected result");
  assert.equal(byCase(report, "own").verdict, "available_repeatedly");
});

test("mixed outcomes across samples are inconsistent", async () => {
  let n = 0;
  const { opts } = options({ platform: "tiktok", credentials: { token: TIKTOK_TOKEN } },
    call => (call.parsed.pathname === "/v2/video/list/" && ++n === 2 ? jsonResponse({ error: { code: 429 } }, 429) : defaultRouter(call)));
  const report = await runProbe(opts);
  assert.equal(byCase(report, "own").verdict, "inconsistent");
});

test("a missing credential makes no network call and every case is blocked_no_credential", async () => {
  for (const platform of ["instagram", "facebook"] as const) {
    const { opts, fake } = options({ platform, targets: { ...INSTAGRAM_TARGETS, rivalPage: "rival.demo", inaccessiblePage: FB_INACCESSIBLE_PAGE }, credentials: {} });
    const report = await runProbe(opts);
    assert.equal(fake.calls.length, 0, platform);
    for (const c of report.cases) {
      assert.equal(c.verdict, "blocked_no_credential");
      assert.ok(c.results.every(r => r.outcome === "blocked_no_credential"));
    }
  }
  const empty = options({ platform: "instagram", targets: INSTAGRAM_TARGETS, credentials: { token: "" } });
  await runProbe(empty.opts);
  assert.equal(empty.fake.calls.length, 0);
});

test("YouTube: rival cases need the API key, own needs the token, per case", async () => {
  const { opts, fake } = options({ platform: "youtube", targets: { rivalVideoIds: [YT_VIDEO_A, YT_VIDEO_B], inaccessibleVideoIds: [YT_VIDEO_GONE] }, credentials: { apiKey: YT_API_KEY } },
    call => (call.parsed.searchParams.get("id") === YT_VIDEO_GONE ? jsonResponse({ items: [] }) : defaultRouter(call)));
  const report = await runProbe(opts);
  assert.equal(byCase(report, "own").verdict, "blocked_no_credential");
  assert.equal(byCase(report, "rival", "post.read_public_metrics").verdict, "available_repeatedly");
  assert.equal(byCase(report, "rival", "post.read_public_metadata").verdict, "available_repeatedly");
  const gone = byCase(report, "inaccessible");
  assert.equal(gone.results[0].itemCount, 0);
  assert.equal(gone.expectationMet, true);
  assert.ok(fake.calls.every(call => call.parsed.searchParams.get("key") === YT_API_KEY && !call.headers.authorization));
});

test("YouTube own case uses the token and checks statistics for the uploads", async () => {
  const { opts, fake } = options({ platform: "youtube", credentials: { token: YT_TOKEN }, targets: {} });
  const report = await runProbe(opts);
  const own = byCase(report, "own");
  assert.equal(own.verdict, "available_repeatedly");
  assert.deepEqual(Object.keys(own.results[0].shape ?? {}).sort(), ["ownUploads", "videos"]);
  assert.ok(fake.calls.every(call => call.headers.authorization === `Bearer ${YT_TOKEN}`));
  assert.equal(byCase(report, "rival", "post.read_public_metrics").verdict, "blocked_no_credential");
});

test("YouTube quota exhaustion is reported as blocked:rate_limited", async () => {
  const { opts } = options({ platform: "youtube", targets: { rivalVideoIds: [YT_VIDEO_A], inaccessibleVideoIds: [YT_VIDEO_GONE] }, credentials: { apiKey: YT_API_KEY } },
    () => jsonResponse(youtubeError(403, "quotaExceeded"), 403));
  const report = await runProbe(opts);
  const rival = byCase(report, "rival", "post.read_public_metrics");
  assert.equal(rival.verdict, "blocked:rate_limited");
  assert.equal(rival.results[0].providerCode, "quotaExceeded");
  assert.equal(byCase(report, "inaccessible").expectationMet, null, "a rate limit does not prove access is refused");
});

test("TikTok rival and inaccessible make no network call and record the register reason", async () => {
  const { opts, fake } = options({ platform: "tiktok", credentials: { token: TIKTOK_TOKEN } });
  const report = await runProbe(opts);
  const reason = CAPABILITY_REGISTER.find(e => e.id === "tiktok.tiktok_user.rival_public.account.discover_public.api_hosted")?.blockedReason;
  assert.ok(reason);
  for (const kind of ["rival", "inaccessible"]) {
    const c = byCase(report, kind);
    assert.equal(c.verdict, "blocked_by_policy");
    assert.ok(c.results.every(r => r.outcome === "blocked_by_policy" && r.reason === reason));
  }
  assert.equal(byCase(report, "inaccessible").expectationMet, true);
  // The only calls are the own case: user info and the video list, twice each.
  assert.equal(fake.calls.length, 4);
  assert.deepEqual([...new Set(fake.calls.map(call => call.parsed.pathname))].sort(), ["/v2/user/info/", "/v2/video/list/"]);
  // With no credential at all the rival case stays blocked_by_policy and calls nothing.
  const none = options({ platform: "tiktok" });
  const bare = await runProbe(none.opts);
  assert.equal(none.fake.calls.length, 0);
  assert.equal(byCase(bare, "own").verdict, "blocked_no_credential");
  assert.equal(byCase(bare, "rival").verdict, "blocked_by_policy");
});

test("a case without its target is a missing_target error with no call; one sample is available_once", async () => {
  const { opts, fake } = options({ platform: "instagram", samples: 1, credentials: { token: META_TOKEN } });
  const report = await runProbe(opts);
  assert.equal(byCase(report, "rival").verdict, "blocked:missing_target");
  assert.equal(byCase(report, "own", "account.read_own_media").verdict, "available_once");
  assert.ok(fake.calls.every(call => !call.parsed.searchParams.get("fields")?.startsWith("business_discovery")));
});

test("report holds no credential, target, id, URL, caption or count value (full scan)", async () => {
  const targets = { igUserId: IG_USER_ID, ...INSTAGRAM_TARGETS };
  const { opts } = options({ platform: "instagram", targets, credentials: { token: META_TOKEN } });
  const report = await runProbe(opts);
  const text = JSON.stringify(report);
  for (const secret of [META_TOKEN, SALT, IG_USER_ID, RIVAL_USERNAME, INACCESSIBLE_USERNAME, ...FIXTURE_SECRET_STRINGS]) assert.ok(!text.includes(secret), `leaked ${secret}`);
  for (const n of FIXTURE_SECRET_NUMBERS) assert.ok(!text.includes(String(n)), `leaked ${n}`);
  assert.ok(!/https?:/.test(text));
  assert.match(String(report.targets.rivalUsername), /^[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(report.targets).sort(), ["igUserId", "inaccessibleUsername", "rivalUsername"]);
});

test("target hashes are stable for one salt and differ across salts", async () => {
  const run = async (salt: string) =>
    (await runProbe(options({ platform: "instagram", samples: 1, targets: INSTAGRAM_TARGETS, credentials: { token: META_TOKEN }, salt }).opts)).targets;
  const one = await run("a-salt");
  assert.deepEqual(await run("a-salt"), one);
  assert.notDeepEqual(await run("another-salt"), one);
});

test("the report self-check throws when a secret would leak", () => {
  assert.throws(() => assertReportClean({ cases: [{ note: `value ${YT_API_KEY} here` }] }, [YT_API_KEY]), /refused/);
  assert.throws(() => assertReportClean({ a: "zz" }, ["zz"]), /refused/, "short secrets are matched as whole values");
});

test("the self-check passes a clean report and ignores empty secrets", () => {
  assert.doesNotThrow(() => assertReportClean({ a: "own", b: "zzz-not-it" }, ["", "zz"]));
  assert.doesNotThrow(() => assertReportClean({ cases: [] }, [META_TOKEN]));
});

test("runProbe refuses to return when a target would appear in the report", async () => {
  // A target that equals a value the report always contains makes the leak check fire.
  const { opts } = options({ platform: "tiktok", credentials: { token: TIKTOK_TOKEN }, targets: { rivalUsername: "blocked_by_policy" } });
  await assert.rejects(runProbe(opts), /refused/);
});

test("sample and interval limits", async () => {
  for (const samples of [0, 7, 1.5]) await assert.rejects(runProbe(options({ platform: "tiktok", samples }).opts), RangeError);
  await assert.rejects(runProbe(options({ platform: "tiktok", intervalMs: -1 }).opts), RangeError);
  const six = options({ platform: "tiktok", samples: 6, intervalMs: 0, credentials: { token: TIKTOK_TOKEN } });
  const report = await runProbe(six.opts);
  assert.equal(report.samples, 6);
  assert.equal(six.sleeps.length, 5);
  const defaults = options({ platform: "tiktok", credentials: { token: TIKTOK_TOKEN } });
  delete (defaults.opts as { samples?: number }).samples;
  assert.equal((await runProbe(defaults.opts)).samples, 2);
});

test("probe plans: evidence ids exist in the register and credential env var names are fixed", () => {
  for (const platform of ["instagram", "facebook", "tiktok", "youtube"] as const) {
    const cases = buildProbeCases(platform, {});
    assert.ok(cases.length >= 3);
    for (const c of cases) assert.ok(CAPABILITY_REGISTER.some(e => e.id === c.evidenceId && e.operation === c.operation), `${platform} ${c.case} ${c.evidenceId}`);
    assert.deepEqual([...new Set(cases.map(c => c.case))].sort(), ["inaccessible", "own", "rival"]);
  }
  assert.equal(credentialEnvVar("instagram", "token"), "TRENDS_PROBE_META_TOKEN");
  assert.equal(credentialEnvVar("facebook", "token"), "TRENDS_PROBE_META_TOKEN");
  assert.equal(credentialEnvVar("tiktok", "token"), "TRENDS_PROBE_TIKTOK_TOKEN");
  assert.equal(credentialEnvVar("youtube", "apiKey"), "TRENDS_PROBE_YOUTUBE_API_KEY");
  assert.equal(credentialEnvVar("youtube", "token"), "TRENDS_PROBE_YOUTUBE_TOKEN");
});

test("unexpected failures are reported by code only, never by message", async () => {
  const { opts } = options({ platform: "tiktok", credentials: { token: TIKTOK_TOKEN } }, () => { throw new Error(`boom ${TIKTOK_TOKEN}`); });
  const report = await runProbe(opts);
  assert.equal(byCase(report, "own").verdict, "blocked:unavailable");
  assert.ok(!JSON.stringify(report).includes(TIKTOK_TOKEN));
});
