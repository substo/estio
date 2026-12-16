import assert from "node:assert/strict";
import test from "node:test";
import { chooseActiveLocation, intersectAuthorizedLocations, sessionLocationsFor } from "./active-location-policy";

const adminRole = { role: "ADMIN" as const, contactAccessScope: "LOCATION_WIDE" as const };

test("one authorized location is always selected and ignores a stale cookie", () => {
  const locations = intersectAuthorizedLocations({
    connectedLocations: [{ id: "loc-a", name: "Alpha", isPlatformMaster: false }],
    roles: [{ locationId: "loc-a", ...adminRole }],
  });
  assert.deepEqual(chooseActiveLocation(locations, "removed-location"), { status: "authorized", location: locations[0] });
});

test("multi-location access requires a valid cookie before tenant data is selected", () => {
  const locations = intersectAuthorizedLocations({
    connectedLocations: [
      { id: "loc-a", name: "Alpha", isPlatformMaster: false },
      { id: "loc-b", name: "Beta", isPlatformMaster: false },
    ],
    roles: [{ locationId: "loc-a", ...adminRole }, { locationId: "loc-b", role: "MEMBER", contactAccessScope: "ASSIGNED_ONLY" }],
  });
  assert.equal(chooseActiveLocation(locations, null).status, "selection_required");
  assert.equal(chooseActiveLocation(locations, "forged").status, "selection_required");
  assert.equal(chooseActiveLocation(locations, "loc-b").location?.id, "loc-b");
});

test("connections and roles are both required and removed membership invalidates selection", () => {
  const inconsistent = intersectAuthorizedLocations({
    connectedLocations: [
      { id: "connected-only", name: "Connected", isPlatformMaster: false },
      { id: "valid", name: "Valid", isPlatformMaster: false },
    ],
    roles: [{ locationId: "role-only", ...adminRole }, { locationId: "valid", ...adminRole }],
  });
  assert.deepEqual(inconsistent.map((location) => location.id), ["valid"]);

  const afterRemoval = intersectAuthorizedLocations({
    connectedLocations: [
      { id: "other", name: "Other", isPlatformMaster: false },
      { id: "valid", name: "Valid", isPlatformMaster: false },
    ],
    roles: [{ locationId: "other", ...adminRole }],
  });
  assert.equal(chooseActiveLocation(afterRemoval, "valid").location?.id, "other");
});

const realmLocations = [
  { id: "customer", name: "Customer", isPlatformMaster: false },
  { id: "estio", name: "Estio", isPlatformMaster: true },
  { id: "other", name: "Other", isPlatformMaster: false },
];

function adminMemberships() {
  return intersectAuthorizedLocations({
    connectedLocations: [realmLocations[0], realmLocations[1]],
    roles: [
      { locationId: "customer", role: "MEMBER", contactAccessScope: "ASSIGNED_ONLY" },
      { locationId: "estio", ...adminRole },
    ],
  });
}

test("a user who is not a platform administrator keeps only their memberships", () => {
  const memberships = adminMemberships();
  assert.deepEqual(sessionLocationsFor(memberships, realmLocations, { platformRole: "STANDARD", isImpersonating: false }), memberships);
  assert.ok(memberships.every((location) => location.access === "member"));
});

test("an impersonating platform administrator keeps only the memberships passed in", () => {
  const memberships = adminMemberships();
  assert.deepEqual(sessionLocationsFor(memberships, realmLocations, { platformRole: "PLATFORM_ADMIN", isImpersonating: true }), memberships);
});

test("a platform administrator keeps real roles for memberships and is ADMIN with platform access elsewhere", () => {
  const result = sessionLocationsFor(adminMemberships(), realmLocations, { platformRole: "PLATFORM_ADMIN", isImpersonating: false });
  assert.deepEqual(result.map((location) => location.id), ["customer", "estio", "other"]);
  const customer = result.find((location) => location.id === "customer");
  assert.deepEqual([customer?.role, customer?.contactAccessScope, customer?.access], ["MEMBER", "ASSIGNED_ONLY", "member"]);
  const other = result.find((location) => location.id === "other");
  assert.deepEqual([other?.role, other?.contactAccessScope, other?.access], ["ADMIN", "LOCATION_WIDE", "platform"]);
  assert.equal(result.find((location) => location.id === "estio")?.access, "member");
});

test("a platform administrator with no memberships still opens every realm location", () => {
  const result = sessionLocationsFor([], realmLocations, { platformRole: "PLATFORM_ADMIN", isImpersonating: false });
  assert.equal(result.length, 3);
  assert.ok(result.every((location) => location.role === "ADMIN" && location.access === "platform"));
});

test("a fallback location is used only when the cookie names no available location", () => {
  const result = sessionLocationsFor(adminMemberships(), realmLocations, { platformRole: "PLATFORM_ADMIN", isImpersonating: false });
  assert.equal(chooseActiveLocation(result, null).status, "selection_required");
  assert.equal(chooseActiveLocation(result, null, "estio").location?.id, "estio");
  assert.equal(chooseActiveLocation(result, "other", "estio").location?.id, "other");
  assert.equal(chooseActiveLocation(result, "forged", "estio").location?.id, "estio");
});
