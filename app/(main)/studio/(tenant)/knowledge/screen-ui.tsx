import type { ComponentProps, ComponentType, ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpenText, ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { knowledgeCitationHref, youtubeCitationHref } from "@/lib/studio/citation-navigation";
import { evidenceHref } from "@/lib/studio/knowledge-evidence-policy";
import { EvidenceLink } from "./evidence/evidence-link";
import { safeStudioSourceUrl } from "@/lib/studio/library-policy";
import { canonicalYoutubeVideo, formatTimestamp } from "@/lib/studio/video-transcription-policy";
import type { KnowledgeAuthority } from "@/lib/studio/knowledge-base-policy";
import type { KnowledgeScreenEvidence } from "@/lib/studio/knowledge-screens-data";

export const screenClass = "mx-auto w-full min-w-0 max-w-6xl space-y-5 px-4 py-5 md:px-8 md:py-7";
export const cardClass = "min-w-0 rounded-xl border bg-card p-4 text-card-foreground sm:p-5";
export const linkClass = "text-primary underline-offset-4 hover:underline focus-visible:underline";
export const disclosureClass = "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden";
export const disclosureIcon = <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />;

export function KnowledgeNav({ current }: { current: "subjects" | "takeaways" }) {
  const links = [
    ["subjects", "/studio/knowledge", "Subjects"],
    ["takeaways", "/studio/knowledge?view=takeaways", "All takeaways"],
  ] as const;
  return <nav aria-label="Knowledge" className="flex flex-wrap gap-x-4 border-b sm:gap-x-6">
    {links.map(([key, href, label]) => <SectionLink key={key} href={href} current={key === current}>
      {label}
    </SectionLink>)}
  </nav>;
}

export function SectionLink({ href, current, children }: { href: string; current: boolean; children: ReactNode }) {
  return <Link href={href} aria-current={current ? "page" : undefined} className={cn(
    "-mb-px inline-flex min-h-11 items-center border-b-2 px-1 text-sm font-medium hover:text-foreground",
    current ? "border-primary text-foreground" : "border-transparent text-muted-foreground",
  )}>{children}</Link>;
}

export function EmptyKnowledge({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <section className={cn(cardClass, "flex flex-col items-start gap-2 border-dashed py-6")}>
    <BookOpenText className="size-5 text-muted-foreground" aria-hidden="true" />
    <h2 className="font-semibold">{title}</h2>
    {children ? <p className="text-sm text-muted-foreground">{children}</p> : null}
    {action ? <div className="mt-1">{action}</div> : null}
  </section>;
}

export function KnowledgePagination({ page, hasNext, href, link: PageLink = Link }: { page: number; hasNext: boolean; href: (page: number) => string; link?: ComponentType<ComponentProps<typeof Link>> }) {
  if (page === 0 && !hasNext) return null;
  return <nav aria-label="Pages" className="flex flex-wrap items-center gap-4 text-sm">
    {page > 0 ? <PageLink className={cn(linkClass, "inline-flex min-h-11 items-center gap-1")} href={href(page - 1)}><ArrowLeft className="size-4" aria-hidden="true" /> Previous</PageLink> : null}
    <span className="text-muted-foreground">Page {page + 1}</span>
    {hasNext ? <PageLink className={cn(linkClass, "inline-flex min-h-11 items-center gap-1")} href={href(page + 1)}>Next <ArrowRight className="size-4" aria-hidden="true" /></PageLink> : null}
  </nav>;
}

export function AuthorityBadge({ authority }: { authority: KnowledgeAuthority | null }) {
  return <Badge variant="outline" className="capitalize">{authority ?? "Unclassified"}</Badge>;
}

const normalizeQuote = (value: string) => value.normalize("NFKC").toLowerCase()
  .replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

export function EvidenceQuote({ evidence, sourceDetails, statement }: {
  evidence: KnowledgeScreenEvidence; sourceDetails?: ReactNode; statement?: string;
}) {
  const { citation, title, authority, sourceId, id, statementId, revision } = evidence;
  const quote = typeof citation.quote === "string" ? citation.quote : null;
  const rawTime = citation.start_sec;
  const time = typeof rawTime === "number" || (typeof rawTime === "string" && rawTime.trim()) ? Number(rawTime) : NaN;
  const start = Number.isFinite(time) && time >= 0 ? time : null;
  const url = safeStudioSourceUrl(citation.source_url) ?? safeStudioSourceUrl(evidence.sourceUrl);
  const video = canonicalYoutubeVideo(url);
  const timedUrl = start !== null && video ? youtubeCitationHref(video.url, start) : null;
  // A saved citation has one destination: the saved evidence viewer. A source without one opens its Library record.
  const viewerHref = id && statementId && revision ? evidenceHref(statementId, revision, id) : null;
  const savedHref = viewerHref ?? (evidence.savedSource && sourceId ? id ? knowledgeCitationHref(sourceId, id) : `/studio/library/${sourceId}` : null);
  const open = (className: string, children: ReactNode) => viewerHref
    ? <EvidenceLink openerId={`evidence-open-${id}`} href={viewerHref} className={className}>{children}</EvidenceLink>
    : <Link href={savedHref!} className={className}>{children}</Link>;
  const normalizedStatement = statement ? normalizeQuote(statement) : "";
  if (quote && normalizedStatement && normalizeQuote(quote).includes(normalizedStatement)) {
    const label = `${title} · ${authority ? authority[0].toUpperCase() + authority.slice(1) : "Unclassified"}`;
    const href = savedHref ?? timedUrl ?? url;
    return <li>{viewerHref ? <EvidenceLink openerId={`evidence-open-${id}`} className="studio-chip" href={viewerHref}>{label}</EvidenceLink>
      : href ? <Link className="studio-chip" href={href}>{label}</Link> : <span className="studio-chip">{label}</span>}</li>;
  }
  return <li className="space-y-1 break-words border-l-2 border-border pl-3 text-sm">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {savedHref ? open(cn(linkClass, "min-w-0 max-w-full break-words font-medium"), title)
        : url ? <a href={url} target="_blank" rel="noreferrer" className={cn(linkClass, "min-w-0 max-w-full break-words font-medium")}>{title}</a>
        : <span className="min-w-0 max-w-full break-words font-medium">{title}</span>}
      <AuthorityBadge authority={authority} />
      {citation.unverified_by_code === true && <Badge variant="outline">Unverified by code</Badge>}
      {citation.evidence_role === "proof" || citation.evidence_role === "explanation"
        ? <Badge variant="secondary" className="capitalize">{citation.evidence_role}</Badge> : null}
      {sourceDetails}
    </div>
    {quote ? <blockquote className="whitespace-pre-wrap leading-relaxed">{quote}</blockquote> : null}
    {citation.type === "profile" && typeof citation.path === "string" && <p className="text-xs text-muted-foreground">
      Business profile · <code>{citation.path}</code>
    </p>}
    {typeof citation.pathLine === "string" && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
      Verified in <code>{citation.pathLine}</code>
    </p>}
    {typeof citation.conversationAt === "string" && <p className="text-xs text-muted-foreground">
      {citation.speaker === "user" || citation.role === "owner" ? "Owner message" : "Agent response"} · <KnowledgeDate value={citation.conversationAt} />
    </p>}
    {timedUrl ? <a href={timedUrl} target="_blank" rel="noreferrer" className={cn(linkClass, "inline-flex min-h-8 items-center")}>Open at {formatTimestamp(start!)}</a>
      : start !== null ? <span className="text-muted-foreground">{formatTimestamp(start)}</span> : null}
  </li>;
}

export function KnowledgeDate({ value }: { value: string }) {
  return <time dateTime={value}>{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value))}</time>;
}
