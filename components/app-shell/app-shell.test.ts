import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const read = (file: string) => fs.readFileSync(file, "utf8");

/** Transpile a client module and evaluate it with stub dependencies, returning its element tree. */
function uiModule(file: string, dependencies: Record<string, any>) {
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const exports: any = {};
  vm.runInNewContext(`(function(require, exports) {${code}\n})`)((name: string) => {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    return dependencies[name] ?? {};
  }, exports);
  return exports;
}

function walk(tree: any, visit: (node: any) => void) {
  if (!tree || typeof tree !== "object") return;
  if ((typeof tree.type === "string" || typeof tree.type === "function") && tree.props) visit(tree);
  for (const child of Object.values(tree)) walk(child, visit);
}

const widgets = {
  Sheet: function Sheet() {}, SheetContent: function SheetContent() {}, SheetHeader: function SheetHeader() {}, SheetTitle: function SheetTitle() {}, SheetTrigger: function SheetTrigger() {},
  AppUpdateSlot: function AppUpdateSlot() {}, MacStatusSlot: function MacStatusSlot() {}, ModeToggle: function ModeToggle() {}, AICostBadge: function AICostBadge() {}, AdminNotificationBell: function AdminNotificationBell() {},
  ProductSwitcher: function ProductSwitcher() {}, TenantHeaderSelector: function TenantHeaderSelector() {}, UserProfile: function UserProfile() {},
  AdminNavigationGroups: function AdminNavigationGroups() {}, QuickAssistStartButton: function QuickAssistStartButton() {},
};

function loadHeader() {
  return uiModule("components/app-shell/app-header.tsx", {
    "@/components/deploy/live-deploy-guard": { AppUpdateSlot: widgets.AppUpdateSlot },
    "lucide-react": { Menu: function Menu() {} },
    "@/components/form/button": { formButtonClass: () => "fm-btn" },
    "next/link": { __esModule: true, default: "a" },
    "@/config": { __esModule: true, default: { auth: { enabled: true } } },
    "@/components/mode-toggle": { __esModule: true, default: widgets.ModeToggle },
    "./mac-chip": { MacStatusSlot: widgets.MacStatusSlot },
    "@/components/ai-cost-badge": { AICostBadge: widgets.AICostBadge },
    "@/components/notifications/admin-notification-bell": { AdminNotificationBell: widgets.AdminNotificationBell },
    "@/components/product-switcher": { ProductSwitcher: widgets.ProductSwitcher },
    "@/components/tenant-header-selector": { TenantHeaderSelector: widgets.TenantHeaderSelector },
    "@/components/ui/sheet": { Sheet: widgets.Sheet, SheetContent: widgets.SheetContent, SheetHeader: widgets.SheetHeader, SheetTitle: widgets.SheetTitle, SheetTrigger: widgets.SheetTrigger },
    "@/components/user-profile": { UserProfile: widgets.UserProfile },
    "@/app/(main)/admin/_components/admin-navigation": { AdminNavigationGroups: widgets.AdminNavigationGroups },
    "@/app/(main)/admin/viewings/sessions/_components/quick-assist-start-button": { QuickAssistStartButton: widgets.QuickAssistStartButton },
    "@/lib/branding/app-identity": { appIdentity: (app: string) => ({ name: app === "substo" ? "Substo" : "Estio" }) },
    "@/lib/viewings/sessions/types": { VIEWING_SESSION_MODES: { assistantLiveTranslate: "live" }, VIEWING_SESSION_KINDS: { twoWayInterpreter: "interpreter" } },
  });
}

/** The header's items in document order, plus the classes that decide its size and position. */
function describeHeader(tree: any) {
  const items: string[] = [];
  const layout: string[] = [];
  walk(tree, (node) => {
    if (typeof node.type === "function") items.push(node.type.name + (node.props.label ? `:${node.props.label}` : ""));
    if (typeof node.props?.className === "string") layout.push(`${typeof node.type === "string" ? node.type : node.type.name}.${node.props.className}`);
  });
  return { items, layout };
}

