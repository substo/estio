import assert from "node:assert/strict";
import type { fixture } from "./runtime.fixture";
import { setTimeout as delay } from "node:timers/promises";
import { beginLifetime, hash, hex } from "./store.fixture";

type Send = Awaited<ReturnType<typeof fixture>>;
const path = "/studio/library";
const signed = { cookie: "owner=yes; login=one; active_location_id=alpha", origin: "https://estio.co",
  "sec-fetch-site": "same-origin" };
const navigation = { ...signed, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-user": "?1",
  referer: signed.origin + "/dearbuild", "content-type": "text/plain", accept: "text/html" };
const collect = { ...signed, "sec-fetch-mode": "same-origin", "sec-fetch-dest": "empty", referer: signed.origin + path,
  "x-studio-tenant": "alpha", "x-dearbuild-review-action": "collect" };

export async function denial(send: Send, surfaces: string[], secrets: Set<string>) {
  const seed = hex(), other = hex();
  secrets.add(seed);
  secrets.add(other);
  const commitment = hash("form-v1:" + seed);
  const form = Buffer.from("review=" + commitment + "\r\n");
  async function page(fields: Record<string, string>, data?: Buffer, target = path) {
    const result = await send(target, data ? "POST" : "GET", { ...navigation, ...fields }, data);
    assert.equal(result.status, 200);
    assert.match(result.headers["cache-control"] ?? "", /private.*no-store/);
    const text = result.body.toString();
    surfaces.push(text, JSON.stringify(result.headers));
    if (fields.rsc) assert.match(result.headers["content-type"] ?? "", /text\/x-component/);
    return text;
  }
  for (const text of [
    await page({}), await page({ rsc: "1", accept: "text/x-component" }),
    await page({ "x-fixture-form": commitment }), await page({ "x-fixture-form": commitment }, form),
    await page({ "sec-fetch-dest": "iframe" }, form), await page({ purpose: "prefetch" }, form),
    await page({ origin: "https://other.invalid" }, form), await page({ cookie: "login=one; active_location_id=alpha" }, form),
    await page({ cookie: "owner=yes; login=one" }, form), await page({}, Buffer.concat([form, form])),
    await page({}, form, path + "?view=channels"), await page({ rsc: "1" }, form),
    await page({}, form, path + "?"), await page({}, form, path + "?_rsc=test"),
  ]) assert.ok(!/receiver\.js|data-render=|dearbuild\.library\.v1/.test(text));

  const open = async () => {
    const id = (await page({}, form)).match(/data-render="([a-f0-9]{32})"/)?.[1];
    assert.ok(id);
    return id;
  };
  const id = await open(), second = await open();
  assert.notEqual(id, second);
  const attempt = async (value: string, extra: Record<string, string> = {}) => {
    const result = await send("/api/build/review", "POST", { ...collect, ...extra }, Buffer.from(value));
    assert.equal(result.headers["cache-control"], "private, no-store");
    if (result.status === 200) {
      assert.ok(/^[a-f0-9]{64}$/.test(result.body.toString()));
      secrets.add(result.body.toString());
    } else assert.equal(result.body.length, 0);
    return result.status;
  };
  const mismatches: Record<string, string>[] = [{ "fixture-republished": "yes" }, { cookie: signed.cookie.replace("one", "two") },
    { cookie: signed.cookie.replace("alpha", "beta") }, { cookie: signed.cookie.replace("yes", "no") }];
  for (const fields of mismatches) {
    assert.equal(await attempt(id + ":" + seed, fields), 403);
  }
  for (const value of [id + ":" + other, id + ":" + commitment, id, second + ":" + other]) {
    assert.equal(await attempt(value), 403);
  }
  const race = await Promise.all([attempt(id + ":" + seed), attempt(id + ":" + seed)]);
  assert.deepEqual(race.sort(), [200, 403]);
  assert.equal(await attempt(id + ":" + seed), 403);
}

