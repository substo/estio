import assert from "node:assert/strict";
import type { fixture } from "./runtime.fixture";
import { hash, hex } from "./store.fixture";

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
