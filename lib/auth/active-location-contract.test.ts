import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
const resolver = read("lib/auth/active-location.ts");
const layout = read("app/(main)/admin/layout.tsx");
const topNav = read("components/app-shell/app-header.tsx");
const adminNavigation = read("app/(main)/admin/_components/admin-navigation.tsx");
const switcher = read("components/tenant-header-selector.tsx");
const platformAccess = read("lib/auth/platform-access.ts");
const platformPage = read("app/(main)/admin/platform/page.tsx");
const platformLayout = read("app/(main)/admin/platform/layout.tsx");
const platformLocationOptions = read("lib/auth/platform-location-options.ts");
const platformLocationSwitcher = read("app/(main)/admin/_components/platform-location-login-switcher.tsx");
const dashboardEntry = read("app/(main)/dashboard/page.tsx");
const adminDashboard = read("app/(main)/admin/page.tsx");
const authFrame = read("components/wrapper/auth-frame.tsx");
const platformBootstrapScript = read("scripts/grant-platform-admin.ts");
const platformMasterProvisioner = read("scripts/provision-platform-master-location.ts");
const activeLocationRoute = read("app/api/active-location/route.ts");

test("resolver uses immutable Clerk mapping and local connection-role intersection", () => {
  assert.match(resolver, /where: realmClerkIdWhere\(realm, clerkUserId\)/);
  assert.match(resolver, /if \(!isBusinessRealm\(realm\)\)/);
  assert.match(resolver, /intersectAuthorizedLocations/);
  assert.doesNotMatch(resolver, /publicMetadata|crm_location_id|searchParams|localStorage/);
  assert.match(resolver, /httpOnly: true/);
  assert.match(resolver, /sameSite: "lax"/);
  assert.match(resolver, /path: "\/"/);
  assert.match(resolver, /isPlatformMaster: true/);
  assert.match(resolver, /sessionLocationsFor/);
});

test("admin layout blocks multi-location tenant rendering until selection", () => {
  assert.match(layout, /status === "selection_required"\) redirect\("\/select-location"\)/);
  assert.doesNotMatch(layout, /take:\s*1|locations\[0\]/);
});

test("header always renders the shared selector, with tenant selection owned by the server", () => {
  assert.match(topNav, /<TenantHeaderSelector/);
  assert.match(topNav, /platformLoginLocations=\{platformLoginLocations\}/);
  assert.doesNotMatch(topNav, /availableLocations\.length > 1/);
  assert.match(switcher, /<TenantSelector/);
  assert.match(switcher, /form\.action = "\/api\/studio\/tenant-switch"/);
});

test("platform access is role-based, tenant-independent, and offers location-user master login", () => {
  assert.match(platformAccess, /where: realmClerkIdWhere\(realm, userId\)/);
  assert.match(platformAccess, /if \(!isBusinessRealm\(realm\)\) return null/);
  assert.match(platformAccess, /platformRole !== "PLATFORM_ADMIN"/);
  assert.doesNotMatch(platformAccess, /email|locations|cookie|metadata/);
  assert.match(platformAccess, /!userId \|\| actor/);
  assert.match(layout, /getAppShellData\(/);
  assert.match(read("components/app-shell/app-shell-data.ts"), /getPlatformAdminContext/);
  assert.match(read("components/app-shell/app-shell-data.ts"), /listPlatformLocationLoginOptions/);
  assert.match(layout, /<AppShell product="crm"/);
  assert.doesNotMatch(layout, /MasterLoginPage/);
  assert.match(platformLocationOptions, /user\.locations\.some/);
  assert.match(platformLocationOptions, /canImpersonate: membership\.user\.id !== platformAdminUserId/);
  assert.match(platformLocationSwitcher, /aria-label="Switch location"/);
  assert.match(platformLocationSwitcher, /aria-label="View as"/);
  assert.match(platformLocationSwitcher, /DropdownMenuRadioGroup/);
  assert.match(platformLocationSwitcher, /Me \(platform administrator\)/);
  assert.match(platformLocationSwitcher, /\/api\/active-location/);
  assert.match(platformLocationSwitcher, /\/api\/platform\/impersonation\/start/);
  assert.match(platformLocationSwitcher, />Open</);
  assert.doesNotMatch(platformLocationSwitcher, /current platform administrator|Access \{|text-destructive/);
  assert.doesNotMatch(platformLocationOptions, /conversation|message|contact|credential|apiKey|ipAddress/);
  assert.match(platformPage, /Platform overview/);
  assert.match(platformPage, /\/admin\/platform\?page=/);
  assert.match(platformPage, /db\.location\.findMany/);
  assert.match(platformPage, /db\.userLocationRole\.count/);
  assert.match(platformPage, /db\.locationSessionActivity\.groupBy/);
  assert.match(platformLayout, /getPlatformAdminContext/);
  assert.match(platformLayout, /notFound\(\)/);
  assert.doesNotMatch(adminNavigation, /href: "\/platform"|Platform overview/);
  assert.match(adminDashboard, /href="\/admin\/platform"/);
  assert.match(adminDashboard, /Platform overview/);
});

test("active-location writes accept the public origin behind the reverse proxy", () => {
  assert.match(activeLocationRoute, /isAllowedRequestOrigin/);
  assert.match(activeLocationRoute, /x-forwarded-host/);
  assert.match(activeLocationRoute, /x-forwarded-proto/);
  assert.doesNotMatch(activeLocationRoute, /origin !== request\.nextUrl\.origin/);
});

test("a platform administrator opens any Estio location as ADMIN, audited and shown in a banner", () => {
  assert.match(activeLocationRoute, /access === "platform"/);
  assert.match(activeLocationRoute, /platformLocationAccessAudit\.create/);
  assert.match(read("lib/auth/permissions.ts"), /isPlatformAdministratorForLocation/);
  assert.match(read("components/app-shell/app-shell.tsx"), /PlatformAccessBanner/);
  assert.match(read("app/(main)/admin/_components/platform-access-banner.tsx"), /as platform administrator/);
  assert.match(platformAccess, /platformRole !== "PLATFORM_ADMIN"/);
});

test("public dashboard entry sends every authenticated user to admin", () => {
  assert.match(dashboardEntry, /redirect\("\/admin"\)/);
  assert.doesNotMatch(dashboardEntry, /email|publicMetadata|cookie/);
  // The public navbar (with its "Open Estio" link to /dashboard) is deleted; the auth pages use a minimal frame with no app links.
  assert.doesNotMatch(authFrame, /href="\/admin"/);
});

test("platform bootstrap apply is pinned to an explicit Clerk environment and reviewed identity", () => {
  assert.doesNotMatch(platformBootstrapScript, /from "dotenv"/);
  assert.match(platformBootstrapScript, /loadEnvFile/);
  assert.match(platformBootstrapScript, /--apply requires an explicit --env-file/);
  assert.match(platformBootstrapScript, /--expected-clerk-id/);
  assert.match(platformBootstrapScript, /clerkKeyFingerprint/);
  assert.match(platformMasterProvisioner, /--apply requires an explicit --env-file/);
  assert.match(platformMasterProvisioner, /isPlatformMaster: true/);
  assert.match(platformMasterProvisioner, /role: "ADMIN"/);
  assert.match(platformMasterProvisioner, /contactAccessScope: "LOCATION_WIDE"/);
  assert.doesNotMatch(platformMasterProvisioner, /siteConfig/);
});
