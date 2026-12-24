import type { Metadata } from "next";
import { Building2, ContactRound, House, UsersRound } from "lucide-react";
import db from "@/lib/db";
import { FormPage, EmptyState } from "@/components/form";
import { FormButtonLink } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { MemberLookup } from "./_components/member-lookup";
import { DeleteLocationDialog } from "./_components/delete-location-dialog";

const PAGE_SIZE = 20;

export const metadata: Metadata = { title: "Platform overview" };

export default async function AdminPlatformPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; edition?: string; location?: string }> }) {
  const params = await searchParams;
  const [access] = await db.$queryRaw<{pending:number}[]>`select count(*)::int pending from access_request where state='pending'`;
  const query = String(params.q || "").trim().slice(0, 100);
  const requestedPage = Math.max(1, Number.parseInt(params.page || "1", 10) || 1);
  const edition: "estio" | "substo" | undefined = params.edition === "substo" || params.edition === "estio" ? params.edition : undefined;
  const selected = edition && typeof params.location === "string" && params.location.length <= 160 ? params.location : undefined;
  const where = { authRealm: edition, ...(selected ? { id:selected } : {}), ...(query ? { name: { contains: query, mode: "insensitive" as const } } : {}) };

  const [totalLocations, totalMemberships, totalContacts, totalProperties, filteredLocations] = await Promise.all([
    db.location.count(),
    db.userLocationRole.count(),
    db.contact.count(),
    db.property.count(),
    db.location.count({ where }),
  ]);
  const totalPages = Math.max(1, Math.ceil(filteredLocations / PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);
  const locations = await db.location.findMany({
    where,
    orderBy: [{ isPlatformMaster: "desc" }, { name: "asc" }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      name: true,
      authRealm: true,
      isPlatformMaster: true,
      ghlLocationId: true,
      whatsappPhoneNumberId: true,
      users: {
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { email: "asc" }],
        select: { id: true, email: true, name: true, firstName: true, lastName: true },
      },
      _count: {
        select: {
          users: true,
          contacts: true,
          properties: true,
          companies: true,
          projects: true,
          conversations: true,
          contentPages: true,
          blogPosts: true,
          mediaAssets: true,
          impersonationAudits: true,
          whatsappSessionAuthAuditEvents: true,
          publicSiteDomains: { where: { status: { not: "RELEASED" } } },
          whatsappChannels: true,
          whatsappWebBridgeSessions: true,
          smsRelayDevices: true,
        },
      },
    },
  });
  const locationIds = locations.map((location) => location.id);
  const activities = locationIds.length ? await db.locationSessionActivity.groupBy({
    by: ["locationId"],
    where: { locationId: { in: locationIds } },
    _max: { lastSeenAt: true },
  }) : [];
  const activityByLocation = new Map(activities.map((entry) => [entry.locationId, entry._max.lastSeenAt]));
  const pageHref = (target: number) => `/admin/platform?page=${target}${edition ? "&edition=" + edition : ""}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const stats = [
    { label: "Locations", value: totalLocations, icon: Building2 },
    { label: "Memberships", value: totalMemberships, icon: UsersRound },
    { label: "Contacts", value: totalContacts, icon: ContactRound },
    { label: "Properties", value: totalProperties, icon: House },
  ];

  const pagerLink = (target: number, label: string, disabled: boolean) => disabled
    ? <span className="fm-btn fm-btn--sm" aria-disabled="true" style={{ opacity: 0.5, pointerEvents: "none" }}>{label}</span>
    : <FormButtonLink size="sm" href={pageHref(target)}>{label}</FormButtonLink>;

  return (
    <FormPage width="page" className="space-y-6">
      <header className="fm-page-head">
        <div>
          <p className="fm-eyebrow">Estio platform</p>
          <h1 className="fm-title fm-title--compact">Platform overview</h1>
          <p className="fm-meta">Totals across all locations. Manage shared services for Estio and Substo.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <FormButtonLink size="sm" href="/admin/platform/access">Access requests · {access.pending} pending</FormButtonLink>
          <FormButtonLink href="/admin/platform/notifications">Email &amp; notifications</FormButtonLink>
          <FormButtonLink href="/admin/platform/health">System Health</FormButtonLink>
          <FormButtonLink href="/admin/platform/backups">Backups &amp; recovery</FormButtonLink>
          <FormButtonLink variant="primary" href="/dearbuild">Open DearBuild</FormButtonLink>
        </div>
      </header>

      <dl aria-label="Platform totals" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {stats.map(({ label, value, icon: Icon }) => (
          <div key={label} className="fm-set-stat" style={{ background: "var(--form-soft)" }}>
            <dt className="flex items-center justify-between gap-2">{label}<Icon className="h-4 w-4" aria-hidden="true" /></dt>
            <dd className="tabular-nums">{value.toLocaleString()}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-3" aria-labelledby="location-breakdown-heading">
        <div>
          <h2 id="location-breakdown-heading" className="fm-h2">Locations</h2>
          <p className="fm-meta">{filteredLocations.toLocaleString()} {filteredLocations === 1 ? "location" : "locations"} · {edition ? edition === "estio" ? "Estio" : "Substo" : "All editions"}</p>
        </div>
        <form method="get" className="fm-platform-filter flex max-w-xl flex-wrap gap-2" role="search">
          <select aria-label="Filter locations by edition" className="fm-field" name="edition" defaultValue={edition ?? ""}>
            <option value="">All editions</option><option value="estio">Estio</option><option value="substo">Substo</option>
          </select>
          <label htmlFor="platform-location-search" className="fm-sr">Search locations</label>
          <input id="platform-location-search" name="q" type="search" defaultValue={query} placeholder="Location name" maxLength={100} className="fm-field min-w-0 flex-[1_1_12rem]" />
          <button type="submit" className="fm-btn">Search</button>
          {query || edition || selected ? <FormButtonLink variant="ghost" href="/admin/platform">Clear</FormButtonLink> : null}
        </form>
        <MemberLookup key={edition ?? "all"} edition={edition} />
        {locations.length === 0 ? (
          <EmptyState title={query || edition ? "No locations match" : "No locations yet"}>
            {query ? `Nothing matches "${query}". Try a shorter name.` : edition ? "Choose another edition to see other locations." : "Locations appear here once they are created."}
          </EmptyState>
        ) : (
          <div className="fm-table-wrap fm-platform-directory">
            <table className="fm-table">
              <caption className="fm-sr">Platform location statistics</caption>
              <thead>
                <tr><th scope="col">Location</th><th scope="col">Users</th><th scope="col">Contacts</th><th scope="col">Properties</th><th scope="col">Last active</th><th scope="col"><span className="fm-sr">Actions</span></th></tr>
              </thead>
              <tbody>
                {locations.map((location) => {
                  const locationName = location.name?.trim() || "Unnamed location";
                  const lastSeen = activityByLocation.get(location.id);
                  return (
                    <tr key={location.id}>
                      <td className="font-medium [overflow-wrap:anywhere]">
                        {locationName}
                        <span className="fm-tag ml-2">{location.authRealm === "substo" ? "Substo" : "Estio"}</span>
                        {location.isPlatformMaster ? <span className="fm-tag ml-2">Master</span> : null}
                      </td>
                      <td className="tabular-nums"><span className="fm-mobile-label" aria-hidden="true">Users</span>{location._count.users.toLocaleString()}</td>
                      <td className="tabular-nums"><span className="fm-mobile-label" aria-hidden="true">Contacts</span>{location._count.contacts.toLocaleString()}</td>
                      <td className="tabular-nums"><span className="fm-mobile-label" aria-hidden="true">Properties</span>{location._count.properties.toLocaleString()}</td>
                      <td className="fm-meta"><span className="fm-mobile-label" aria-hidden="true">Last active</span>{lastSeen ? <StudioTime value={lastSeen} /> : "No activity yet"}</td>
                      <td className="text-right">
                        <DeleteLocationDialog location={{
                            id: location.id,
                            name: locationName,
                            isPlatformMaster: location.isPlatformMaster,
                            users: location.users.map((user) => ({
                              id: user.id,
                              email: user.email,
                              label: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || user.email,
                            })),
                            counts: {
                              contacts: location._count.contacts,
                              properties: location._count.properties,
                              companies: location._count.companies,
                              projects: location._count.projects,
                              conversations: location._count.conversations,
                              pages: location._count.contentPages,
                              posts: location._count.blogPosts,
                              mediaAssets: location._count.mediaAssets,
                              retainedAudits: location._count.impersonationAudits + location._count.whatsappSessionAuthAuditEvents,
                              externalResources:
                                Number(Boolean(location.ghlLocationId))
                                + Number(Boolean(location.whatsappPhoneNumberId))
                                + location._count.publicSiteDomains
                                + location._count.whatsappChannels
                                + location._count.whatsappWebBridgeSessions
                                + location._count.smsRelayDevices,
                            },
                          }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <nav aria-label="Location pages" className="flex flex-wrap items-center justify-between gap-2">
          {pagerLink(page - 1, "Previous", page <= 1)}
          <span className="fm-meta">Page {page} of {totalPages}</span>
          {pagerLink(page + 1, "Next", page >= totalPages)}
        </nav>
      </section>
    </FormPage>
  );
}
