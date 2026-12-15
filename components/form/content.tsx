import Image from "next/image";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ForcedState } from "./button";

/**
 * Subject artwork: optimised static 3D renders in public/images/form (560 px WebP, about 30–40 KB each).
 * Add a new one here with its file; never inline artwork as base64. Decorative: the subject name carries the meaning.
 */
export const formArtwork = {
  stack: { src: "/images/form/stack.webp", tint: "blue" },
  arch: { src: "/images/form/arch.webp", tint: "warm" },
} as const;
export type ArtworkName = keyof typeof formArtwork;

export function SubjectArtwork({ name, size = 235, className, priority }: { name: ArtworkName; size?: number; className?: string; priority?: boolean }) {
  return <span className={cn("fm-art", className)} aria-hidden="true">
    <Image src={formArtwork[name].src} alt="" width={560} height={560} sizes={`${size}px`} priority={priority} />
  </span>;
}

type CardBase = { title: string; meta: ReactNode; artwork?: ArtworkName; tint?: "blue" | "warm"; forceState?: ForcedState; disabled?: boolean };

/** A subject on the home screen: pale tile, bold title, counts, 3D artwork that drifts on hover, arrow top right. */
export function SubjectCard({ title, meta, artwork, tint, forceState, disabled, className, href, ...props }:
  CardBase & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "title">) {
  const tone = tint ?? (artwork ? formArtwork[artwork].tint : "blue");
  return <a {...props} href={disabled ? undefined : href} aria-disabled={disabled || undefined} data-force={forceState}
    className={cn("fm-card", tone === "warm" && "fm-card--warm", className)}>
    <h3>{title}</h3>
    <span className="fm-card-meta">{meta}</span>
    <span className="fm-card-jump" aria-hidden="true"><ArrowUpRight /></span>
    {artwork && <SubjectArtwork name={artwork} />}
  </a>;
}

type RowBase = { symbol?: ReactNode; title: ReactNode; sub?: ReactNode; time?: ReactNode; forceState?: ForcedState; disabled?: boolean };
function RowBody({ symbol, title, sub, time }: RowBase) {
  return <>
    {symbol ? <span className="fm-row-symbol" aria-hidden="true">{symbol}</span> : <span />}
    <span className="fm-row-main"><span className="fm-row-title">{title}</span>{sub && <span className="fm-row-sub">{sub}</span>}</span>
    {time ? <span className="fm-row-time">{time}</span> : <span />}
    <ChevronRight className="fm-row-chevron" aria-hidden="true" />
  </>;
}

/** A row in a list (Latest changes, search results): symbol, title, context, time, chevron. A link. */
export function ListRow({ symbol, title, sub, time, forceState, disabled, className, href, ...props }: RowBase & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "title">) {
  return <a {...props} href={disabled ? undefined : href} aria-disabled={disabled || undefined} data-force={forceState} className={cn("fm-row", className)}>
    <RowBody symbol={symbol} title={title} sub={sub} time={time} />
  </a>;
}

/** The same row as a button, for rows that open something in place. */
export function ListRowButton({ symbol, title, sub, time, forceState, className, ...props }: RowBase & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title">) {
  return <button type="button" {...props} data-force={forceState} className={cn("fm-row", className)}>
    <RowBody symbol={symbol} title={title} sub={sub} time={time} />
  </button>;
}

/** A citation number. Always says which source it opens; the number alone is not a label. */
export function Citation({ n, source, href, onClick, forceState }: { n: number; source: string; href?: string; onClick?: () => void; forceState?: ForcedState }) {
  const label = `Source ${n}: ${source}`;
  return href
    ? <a className="fm-cite" href={href} aria-label={label} title={source} data-force={forceState}>{n}</a>
    : <button type="button" className="fm-cite" onClick={onClick} aria-label={label} title={source} data-force={forceState}>{n}</button>;
}

/** A statement: topic label, headline with citations, bullets ("Label — one sentence"), then its links. */
export function StatementBlock({ topic, headline, bullets, links }: {
  topic?: string; headline: ReactNode; bullets?: { label: string; text: ReactNode }[]; links?: ReactNode;
}) {
  return <article className="fm-statement">
    {topic && <p className="fm-meta">{topic}</p>}
    <h3 className="fm-h3">{headline}</h3>
    {bullets && bullets.length > 0 && <ul>{bullets.map(b => <li key={b.label}><b>{b.label}</b> — {b.text}</li>)}</ul>}
    {links && <div className="fm-statement-links">{links}</div>}
  </article>;
}

export type RailGroup = { label?: string; items: { id: string; label: ReactNode; current?: boolean; marked?: boolean; icon?: ReactNode; onSelect?: () => void }[] };

/** The subject outline rail: groups of topics, the current one filled, a dot on topics with work waiting. */
export function OutlineRail({ label, groups }: { label: string; groups: readonly RailGroup[] }) {
  return <nav aria-label={label} className="fm-rail">
    {groups.map((g, gi) => <div key={g.label ?? gi} className="fm-rail">
      {g.label && <p className="fm-rail-group">{g.label}</p>}
      {g.items.map(item => <button key={item.id} type="button" className="fm-rail-item" aria-current={item.current ? "location" : undefined} onClick={item.onSelect}>
        {item.icon}{item.label}{item.marked && <><span className="fm-dot" aria-hidden="true" /><span className="fm-sr">, waiting for review</span></>}
      </button>)}
    </div>)}
  </nav>;
}

/**
 * A notification in the bell list. Unread shows a blue dot and bold title; the whole item opens its target.
 * With `href` it is a link; without, a button for items that open in place.
 */
export function NotificationItem({ title, context, time, read, href, forceState, className, ...props }:
  { title: ReactNode; context: ReactNode; time: ReactNode; read?: boolean; forceState?: ForcedState } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "title">) {
  const body = <>
    <span className="fm-notice-dot" aria-hidden="true" />
    <span className="fm-row-main">
      <span className="fm-notice-title">{read ? null : <span className="fm-sr">Unread: </span>}{title}</span>
      <span className="fm-row-sub">{context}</span>
    </span>
    <span className="fm-row-time">{time}</span>
  </>;
  const shared = { "data-read": read ? "true" : undefined, "data-force": forceState, className: cn("fm-notice", className) };
  return href !== undefined
    ? <a {...props} href={href} {...shared}>{body}</a>
    : <button type="button" {...(props as unknown as ButtonHTMLAttributes<HTMLButtonElement>)} {...shared}>{body}</button>;
}

/** A genuinely empty collection: what is missing, why it matters, and one action. */
export function EmptyState({ title, children, action, artwork }: { title: string; children?: ReactNode; action?: ReactNode; artwork?: ArtworkName }) {
  return <section className="fm-empty" aria-label={title}>
    {artwork && <SubjectArtwork name={artwork} size={96} />}
    <h2 className="fm-h3">{title}</h2>
    {children && <p className="fm-body">{children}</p>}
    {action}
  </section>;
}
