import Link from "next/link";
import { redirect } from "next/navigation";
import { BarChart3, LineChart, MousePointerClick, Search, UsersRound } from "lucide-react";
import { getAnalyticsDashboard, parseAnalyticsRange } from "@/lib/analytics/dashboard";
import { auth } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { getLocationContext } from "@/lib/auth/location-context";
import { EmptyState, FormPage } from "@/components/form/content";
import { formButtonClass } from "@/components/form/button";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";

type PageProps = {
  searchParams: Promise<{ range?: string }>;
};

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

function formatPercent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

/** Day keys are calendar days (UTC buckets), so they format in UTC and never shift to the previous day. */
function formatDay(value: string) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(value));
}

function StatTile({ title, value, caption, icon: Icon }: { title: string; value: string; caption: string; icon: typeof UsersRound }) {
  return (
    <div className="fm-panel" style={{ gap: "0.2rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
        <p className="fm-meta">{title}</p>
        <Icon aria-hidden="true" style={{ width: "1.1rem", height: "1.1rem", color: "var(--form-muted)" }} />
      </div>
      <p style={{ font: "650 1.75rem/1.1 var(--form-font)", letterSpacing: "-0.02em" }}>{value}</p>
      <p className="fm-meta">{caption}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="fm-panel" style={{ gap: "0.75rem", padding: "1.1rem 1.25rem", alignContent: "start" }}><h2 className="fm-h3">{title}</h2>{children}</section>;
}

function Row({ children }: { children: React.ReactNode }) {
  return <li style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", padding: "0.6rem 0", borderTop: "1px solid color-mix(in srgb, var(--form-ink) 8%, transparent)" }}>{children}</li>;
}

const list = { listStyle: "none", margin: 0, padding: 0 } as const;
const grid2 = { display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 22rem), 1fr))" } as const;

export default async function AnalyticsPage({ searchParams }: PageProps) {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in");

  const params = await searchParams;
  const range = parseAnalyticsRange(params.range);
  const dashboard = await getAnalyticsDashboard(range);

  if (!dashboard) {
    return (
      <FormPage width="narrow">
        <EmptyState
          title="Analytics is for Location admins"
          action={<Link href="/admin" className={formButtonClass({ variant: "surface" })}>Back to the dashboard</Link>}
        >
          This report shows business performance and lead conversion. Ask a Location admin to give you admin access.
        </EmptyState>
      </FormPage>
    );
  }

  const location = await getLocationContext();
  const timeZone = location?.id ? (await db.location.findUnique({ where: { id: location.id }, select: { timeZone: true } }))?.timeZone ?? null : null;
  const maxDaily = Math.max(...dashboard.daily.map((day) => day.pageViews), 1);

  return (
    <FormPage width="page">
      <header className="fm-page-head">
        <div style={{ display: "grid", gap: "0.25rem" }}>
          <h1 className="fm-title fm-title--compact">Analytics</h1>
          <p className="fm-meta">Visitors, traffic sources, listings, conversions and team usage for the whole Location.</p>
        </div>
        <nav className="fm-tabs" aria-label="Date range">
          {([7, 30, 90] as const).map((days) => (
            <Link key={days} href={`/admin/analytics?range=${days}`} className="fm-tab" aria-current={range === days ? "page" : undefined}>Last {days} days</Link>
          ))}
        </nav>
      </header>

      <div style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "repeat(auto-fit, minmax(10.5rem, 1fr))" }}>
        <StatTile title="Visitors" value={formatNumber(dashboard.totals.visitors)} caption={`${formatNumber(dashboard.totals.sessions)} sessions`} icon={UsersRound} />
        <StatTile title="Page views" value={formatNumber(dashboard.totals.pageViews)} caption={`${formatNumber(dashboard.totals.propertyViews)} listing views`} icon={LineChart} />
        <StatTile title="Searches" value={formatNumber(dashboard.totals.searches)} caption={`${formatNumber(dashboard.totals.favorites)} favorite actions`} icon={Search} />
        <StatTile title="Inquiries" value={formatNumber(dashboard.totals.inquiries)} caption={`${formatPercent(dashboard.totals.conversionRate)} conversion rate`} icon={MousePointerClick} />
        <StatTile title="Team usage" value={formatNumber(dashboard.totals.adminEvents)} caption="Admin page and feature events" icon={BarChart3} />
      </div>

      <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 24rem), 1fr))" }}>
        <Section title="Traffic over time">
          {dashboard.daily.length ? (
            <div style={{ overflowX: "auto", paddingBottom: "0.5rem" }}>
              <ol style={{ ...list, display: "flex", alignItems: "flex-end", gap: "0.5rem", height: "13rem", minWidth: `${Math.max(dashboard.daily.length * 32, 320)}px` }} aria-label="Daily public page views">
                {dashboard.daily.map((day) => (
                  <li key={day.date} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.4rem", flex: "1 1 0", minWidth: 0 }}>
                    <span className="fm-sr">{formatDay(day.date)}: {formatNumber(day.pageViews)} page views</span>
                    <div aria-hidden="true" style={{ display: "flex", alignItems: "flex-end", width: "100%", height: "10rem", padding: "0 0.2rem", borderRadius: "var(--form-radius-chip)", background: "color-mix(in srgb, var(--form-ink) 6%, transparent)" }}>
                      <div style={{ width: "100%", borderRadius: "4px", background: "var(--form-ink)", height: `${Math.max((day.pageViews / maxDaily) * 100, day.pageViews ? 4 : 0)}%` }} />
                    </div>
                    <span aria-hidden="true" className="fm-meta" style={{ whiteSpace: "nowrap", fontSize: "0.7rem" }}>{formatDay(day.date)}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : <p className="fm-meta">No traffic recorded for this range yet.</p>}
        </Section>

        <Section title="Traffic sources">
          {dashboard.sources.length ? (
            <ul style={list}>{dashboard.sources.map((source) => (
              <Row key={`${source.source}:${source.medium}`}>
                <div style={{ minWidth: 0 }}><p style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{source.source}</p><p className="fm-meta">{source.medium}</p></div>
                <div style={{ textAlign: "right" }}><p style={{ fontWeight: 600 }}>{formatNumber(source.sessions)} sessions</p><p className="fm-meta">{formatNumber(source.conversions)} conversions</p></div>
              </Row>
            ))}</ul>
          ) : <p className="fm-meta">No source data yet.</p>}
        </Section>
      </div>

      <div style={grid2}>
        <Section title="Top properties">
          {dashboard.topProperties.length ? (
            <ul style={list}>{dashboard.topProperties.map((property) => (
              <Row key={property.propertyId}>
                <div style={{ minWidth: 0 }}><p style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{property.title}</p><p className="fm-meta" style={{ overflowWrap: "anywhere" }}>{property.slug || property.propertyId}</p></div>
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "0.3rem" }}>
                  <span className="fm-tag">{formatNumber(property.views)} views</span>
                  <span className={property.inquiries ? "fm-tag fm-tag--ok" : "fm-tag"}>{formatNumber(property.inquiries)} leads</span>
                </div>
              </Row>
            ))}</ul>
          ) : <p className="fm-meta">No property views yet.</p>}
        </Section>

        <Section title="Top pages">
          {dashboard.topPages.length ? (
            <ul style={list}>{dashboard.topPages.map((page) => (
              <Row key={page.path}><span style={{ overflowWrap: "anywhere", fontWeight: 600 }}>{page.path}</span><span className="fm-tag">{formatNumber(page.views)} views</span></Row>
            ))}</ul>
          ) : <p className="fm-meta">No page views yet.</p>}
        </Section>
      </div>

      <div style={grid2}>
        <Section title="Recent conversions">
          {dashboard.recentConversions.length ? (
            <ul style={list}>{dashboard.recentConversions.map((event) => (
              <li key={`${event.occurredAt}:${event.eventName}:${event.path}`} style={{ padding: "0.6rem 0", borderTop: "1px solid color-mix(in srgb, var(--form-ink) 8%, transparent)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem" }}>
                  <span style={{ fontWeight: 600 }}>{event.eventName === "lead_inquiry_success" ? "Inquiry" : "Saved search"}</span>
                  <span className="fm-meta"><StudioTime value={event.occurredAt} timeZone={timeZone} style="short" /></span>
                </div>
                <p className="fm-meta" style={{ overflowWrap: "anywhere" }}>{[event.propertyTitle, event.contactName, event.path].filter(Boolean).join(" · ")}</p>
              </li>
            ))}</ul>
          ) : <p className="fm-meta">No conversions yet.</p>}
        </Section>

        <Section title="Team usage">
          {dashboard.adminUsage.length ? (
            <ul style={list}>{dashboard.adminUsage.map((item) => (
              <Row key={item.path}><span style={{ overflowWrap: "anywhere", fontWeight: 600 }}>{item.path}</span><span className="fm-tag">{formatNumber(item.events)} events</span></Row>
            ))}</ul>
          ) : <p className="fm-meta">No admin usage yet.</p>}
        </Section>
      </div>
    </FormPage>
  );
}
