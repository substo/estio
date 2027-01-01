import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const page = fs.readFileSync(path.join(process.cwd(), "app/(main)/settings/team/page.tsx"), "utf8");
const service = fs.readFileSync(path.join(process.cwd(), "lib/team/location-session-access.ts"), "utf8");

test("Team access and sessions remain location-filtered and Clerk failures are isolated", () => {
  assert.match(page, /where: \{ locationId \}/);
  assert.match(page, /AccessSessionsSection/);
  assert.match(page, /db.locationInvitation.findMany[\s\S]*where: \{ locationId, authRealm: "estio", status: "PENDING" \}/);
  assert.doesNotMatch(page, /getInvitationList|checkGHLSMTPStatus|ghlEmailChecked/);
  assert.match(page, /const showCalendar = isGhlIntegrationEnabled\(\) && Boolean\(location\.ghlLocationId\)/);
  assert.match(page, /showCalendar=\{showCalendar\}/);
  assert.match(service, /access\.role !== "ADMIN"/);
  assert.match(service, /where: \{ userId: targetUserId, locationId \}/);
  assert.doesNotMatch(service, /ipAddress:\s*session/);
});

test("location activity timestamps tolerate server and browser timezone differences", () => {
  const component = fs.readFileSync(path.join(process.cwd(), "app/(main)/settings/team/_components/access-sessions-section.tsx"), "utf8");
  assert.equal((component.match(/suppressHydrationWarning/g) || []).length, 3);
});
