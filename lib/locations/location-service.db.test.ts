import assert from "node:assert/strict";
import test, { after } from "node:test";
import { PrismaClient } from "@prisma/client";
import { allowed } from "@/lib/access/store";
import {
  changeMemberRole,
  getLocationRole,
  inviteToLocation,
  listUserLocations,
  removeMember,
  type LocationDeps,
  type ClerkIdentity,
} from "./location-service";

// Runs only from scripts/test-user-auth-realm-db.sh against its disposable cluster.
const databaseUrl = process.env.LOCATIONS_TEST_DATABASE_URL;
if (!databaseUrl || databaseUrl !== process.env.DATABASE_URL || process.env.NODE_ENV !== "test") throw new Error("LOCATIONS_TEST_DATABASE_URL is required; use bash scripts/test-user-auth-realm-db.sh");
const parsed = new URL(databaseUrl);
if (!["127.0.0.1", "localhost"].includes(parsed.hostname) || parsed.pathname !== "/estio_user_auth_realm_test") {
  throw new Error("Brand database tests only run against the disposable estio_user_auth_realm_test database");
}

const db = new PrismaClient({ datasourceUrl: databaseUrl });
after(() => db.$disconnect());
const quiet = () => { const original = console.log; console.log = () => undefined; return () => { console.log = original; }; };
const restoreLog = quiet();
after(restoreLog);

