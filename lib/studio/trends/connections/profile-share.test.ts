import assert from "node:assert/strict";
import test from "node:test";
import { createProfileShareHandler } from "./profile-share";
import { fakeDb } from "./test-support";

const ORIGIN = "https://estio.example";
function setup(profile: { brand: "estio" | "substo"; userId: string; origin: string } | null = { brand: "estio", userId: "user_me", origin: ORIGIN }, fail = false) {
  const d = fakeDb({ call: { studio_trends_share_connection: () => { if (fail) throw Object.assign(new Error("x"), { code: "42501" }); return { shared: true, changed: true }; } } });
  return { handle: createProfileShareHandler({ getProfile: async () => profile, db: d.db }), ...d };
}
const post = (body: string, origin: string | null = ORIGIN) => new Request(`${ORIGIN}/account/connections/trends-sharing`, { method: "POST", headers: origin ? { origin } : {}, body });
const target = (r: Response) => r.headers.get("location");

test("the owner shares and unshares; the result word goes back to the page", async () => {
  const s = setup();
  assert.equal(target(await s.handle(post("connectionId=meta_instagram%3Aestio%3Auser_me&locationId=loc_a&share=yes"))), `${ORIGIN}/settings/connections/social?trends=shared#trends-sharing`);
  assert.equal(target(await s.handle(post("connectionId=meta_instagram%3Aestio%3Auser_me&locationId=loc_a&share=no"))), `${ORIGIN}/settings/connections/social?trends=unshared#trends-sharing`);
  assert.deepEqual(s.calls[0].args, { p_location_id: "loc_a", p_app: "estio", p_user: "user_me", p_connection_id: "meta_instagram:estio:user_me", p_share: true });
});

test("no session, a wrong Origin, another user's id, another app's id, repeated fields and bad flags never reach SQL", async () => {
  assert.equal((await setup(null).handle(post("x=1"))).status, 401);
  assert.equal((await setup().handle(post("x=1", "https://evil.example"))).status, 403);
  assert.equal((await setup().handle(post("x=1", null))).status, 403);
  const s = setup();
  for (const body of [
    "connectionId=meta_instagram%3Aestio%3Auser_other&locationId=loc_a&share=yes", "connectionId=meta_instagram%3Asubsto%3Auser_me&locationId=loc_a&share=yes",
    "connectionId=meta_instagram%3Aestio%3Auser_me&connectionId=tiktok%3Aestio%3Auser_me&locationId=loc_a&share=yes", "connectionId=meta_instagram%3Aestio%3Auser_me&locationId=loc_a&share=maybe",
    "connectionId=meta_instagram%3Aestio%3Auser_me&locationId=&share=yes", "connectionId=junk&locationId=loc_a&share=yes", `x=${"a".repeat(5000)}`,
  ]) assert.match(target(await s.handle(post(body)))!, /trends=share-failed/, body);
  assert.equal(s.calls.length, 0);
});

test("a database refusal is a plain failure word", async () => {
  assert.match(target(await setup(undefined, true).handle(post("connectionId=tiktok%3Aestio%3Auser_me&locationId=loc_a&share=yes")))!, /trends=share-failed/);
});