function renderHeader(app: "estio" | "substo", product: "crm" | "studio") {
  const { AppHeader } = loadHeader();
  const locations = [{ id: "a", name: "Agency A" }, { id: "b", name: "Agency B" }];
  const tree = AppHeader({
    app, product, activeLocationId: "a", studioLocationId: product === "crm" ? null : "a", locations, platformLoginLocations: null, canViewAiUsage: true, macStatus: { sessionId: "session", snapshot: Promise.resolve("unavailable") },
    productConfig: { homeHref: product === "crm" ? "/admin" : "/studio", targets: { crm: { href: "/admin" }, studio: { href: "/studio" } }, navGroups: product === "crm" ? undefined : [] },
  });
  return { tree, ...describeHeader(tree) };
}

test("AppHeader renders the same items, order and sizes for CRM and Studio in each app", () => {
  for (const app of ["estio", "substo"] as const) {
    const crm = renderHeader(app, "crm");
    const studio = renderHeader(app, "studio");
    assert.equal(crm.tree.type, "header");
    assert.deepEqual(studio.items, crm.items);
    assert.deepEqual(studio.layout, crm.layout);
    const expected = [
      ...(app === "estio" ? ["QuickAssistStartButton:Live Assist"] : []),
      "AppUpdateSlot", "AdminNotificationBell", "MacStatusSlot", "AICostBadge", "UserProfile", "ModeToggle",
    ];
    const rightCluster = crm.items.slice(crm.items.indexOf("TenantHeaderSelector") + 1);
    assert.deepEqual(rightCluster, expected);
    const mobileMenu = crm.items.slice(0, crm.items.indexOf("TenantHeaderSelector"));
    assert.deepEqual(mobileMenu.filter((item) => !/^(Sheet|Menu)/.test(item)), [
      ...(app === "estio" ? ["QuickAssistStartButton:Start Live Assist session"] : []), "ProductSwitcher", "AdminNavigationGroups",
    ]);
  }
});

test("AppHeader binds the tenant selector and product switch to the rendered product", () => {
  for (const product of ["crm", "studio"] as const) {
    const { tree } = renderHeader("substo", product);
    const props: Record<string, any> = {};
    walk(tree, (node) => { if (typeof node.type === "function") props[node.type.name] = node.props; });
    assert.equal(props.MacStatusSlot.locationId, "a");
    assert.equal(props.MacStatusSlot.product, undefined);
    assert.equal(props.TenantHeaderSelector.product, product);
    assert.equal(props.TenantHeaderSelector.activeLocationId, "a");
    assert.equal(props.ProductSwitcher.active, product);
  }
});

test("tenant widgets wait for a tenant and the shared badge admits members without spend", () => {
  const { AppHeader } = loadHeader();
  const productConfig = { homeHref: "/studio", targets: { crm: { href: "/admin" }, studio: { href: "/studio" } }, navGroups: [] };
  const render = (overrides: Record<string, unknown>) => AppHeader({ app: "substo", product: "studio", activeLocationId: "a", studioLocationId: "a", locations: [], platformLoginLocations: null, canViewAiUsage: true, macStatus: { sessionId: "session", snapshot: Promise.resolve("unavailable") }, productConfig, ...overrides });
  const names = (overrides: Record<string, unknown>) => describeHeader(render(overrides)).items;
  assert.equal(names({ studioLocationId: null }).includes("MacStatusSlot"), false);
  assert.equal(names({ studioLocationId: "b" }).includes("MacStatusSlot"), false);
  assert.equal(names({ macStatus: null }).includes("MacStatusSlot"), false);
  assert.equal(names({ product: "crm", studioLocationId: null }).includes("MacStatusSlot"), true);
  assert.deepEqual(names({ activeLocationId: null }).filter((item) => /Bell|AICost|MacStatusSlot/.test(item)), []);
  for (const app of ["estio", "substo"]) {
    const member = render({ app, canViewAiUsage: false });
    const usageBadges: any[] = [];
    walk(member, node => { if (node.type === widgets.AICostBadge) usageBadges.push(node); });
    assert.equal(usageBadges.length, 1);
    assert.equal(usageBadges[0].props.showSpend, false);
  }
  const source = read("components/app-shell/app-header.tsx");
  assert.match(source, /AI_USAGE_SLOT_CLASS = "flex w-10 justify-end .*min-w-\[13rem\]"/);
  assert.match(read("components/ai-cost-badge.tsx"), /h-8 w-10 [^"]*animate-pulse[^"]*w-\[13rem\]/);
  assert.match(read("components/mode-toggle.tsx"), /<Skeleton className="w-10 h-10 rounded-full"\/>/);
});