export async function reservations(send: Send, surfaces: string[], secrets: Set<string>) {
  const api = "/api/build/review";
  const seed = hex(), other = hex();
  secrets.add(seed);
  secrets.add(other);
  const commitment = hash("library-v1:" + seed);
  const fields = { ...collect, "x-dearbuild-review-action": "begin", referer: navigation.referer,
    "content-type": "text/plain;charset=UTF-8" };
  const payload = "library-v1:" + commitment;
  async function begin(extra: Record<string, string> = {}, value = payload, target = api) {
    const reply = await send(target, "POST", { ...fields, ...extra }, Buffer.from(value));
    assert.equal(reply.headers["cache-control"], "private, no-store");
    assert.equal(reply.body.length, 0);
    assert.ok(!reply.headers["set-cookie"] && !reply.headers["x-dearbuild-review-launch"]);
    surfaces.push(JSON.stringify(reply.headers));
    return reply.status;
  }
  const { "sec-fetch-user": _, ...document } = navigation;
  const form = "reserved=" + commitment + "\r\n";
  async function open(extra: Record<string, string> = {}, value = form, target = path) {
    const reply = await send(target, "POST", { ...document, ...extra }, Buffer.from(value));
    const text = reply.body.toString();
    surfaces.push(text, value, JSON.stringify(reply.headers));
    const id = text.match(/data-render="([a-f0-9]{32})"/)?.[1];
    if (!id) assert.ok(!text.includes("receiver.js"));
    return id;
  }
  const invalid: Record<string, string>[] = [
    { cookie: "owner=yes; active_location_id=alpha" }, { cookie: signed.cookie.replace("one", "") },
    { cookie: signed.cookie.replace("one", "unknown") }, { cookie: signed.cookie + "; login=one" },
    { cookie: signed.cookie + "; active_location_id=alpha" }, { cookie: signed.cookie.replace("alpha", "beta") },
    { cookie: signed.cookie.replace("yes", "no") }, { origin: "https://other.invalid" },
    { referer: navigation.referer + "?" }, { "sec-fetch-site": "same-site" }, { purpose: "prefetch" },
    { authorization: "Bearer invalid" }, { "x-dearbuild-review-proof": commitment },
  ];
  for (const extra of [...invalid, { cookie: signed.cookie.replace("one", "two") }, { "x-studio-tenant": "beta" }, { "sec-fetch-mode": "cors" },
    { "sec-fetch-dest": "document" }, { "x-dearbuild-review-action": "collect" }]) {
    assert.equal(await begin(extra), 403);
  }
  assert.equal(await begin({}, payload, api + "?"), 403);
  assert.equal(await begin({}, payload.replace("library", "another")), 403);
  assert.equal(await begin({}, payload + payload), 403);
  assert.equal(await open(), undefined);
  assert.deepEqual((await Promise.all([begin(), begin()])).sort(), [204, 403]);
  const changed: Record<string, string>[] = [{ cookie: signed.cookie.replace("one", "two") },
    { "fixture-republished": "yes" }, { "fixture-generation": "yes" }];
  for (const extra of [...invalid, ...changed, { "sec-fetch-dest": "iframe" }, { "sec-fetch-user": "?0" },
    { "sec-fetch-mode": "cors" }, { rsc: "1" }, { "x-fixture-form": form.trim() }]) {
    assert.equal(await open(extra), undefined);
  }
  assert.equal(await open({}, form, path + "?"), undefined);
  assert.equal(await open({}, form.replace("reserved=", "review=")), undefined);
  const winners = (await Promise.all([open(), open()])).filter(Boolean);
  assert.equal(winners.length, 1);
  assert.equal(await begin(), 403);
  assert.equal(await open(), undefined);
  const id = winners[0]!;
  async function take(value: string, extra: Record<string, string> = {}) {
    const reply = await send(api, "POST", { ...collect, ...extra }, Buffer.from(id + ":" + value));
    if (reply.status === 200) secrets.add(reply.body.toString());
    else assert.equal(reply.body.length, 0);
    return reply.status;
  }
  for (const extra of changed) assert.equal(await take(seed, extra), 403);
  assert.equal(await take(commitment), 403);
  assert.equal(await take(other), 403);
  assert.deepEqual((await Promise.all([take(seed), take(seed)])).sort(), [200, 403]);
  assert.equal(await take(seed), 403);

  const expiring = hex();
  const expiringBody = "library-v1:" + expiring;
  assert.equal(await begin({}, expiringBody), 204);
  await delay(beginLifetime + 10);
  assert.equal(await open({}, "reserved=" + expiring + "\r\n"), undefined);
  assert.equal(await begin({}, expiringBody), 403);

  const canceled = "library-v1:" + hash("library-v1:" + other);
  assert.equal(await begin({ "x-dearbuild-review-action": "cancel" }, canceled), 204);
  assert.equal(await begin({}, canceled), 403);
}
