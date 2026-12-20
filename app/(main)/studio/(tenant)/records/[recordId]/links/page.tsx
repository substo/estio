import { studioRouteParams } from "@/lib/studio/route-context";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { listStudioRecordLinks } from "@/lib/studio/record-links";
import { recordLinkKind, recordLinkPage, type RecordLinkKind } from "@/lib/studio/record-link-policy";
import { StudioPageHeader } from "@/app/(main)/studio/_components/studio-page-header";
import { EmptyState, FormPage } from "@/components/form/content";
import { RecordLinkButton } from "./link-button";
const kindLabels: Record<string, string> = { reference: "Source", channel: "Channel", content: "Content" };
export const dynamic = "force-dynamic";
export default async function RecordLinksPage({ params, searchParams }: {
  params: Promise<{ recordId: string }>;
  searchParams: Promise<{ linksPage?: string | string[]; candidatesPage?: string | string[]; kind?: string | string[] }>;
}) {
  const { locationId, recordId } = await studioRouteParams(params);
  const query = await searchParams;
  const pages = { links: recordLinkPage(query.linksPage), candidates: recordLinkPage(query.candidatesPage) };
  const kind = recordLinkKind(query.kind);
  const result = await listStudioRecordLinks(locationId, recordId, pages, kind);
  if (!result) notFound();
  const canEdit = !(await auth()).actor;
  const root = `/studio`;
  const detail = `${root}/records/${result.record.id}/links`;
  const recordHref = (record: { id: string; kind: string }) => `${root}/${record.kind === "content" ? "content" : "library"}/${record.id}`;
  const href = (links: number, candidates: number, nextKind: RecordLinkKind = kind) => `${detail}?${new URLSearchParams({ linksPage: String(links), candidatesPage: String(candidates), kind: nextKind })}`;
  const row = (item: { id: string; title: string; kind: string; archived?: boolean }, action: React.ReactNode) => <li key={item.id} className="fm-panel" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.6rem 1rem", padding: "0.8rem 1.1rem" }}>
    <div style={{ minWidth: 0 }}><Link href={recordHref(item)} className="fm-link" style={{ overflowWrap: "anywhere" }}>{item.title}</Link><p className="fm-meta">{kindLabels[item.kind] ?? item.kind}{item.archived ? " · archived" : ""}</p></div>
    {action}
  </li>;
  const list = { display: "grid", gap: "0.5rem", margin: 0, padding: 0, listStyle: "none" } as const;
  return <FormPage width="form">
    <StudioPageHeader items={[{ label: result.record.title, href: recordHref(result.record) }, { label: "Linked records" }]}>
      <h1 className="fm-title fm-title--compact">Linked records</h1>
      <p className="fm-lead">Choose the records that “{result.record.title}” links to. Links go one way. Unlinking keeps both records and their original import history.</p>
      {!canEdit ? <p className="fm-meta">Return to your own account to change links.</p> : null}
    </StudioPageHeader>
    <section style={{ display: "grid", gap: "0.75rem" }} aria-labelledby="current-links">
      <h2 id="current-links" className="fm-h3">Current links</h2>
      {result.links.length ? <ul style={list}>{result.links.map(link => row(link, canEdit ? <RecordLinkButton key={`${link.id}:${result.record.version}`} locationId={result.access.locationId} sourceId={result.record.id} targetId={link.id} version={result.record.version} operation="remove" title={link.title} /> : null))}</ul>
        : <EmptyState title="No links yet">{pages.links > 0 ? "No more links on this page." : "Pick a record below to link it."}</EmptyState>}
      {pages.links > 0 || result.hasMoreLinks ? <nav aria-label="Current link pages" className="fm-decision">{pages.links > 0 ? <Link className="fm-btn fm-btn--sm" href={href(pages.links - 1, pages.candidates)}>Previous links</Link> : null}{result.hasMoreLinks ? <Link className="fm-btn fm-btn--sm" href={href(pages.links + 1, pages.candidates)}>More links</Link> : null}</nav> : null}
    </section>
    <section style={{ display: "grid", gap: "0.75rem" }} aria-labelledby="link-candidates">
      <h2 id="link-candidates" className="fm-h3">Choose a record</h2>
      <p className="fm-meta">You can add up to 100 outgoing links. Links that came from an import stay until you unlink them. Archived records are labeled and can still be linked.</p>
      <nav aria-label="Record types" className="fm-chips">
        {([ ["all", "All records"], ["reference", "Sources"], ["channel", "Channels"], ["content", "Content"] ] as const).map(([value, label]) => <Link key={value} href={href(pages.links, 0, value)} aria-current={kind === value ? "true" : undefined} className="fm-chip">{label}</Link>)}
      </nav>
      {result.candidates.length ? <ul style={list}>{result.candidates.map(candidate => row(candidate, candidate.linked ? <p className="fm-meta">Already linked</p> : canEdit ? <RecordLinkButton key={`${candidate.id}:${result.record.version}`} locationId={result.access.locationId} sourceId={result.record.id} targetId={candidate.id} version={result.record.version} operation="add" title={candidate.title} /> : null))}</ul>
        : <EmptyState title="No matching records">{pages.candidates > 0 ? "No more records on this page." : "Try another record type."}</EmptyState>}
      {pages.candidates > 0 || result.hasMoreCandidates ? <nav aria-label="Candidate pages" className="fm-decision">{pages.candidates > 0 ? <Link className="fm-btn fm-btn--sm" href={href(pages.links, pages.candidates - 1)}>Previous records</Link> : null}{result.hasMoreCandidates ? <Link className="fm-btn fm-btn--sm" href={href(pages.links, pages.candidates + 1)}>More records</Link> : null}</nav> : null}
    </section>
  </FormPage>;
}