let sequence = 0;
const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(sequence += 1)}`;

function identity(email: string, options: { verified?: boolean; firstName?: string } = {}): ClerkIdentity {
  const id = unique("user");
  return {
    id,
    firstName: options.firstName ?? null,
    lastName: null,
    primaryEmailAddressId: `${id}-email`,
    emailAddresses: [{ id: `${id}-email`, emailAddress: email, verification: { status: options.verified === false ? "unverified" : "verified" } }],
  };
}

function deps(accounts: ClerkIdentity[] = []): LocationDeps {
  return { db, clerk: {
    findUserByEmail: async email => accounts.find(account => account.emailAddresses.some(entry => entry.emailAddress === email)) ?? null,
  } };
}

// Use the same first-party admission entry as middleware. Only the identity
// lookup is synthetic. The test runner creates a private disposable database.
test.before(async () => {
  await db.$executeRaw`update access_policy set mode='open' where realm='substo'`;
});
async function enter(context: LocationDeps, person: ClerkIdentity) {
  if (!await allowed("substo", person.id, async () => person)) return null;
  const user = await context.db.user.findUniqueOrThrow({ where: { authRealm_clerkId: { authRealm: "substo", clerkId: person.id } } });
  return { user, locations: await listUserLocations(context.db, user.id) };
}

const actorFor = async (userId: string, locationId: string) => {
  const role = await db.userLocationRole.findUniqueOrThrow({ where: { userId_locationId: { userId, locationId } } });
  return { userId, locationId, role: role.role };
};

test("first Substo sign-in creates exactly one brand, even when requests race", async () => {
  const context = deps();
  const person = identity(`${unique("first")}@example.com`, { firstName: "Ada" });
  const [one, two] = await Promise.all([enter(context, person), enter(context, person)]);
  const again = await enter(context, person);
  for (const result of [one, two, again]) {
    assert.equal(result?.locations.length, 1);
    assert.equal(result?.locations[0].role, "ADMIN");
    assert.equal(result?.locations[0].name, "Ada's brand");
  }
  assert.equal(await db.location.count({ where: { autoCreatedForUserId: one!.user.id } }), 1);
  const location = await db.location.findUniqueOrThrow({ where: { id: one!.locations[0].id } });
  assert.equal(location.authRealm, "substo");
});

test("an Estio user with the same email keeps their own user and brands", async () => {
  const email = `${unique("shared")}@example.com`;
  const estioUser = await db.user.create({ data: { email, clerkId: unique("user_estio"), authRealm: "estio" } });
  const estioLocation = await db.location.create({ data: { name: "Estio agency", users: { connect: { id: estioUser.id } } } });
  await db.userLocationRole.create({ data: { userId: estioUser.id, locationId: estioLocation.id, role: "ADMIN" } });

  const result = await enter(deps(), identity(email));
  assert.ok(result);
  assert.notEqual(result.user.id, estioUser.id);
  assert.equal(result.user.authRealm, "substo");
  assert.ok(result.locations.every((location) => location.id !== estioLocation.id));
  const estio = await db.user.findUniqueOrThrow({ where: { id: estioUser.id }, include: { locations: true } });
  assert.deepEqual(estio.locations.map((location) => location.id), [estioLocation.id]);
  await assert.rejects(
    db.location.update({ where: { id: estioLocation.id }, data: { users: { connect: { id: result.user.id } } } }),
    /different apps/,
  );
});

test("an invitation is claimed by the invited verified email, once, without an extra brand", async () => {
  const context = deps();
  const admin = await enter(context, identity(`${unique("admin")}@example.com`));
  const locationId = admin!.locations[0].id;
  const email = `${unique("invitee")}@example.com`;
  const sent = await inviteToLocation(context, await actorFor(admin!.user.id, locationId), { email: email.toUpperCase(), role: "MEMBER" });
  assert.equal(sent.ok, true);
  const queued = await db.$queryRaw<{ role: string }[]>`
    select r.team_role as role from access_request r join access_event e on r.id=e.request
    join access_delivery d on e.id=d.event where r.email=${email} and r.realm='substo' and e.kind='invited' and d.audience='applicant'`;
  assert.deepEqual(queued, [{ role: "MEMBER" }]);
  assert.equal((await db.locationInvitation.findFirstOrThrow({ where: { locationId: locationId } })).status, "PENDING");

  const unverified = await enter(context, identity(email, { verified: false }));
  assert.equal(unverified, null);

  const invitee = identity(email);
  const joined = await enter(context, invitee);
  assert.deepEqual(joined!.locations.map((location) => [location.id, location.role]), [[locationId, "MEMBER"]]);
  const again = await enter(context, invitee);
  assert.equal(again!.locations.length, 1);
  assert.equal((await db.locationInvitation.findFirstOrThrow({ where: { locationId: locationId } })).status, "ACCEPTED");
});

test("inviting an existing Substo account adds it immediately", async () => {
  const existing = identity(`${unique("existing")}@example.com`);
  const context = deps([existing]);
  const original = await enter(context, existing);
  const admin = await enter(context, identity(`${unique("admin")}@example.com`));
  const locationId = admin!.locations[0].id;
  const result = await inviteToLocation(context, await actorFor(admin!.user.id, locationId), { email: existing.emailAddresses[0].emailAddress, role: "ADMIN" });
  assert.equal(result.ok, true);

  const user = await db.user.findUniqueOrThrow({ where: { authRealm_clerkId: { authRealm: "substo", clerkId: existing.id } } });
  const joined = await listUserLocations(db, user.id);
  assert.equal(joined.length, 2);
  assert.ok(joined.some(row => row.id === original!.locations[0].id && row.role === "ADMIN"));
  assert.ok(joined.some(row => row.id === locationId && row.role === "ADMIN"));
});

test("Studio and CRM share the same Brand role and removal prevents re-entry", async () => {
  const context = deps();
  const admin = identity(`${unique("admin")}@example.com`);
  const prepared = await enter(context, admin);
  const location = prepared!.locations[0];
  const member = identity(`${unique("member")}@example.com`);
  await inviteToLocation(context, await actorFor(prepared!.user.id, location.id), { email: member.emailAddresses[0].emailAddress, role: "MEMBER" });
  const memberUser = (await enter(context, member))!.user;

  assert.equal(await getLocationRole(db, member.id, location.id), "MEMBER");
  const promoted = await changeMemberRole(context, await actorFor(prepared!.user.id, location.id), memberUser.id, "ADMIN");
  assert.equal(promoted.ok, true);
  assert.equal(await getLocationRole(db, member.id, location.id), "ADMIN");

  const removed = await removeMember(context, await actorFor(prepared!.user.id, location.id), memberUser.id);
  assert.equal(removed.ok, true);
  assert.equal(await getLocationRole(db, member.id, location.id), null);
  assert.equal(await enter(context, member), null);
  assert.deepEqual(await listUserLocations(db, memberUser.id), []);
});

test("a brand always keeps an admin", async () => {
  const context = deps();
  const prepared = await enter(context, identity(`${unique("solo")}@example.com`));
  const actor = await actorFor(prepared!.user.id, prepared!.locations[0].id);
  assert.deepEqual(await changeMemberRole(context, actor, prepared!.user.id, "MEMBER"), { ok: false, error: "A brand needs at least one admin." });
  assert.deepEqual(await removeMember(context, actor, prepared!.user.id), { ok: false, error: "A brand needs at least one admin." });
});

test("members cannot manage the team", async () => {
  const context = deps();
  const admin = await enter(context, identity(`${unique("admin")}@example.com`));
  const locationId = admin!.locations[0].id;
  const member = identity(`${unique("member")}@example.com`);
  await inviteToLocation(context, await actorFor(admin!.user.id, locationId), { email: member.emailAddresses[0].emailAddress, role: "MEMBER" });
  const memberUser = (await enter(context, member))!.user;
  const memberActor = await actorFor(memberUser.id, locationId);
  assert.equal((await inviteToLocation(context, memberActor, { email: "x@example.com", role: "ADMIN" })).ok, false);
  assert.equal((await changeMemberRole(context, memberActor, admin!.user.id, "MEMBER")).ok, false);
  assert.equal((await removeMember(context, memberActor, admin!.user.id)).ok, false);
});

test("a legacy identity without an access decision never acquires an automatic Brand", async () => {
  const identityOnly = identity(`${unique("legacy")}@example.com`);
  const legacy = await db.user.create({ data: { email: identityOnly.emailAddresses[0].emailAddress, clerkId: identityOnly.id, authRealm: "substo" } });
  assert.equal(await enter(deps(), identityOnly), null);
  assert.equal(await db.location.count({ where: { autoCreatedForUserId: legacy.id } }), 0);
});

test("Estio membership never resolves as a Substo team role", async () => {
  const person = identity(`${unique("estio")}@example.com`);
  const user = await db.user.create({ data: { email: person.emailAddresses[0].emailAddress, clerkId: person.id, authRealm: "estio" } });
  const location = await db.location.create({ data: { name: "Estio", users: { connect: { id: user.id } } } });
  await db.userLocationRole.create({ data: { userId: user.id, locationId: location.id, role: "ADMIN" } });
  assert.equal(await getLocationRole(db, person.id, location.id), null);
});

test("a foreign push endpoint cannot be reassigned by the scoped upsert, including concurrent attempts", async () => {
  const email = `${unique("push")}@example.com`;
  const estio = await db.user.create({ data: { email, clerkId: unique("push-estio"), authRealm: "estio" } });
  const substo = await db.user.create({ data: { email, clerkId: unique("push-substo"), authRealm: "substo" } });
  const endpoint = `https://push.example.com/${unique("endpoint")}`;
  const original = await db.webPushSubscription.create({ data: { userId: estio.id, endpoint, p256dh: "estio-key", auth: "estio-auth" } });
  const attempts = await Promise.allSettled([1, 2].map(() => db.webPushSubscription.upsert({
    where: { endpoint, userId: substo.id },
    update: { userId: substo.id, p256dh: "substo-key" },
    create: { userId: substo.id, endpoint, p256dh: "substo-key", auth: "substo-auth" },
  })));
  assert.ok(attempts.every((result) => result.status === "rejected" && ["P2002", "P2025"].includes(result.reason.code)), JSON.stringify(attempts.map((result) => result.status === "fulfilled" ? { status: result.status, userId: result.value.userId } : { status: result.status, code: result.reason.code, message: result.reason.message })));
  assert.deepEqual(await db.webPushSubscription.findUniqueOrThrow({ where: { endpoint } }), original);
});

test("concurrent demotions keep one administrator and a stale administrator cannot undo the decision", async () => {
  const context = deps();
  const first = await enter(context, identity(`${unique("first-admin")}@example.com`));
  const locationId = first!.locations[0].id;
  const owner = await actorFor(first!.user.id, locationId);
  const partner = identity(`${unique("other-admin")}@example.com`);
  assert.ok((await inviteToLocation(context, owner, { email: partner.emailAddresses[0].emailAddress, role: "ADMIN" })).ok);
  const second = await enter(context, partner);
  const coOwner = await actorFor(second!.user.id, locationId);
  const results = await Promise.all([owner, coOwner].map(actor => changeMemberRole(context, actor, actor.userId, "MEMBER")));
  assert.equal(results.filter(result => result.ok).length, 1);
  const stale = results[0].ok ? owner : coOwner;
  assert.equal((await changeMemberRole(context, stale, stale.userId, "ADMIN")).ok, false);
  assert.equal(await db.userLocationRole.count({ where: { locationId, role: "ADMIN" } }), 1);
});
