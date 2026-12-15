"use client";

import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { FormButton } from "./button";

/** "Review 3 of 12" with Prev / Next and close. Prev and Next disable at the ends; the page owns the keys (reviewKeyAction). */
export function ReviewBar({ position, total, onPrev, onNext, onClose, label = "Review" }: {
  position: number; total: number; onPrev: () => void; onNext: () => void; onClose?: () => void; label?: string;
}) {
  return <div className="fm-reviewbar" role="group" aria-label={`${label} navigation`}>
    <p className="fm-reviewbar-count" aria-live="polite">{label} {position} of {total}</p>
    <div className="fm-reviewbar-nav">
      <FormButton variant="surface" size="sm" onClick={onPrev} disabled={position <= 1} aria-keyshortcuts="ArrowLeft [" icon={<ArrowLeft aria-hidden="true" />}>Prev</FormButton>
      <FormButton variant="surface" size="sm" onClick={onNext} disabled={position >= total} aria-keyshortcuts="ArrowRight ]">Next<ArrowRight aria-hidden="true" /></FormButton>
      {onClose && <FormButton variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close review" aria-keyshortcuts="Escape" icon={<X aria-hidden="true" />} />}
    </div>
  </div>;
}

/** Before / After blocks. Colour is never the only signal: each block is labelled in text. */
export function DiffBlock({ kind, children }: { kind: "before" | "after"; children: ReactNode }) {
  return <section className={kind === "after" ? "fm-diff-block fm-diff-block--after" : "fm-diff-block"} aria-label={kind === "after" ? "After" : "Before"}>
    <p className="fm-diff-label" aria-hidden="true">{kind === "after" ? "+ After" : "– Before"}</p>
    <p>{children}</p>
  </section>;
}

export function Diff({ before, after }: { before?: ReactNode; after: ReactNode }) {
  return <div className="fm-diff">{before !== undefined && <DiffBlock kind="before">{before}</DiffBlock>}<DiffBlock kind="after">{after}</DiffBlock></div>;
}

/** Saved evidence: the exact quote, where it sits in its source, and a link to open the source. */
export function EvidenceCard({ quote, position, source }: { quote: ReactNode; position: ReactNode; source?: { label: string; href: string } }) {
  return <figure className="fm-evidence" style={{ margin: 0 }}>
    <div className="fm-evidence-head">
      <figcaption className="fm-eyebrow">Saved evidence</figcaption>
      {source && <a className="fm-link" href={source.href}>{source.label} ↗</a>}
    </div>
    <blockquote>“{quote}”</blockquote>
    <p className="fm-meta">{position}</p>
  </figure>;
}
