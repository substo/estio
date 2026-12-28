"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Bookmark, Globe, Instagram, Users, Youtube, Music2, Facebook, Linkedin } from "lucide-react";
import { LibraryItemActions } from "./library-item-menu";
import { libraryPresentation, platformLabels, type LibraryPlatform } from "@/lib/studio/library-presentation";

export interface LibraryCardRecord {
  id: string; kind: string; title: string; source_url: string | null; summary: string | null;
  approved: boolean; archived: boolean; payload?: Record<string, unknown>;
}
export function LibraryPlatformIcon({ platform }: { platform: LibraryPlatform }) {
  if (platform === "x") return <span aria-hidden="true" className="text-xs font-semibold">𝕏</span>;
  const Icon = { youtube: Youtube, instagram: Instagram, tiktok: Music2, facebook: Facebook, linkedin: Linkedin, x: Globe, other: Globe }[platform];
  return <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />;
}
function SourceImage({ src, title, channel }: { src: string | null; title: string; channel: boolean }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`h-full w-full ${channel ? "object-cover" : "object-contain"}`} />;
  return <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-form-tile-blue text-form-muted">{channel ? <Users aria-hidden="true" className="h-7 w-7" /> : <Bookmark aria-hidden="true" className="h-7 w-7" />}<span className="max-w-full truncate px-4 text-xs">{title}</span></div>;
}
export function LibraryCard({ record, locationId, monitoring, picking }: { picking?: boolean; record: LibraryCardRecord; locationId?: string; monitoring?: ReactNode }) {
  const item = libraryPresentation(record);
  const channel = record.kind === "channel";
  const media = <SourceImage key={item.thumbnail} src={picking ? null : item.thumbnail} title={record.title} channel={channel} />;
  const mediaClass = channel ? "fm-source-media !h-20 !w-20 shrink-0 rounded-full" : `fm-source-media ${item.portrait ? "aspect-[9/16]" : item.square ? "aspect-square" : "aspect-video"}`;
  return <article className={`fm-source-card ${channel ? "fm-source-card--row" : ""}`}>
    {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${record.title} on ${platformLabels[item.platform]} (new tab)`} className={mediaClass}>
      {media}{!channel ? <><span className="fm-chip-label left-3 top-3">{item.portrait ? "Short video" : item.platform === "youtube" ? "Video" : "Post"}</span><span className="fm-chip-label bottom-3 right-3 !p-2"><ArrowUpRight aria-hidden="true" className="size-4" /></span></> : null}
    </a> : <div className={mediaClass}>{media}</div>}
    <div className={`min-w-0 space-y-2.5 ${channel ? "flex-1" : "p-4"}`}>
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-form-muted"><LibraryPlatformIcon platform={item.platform} /><span>{platformLabels[item.platform]}</span>{item.creator ? <><span aria-hidden="true">·</span><span className="truncate">{item.creator}</span></> : null}</div>
      <h3 className="fm-h4 [overflow-wrap:anywhere]"><Link href={`/studio/library/${record.id}`} className="line-clamp-2 rounded-sm hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent">{record.title}</Link></h3>
      {item.summary ? <div className="space-y-1"><p className="text-xs font-medium text-form-muted">{item.summaryLabel}</p><p className="line-clamp-3 whitespace-pre-line text-sm leading-relaxed text-form-muted">{item.summary}</p></div> : null}
      {item.statusMessage ? <p className="text-xs leading-relaxed text-form-muted">{item.statusMessage}</p> : !item.summary ? <p className="text-xs text-form-muted">{item.summaryStatus === "failed" ? "Summary unavailable" : "No summary yet"}</p> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-form-muted"><Link href={`/studio/library/${record.id}`} className="fm-link">Details & notes</Link>{channel ? <span>Watched channel</span> : null}{record.archived ? <span>Archived</span> : null}{locationId ? <LibraryItemActions className="ml-auto" locationId={locationId} recordId={record.id} title={record.title} archived={record.archived} /> : null}</div>
      {monitoring}
    </div>
  </article>;
}
export function LibraryCards({ records, channels = false, locationId, monitoring, picking }: { picking?: boolean; records: LibraryCardRecord[]; channels?: boolean; locationId?: string; monitoring?: Record<string, ReactNode> }) {
  if (channels) return <div className="grid gap-4 md:grid-cols-2">{records.map(record => <LibraryCard picking={picking} key={record.id} record={record} locationId={locationId} monitoring={monitoring?.[record.id]} />)}</div>;
  const landscape = records.filter(record => !libraryPresentation(record).portrait);
  const portrait = records.filter(record => libraryPresentation(record).portrait);
  return <div className="space-y-8">
    {landscape.length ? <section aria-label="Videos and posts" className="space-y-3"><div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">{landscape.map(record => <LibraryCard picking={picking} key={record.id} record={record} locationId={locationId} />)}</div></section> : null}
    {portrait.length ? <section aria-label="Short videos and reels" className="space-y-3"><h2 className="fm-h4 text-form-muted">Shorts & reels</h2><div className="grid items-start gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">{portrait.map(record => <LibraryCard picking={picking} key={record.id} record={record} locationId={locationId} />)}</div></section> : null}
  </div>;
}
