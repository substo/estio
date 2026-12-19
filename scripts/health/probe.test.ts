import test from "node:test";
import assert from "node:assert/strict";
import { advance, issues, minute, report } from "../../lib/platform-health/report";
import { problems, dispatch, initial } from "./alerts";
import { brief, describe, summarize, withBrief } from "./brief";
import { sample, now } from "./fixture";
import { checkSites } from "./probe";
import { forward } from "./t3";

const estio = "https://estio.co/api/health";
const substo = "https://substo.com/";
const ok = () => Response.json({ status: "ok" });
const home = () => new Response("<html>", { headers: { "content-type": "text/html; charset=utf-8" } });
const unavailable = () => new Response("sensitive details", { status: 503 });
type Reply = () => Response;

async function simulate(a: Reply[], b: Reply[], timeout = 6000) {
  const calls: { url: string; options?: RequestInit }[] = [];
  const delays: number[] = [];
  const result = await checkSites(
    timeout,
    async (url, options) => {
      calls.push({ url: String(url), options });
      const reply = (String(url) === estio ? a : b).shift();
      if (!reply) throw Error("Unexpected request");
      return reply();
    },
    async (ms) => { delays.push(ms); },
  );
  assert.equal(a.length + b.length, 0);
  assert.deepEqual(calls.slice(0, 2).map((c) => c.url), [estio, substo]);
  assert.ok(calls.every((c) => [estio, substo].includes(c.url)));
  assert.ok(calls.every((c) => c.options?.cache === "no-store" && c.options.redirect === "manual"));
  assert.ok(calls.every((c) => c.options?.signal instanceof AbortSignal));
  assert.equal(new Set(calls.map((c) => c.options?.signal)).size, calls.length);
  assert.deepEqual(delays, Array(calls.length - 2).fill(5000));
  return { ...result, urls: calls.map((c) => c.url) };
}

test("healthy checks make one parallel request per site with no delay", async () => {
  const sites = await simulate([ok], [home]);
  assert.deepEqual(sites, { estio: true, substo: true, failures: {}, urls: [estio, substo] });
});

test("only the failed site retries and a successful retry creates no alert, recovery or T3 turn", async () => {
  const sites = await simulate([ok], [unavailable, home]);
  assert.deepEqual(sites.urls, [estio, substo, substo]);
  const s = { ...sample(), estio: sites.estio, substo: sites.substo };
  const keys = issues(s, null, false, false);
  assert.deepEqual(keys, []);
  const r = advance(null, s, keys, sites.failures);
  assert.deepEqual(r.events, []);
  const signature = problems({ at: now, issues: keys }, sites.estio, sites.substo, now);
  assert.equal(signature, "");
  await dispatch(initial, signature, now, false, async () => {}, async () => assert.fail());
  await forward(
    { threadId: "fixture", since: now - 1, model: "fixture" },
    summarize(r), null, now, async () => assert.fail(), () => true, () => assert.fail(),
  );
  assert.deepEqual(issues({ ...s, db: null, estioErrors: 1 }, null, false, false), ["postgres", "errors"]);
  assert.equal(problems(null, sites.estio, sites.substo, now), "heartbeat");
});

test("confirmed failures survive a deployment and reach Gmail and the private T3 receipt after recovery", async () => {
  const sites = await simulate([ok], [unavailable, () => { throw new DOMException("private URL", "TimeoutError"); }]);
  assert.deepEqual(sites.failures, { substo: [503, "timeout"] });
  assert.equal(sites.substo, false);
  const s = sample();
  s.substo = sites.substo;
  s.release = null;
  s.switching = { published: "green", linked: "blue", leaseFresh: true, revision: "12345678" };
  const keys = issues(s, null, false, false);
  assert.deepEqual(keys, ["substo", "services"]);
  const r = report.parse(advance(null, s, keys, sites.failures));
  const mail = describe(summarize(r), "incident", "").lines.join(" ");
  assert.match(mail, /HTTP 503.*five seconds.*timed out/);
  assert.match(mail, /deployment heartbeat matched/);
  const stillDown = advance(r, { ...s, at: now + 5 * minute }, keys, { substo: [502, 502] });
  const healthy = advance(stillDown, sample(now + 10 * minute), []);
  const packet = withBrief({}, healthy, healthy.latest.at, []);
  if (!("health" in packet)) assert.fail();
  const b = brief.parse(packet.health);
  assert.equal(b.events.filter((e) => e.key === "substo").length, 1);
  assert.match(describe(b, "recovery", "substo").lines.join(" "), /HTTP 503.*timed out/);
  const prompts: string[] = [];
  await forward(
    { threadId: "fixture", since: now - 1, model: "fixture" },
    b, null, healthy.latest.at, async () => {}, () => true, (p) => prompts.push(p), async () => ({codex:{weekly:90}}),
  );
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /HTTP 503.*timed out/);
  assert.doesNotMatch(prompts[0], /private URL|sensitive details/);
  assert.doesNotMatch(JSON.stringify(packet), /private URL|sensitive details/);
  assert.ok(Buffer.byteLength(JSON.stringify(packet)) <= 4096);
  assert.equal(brief.safeParse({ ...b, events: [{ ...b.events[0], probes: [503, "private URL"] }] }).success, false);
  assert.equal(report.safeParse(advance(null, s, keys)).success, true);
});

test("two failing sites retry independently and stop after two attempts each", async () => {
  const sites = await simulate(
    [() => { throw Error("secret"); }, () => new Response("bad json")],
    [() => Response.redirect("https://example.org/private"), () => Response.json({ status: "ok" })],
    12000,
  );
  assert.deepEqual(sites.urls, [estio, substo, estio, substo]);
  assert.deepEqual(sites.failures, { estio: ["network error", "invalid response"], substo: [302, "invalid response"] });
  assert.equal(problems({ at: now, issues: [] }, sites.estio, sites.substo, now), "estio,substo");
});

test("Estio bounds the response and validates health on both attempts", async () => {
  const over = () => new Response(" ".repeat(2048) + '{"status":"ok"}');
  const sites = await simulate([over, () => Response.json({ status: "down" })], [home]);
  assert.deepEqual(sites.urls, [estio, substo, estio]);
  assert.deepEqual(sites.failures, { estio: ["invalid response", "invalid response"] });
  const retried = await simulate([() => new Response("", { headers: { "content-length": "5000" } }), ok], [home]);
  assert.equal(retried.estio, true);
  assert.deepEqual(retried.failures, {});
});