test("CRM and Studio render the shared product shell and settings has one shared layout", () => {
  assert.match(read("app/(main)/admin/layout.tsx"), /<AppShell product="crm" \{\.\.\.shell\}>/);
  assert.match(read("app/(main)/studio/(tenant)/layout.tsx"), /<AppShell product="studio" \{\.\.\.shell\}/);
  assert.match(read("app/(main)/studio/select/page.tsx"), /<AppShell product="studio" \{\.\.\.shell\}>/);
  assert.match(read("app/(main)/settings/layout.tsx"), /<SettingsShell shell=\{/);
  for (const page of ["team", "general", "computer"]) assert.doesNotMatch(read(`app/(main)/settings/${page}/page.tsx`), /<AppShell/);
  for (const retired of [
    "app/(main)/admin/_components/admin-shell-layout.tsx",
    "app/(main)/admin/_components/dashbord-top-nav.tsx",
    "app/(main)/admin/_components/dashboard-side-bar.tsx",
    "app/(main)/admin/_components/admin-product-switcher.tsx",
    "app/(main)/studio/_components/studio-shell.tsx",
  ]) assert.equal(fs.existsSync(retired), false, retired);
  const shell = read("components/app-shell/app-shell.tsx");
  assert.match(shell, /<AppHeader/);
  assert.match(shell, /<AppSidebar/);
  // Both products read their header data through the one tenant-derived builder.
  assert.match(read("app/(main)/admin/layout.tsx"), /getAppShellData\(/);
  assert.match(read("app/(main)/studio/_components/studio-shell-data.ts"), /getAppShellData\(/);
});

function sources(root: string): string[] {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [file] : [];
  });
}

test("exactly one header implementation exists across the CRM and Studio shells", () => {
  const shellFiles = [
    ...sources("components/app-shell"),
    ...sources("app/(main)/admin/_components"),
    "app/(main)/studio/_components/studio-shell-data.ts",
    "app/(main)/admin/layout.tsx", "app/(main)/studio/layout.tsx", "app/(main)/studio/(tenant)/layout.tsx",
  ];
  const withHeader = shellFiles.filter((file) => /<header[\s>]/.test(read(file)));
  assert.deepEqual(withHeader, ["components/app-shell/app-header.tsx"]);
  assert.equal(read("components/app-shell/app-header.tsx").match(/<header[\s>]/g)?.length, 1);
});

test("Studio and settings pages use the shared profile menu or settings shell, never Clerk's UserButton", () => {
  for (const file of [...sources("app/(main)/studio"), ...sources("app/(main)/settings"), ...sources("components/app-shell")]) {
    assert.doesNotMatch(read(file), /UserButton/, file);
  }
  assert.match(read("components/app-shell/app-header.tsx"), /<UserProfile socialHref=/);
});

test("only the shared header mounts Mac status, and only the chip requests it", () => {
  const files = [...sources("app/(main)"), ...sources("components")];
  const callers = (pattern: RegExp) => files.filter(file => pattern.test(read(file)));
  assert.deepEqual(callers(/<MacStatusSlot[\s>]/), ["components/app-shell/app-header.tsx"]);
  assert.deepEqual(callers(/\/studio\/mac-status\/api/), ["components/app-shell/mac-chip.tsx"]);
  assert.deepEqual(callers(/<MacChip[\s>]/), ["components/app-shell/mac-chip.tsx"]);
  assert.deepEqual(callers(/\bComputerReadiness\b|computer-readiness\.tsx|summarizeComputerReadiness/), []);
  const deviceReads = callers(/\bgetStudioDevices\b/);
  assert.ok(deviceReads.length > 0);
  assert.ok(deviceReads.every(file => file.startsWith("app/(main)/settings/")));
  const storyboard = read("app/(main)/studio/_components/workspace/storyboard-drawing-status.tsx");
  assert.doesNotMatch(storyboard, /last heartbeat|\(online\)/);
  assert.match(storyboard, /previews ready|Waiting for your Mac to reconnect/);
  assert.doesNotMatch(read("components/ai-usage/subscriptions.tsx"), /Mac is offline/);
  assert.doesNotMatch(read("app/(main)/dearbuild/workspace.tsx"), /Mac connected|Mac offline/);
});

test("Mac control requires an authorized admin membership on the current edition's own host", async () => {
  for (const app of ["estio", "substo"]) {
    let host = app;
    let actor: object | null = null;
    const calls: unknown[][] = [];
    let completeSnapshot: (snapshot: string) => void = () => {};
    const snapshot = new Promise<string>(resolve => { completeSnapshot = resolve; });
    const { getAppShellData } = uiModule("components/app-shell/app-shell-data.ts", {
      "@clerk/nextjs/server": { auth: async () => ({ userId: "user", sessionId: "session", actor }) },
      "@/lib/auth/host-brand": { getHostBrandConfig: () => ({}), resolveHostBrand: () => host },
      "next/headers": { headers: async () => new Map() },
      "@/lib/location-config/service": { getLocationConfig: async () => null },
      "@/lib/ai/usage-summary-scope": { canAccessAiUsageView: () => true },
      "@/lib/auth/platform-access": { getPlatformAdminContext: async () => null },
      "@/lib/studio/workspace/mac-status-server": { getMacConnectionStatus: (...args: unknown[]) => { calls.push(args); return snapshot; } },
    });
    const location = { id: "a", authRealm: app, access: "member" };
    const load = (overrides = {}, impersonation: object | null = null, studioLocationId: string | null = null) => getAppShellData({
      app, studioLocationId, impersonation,
      resolution: { status: "authorized", role: "ADMIN", clerkUserId: "user", availableLocations: [], location, ...overrides },
    });
    const data = await load();
    assert.equal(data.macStatus.sessionId, "session");
    assert.deepEqual(calls, [["a", "session"]]);
    completeSnapshot("connected");
    assert.equal(await data.macStatus.snapshot, "connected");
    for (const override of [{ clerkUserId: null }, { clerkUserId: "another-user" }, { status: "unauthenticated" }, { role: "MEMBER" }, { location: null },
      { location: { ...location, access: "platform" } }, { location: { ...location, authRealm: "other" } }]) {
      assert.equal((await load(override)).macStatus, null);
    }
    assert.equal((await load({}, { sessionId: "support" })).macStatus, null);
    assert.equal((await load({}, null, "other")).macStatus, null);
    assert.equal(data.impersonating, false);
    actor = { sub: "support" };
    assert.equal((await load()).impersonating, true);
    assert.equal((await load()).macStatus, null);
    actor = null;
    host = "tenant";
    assert.equal((await load()).macStatus, null);
    assert.equal(calls.length, 1);
  }
});

test("AI settings keeps the Conversations editor open in both editions only on that page", () => {
  let pathname = "/settings/conversations";
  let realm = "estio";
  const { settingsNavGroup } = uiModule("components/app-shell/product-config.ts", {
    "@/app/(main)/settings/_components/settings-icons": { settingsIcons: {} },
  });
  const { AdminNavigationGroups } = uiModule("app/(main)/admin/_components/admin-navigation.tsx", {
    "./crm-realm": { useCrmRealm: () => realm },
    "@/lib/auth/substo-crm-policy": { isSubstoCrmPage: () => true },
    "next/navigation": { usePathname: () => pathname }, "next/link": "a", clsx: () => "",
  });
  const group = settingsNavGroup([{ href: "/settings/ai", label: "AI" }]);
  for (realm of ["estio", "substo"]) {
    for (const variant of ["desktop", "mobile"]) {
      const tree = AdminNavigationGroups({ variant, groups: [{ items: group.items }] });
      const links: any[] = [];
      walk(tree, node => { if (node.type.name === "AdminNavLink") links.push(node); });
      assert.equal(links.length, 2);
      for (const link of links) {
        for (pathname of ["/settings/conversations", "/settings/team"]) {
          const href = link.props.item.href;
          const keep = pathname === "/settings/conversations" && href === "/settings/ai";
          const anchors: any[] = [];
          walk(link.type(link.props), node => { if (node.type === "a") anchors.push(node.props); });
          assert.equal(anchors.length, 1);
          assert.equal(anchors[0].target, keep ? "_blank" : undefined);
          assert.equal(anchors[0].rel, keep ? "noopener noreferrer" : undefined);
        }
      }
    }
  }
});
