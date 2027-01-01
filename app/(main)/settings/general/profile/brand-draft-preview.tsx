import { useState } from "react";
import type { BrandDraft, DraftLink } from "@/lib/website/brand-draft";

function PreviewImage({ src, alt, cover }: { src: string; alt: string; cover?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (!src) return null;
  if (failed) return <p className="text-sm">Could not load {alt}.</p>;
  // Only after an explicit preview. Do not send private settings URLs to an image host or proxy through Next.
  return <img src={src} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)}
    className={cover ? "max-h-72 w-full object-contain" : "max-h-12 max-w-full object-contain"} />;
}

function Links({ title, links }: { title: string; links: DraftLink[] }) {
  if (!links.length) return null;
  return <ul aria-label={title} className="flex flex-wrap gap-4 text-sm">
    {links.map(({ label, href }, i) => <li key={i} className="min-w-0">
      <strong>{label}</strong><span className="block text-xs">{href}</span>
    </li>)}
  </ul>;
}

export function BrandDraftPreview({ draft }: { draft: BrandDraft }) {
  return <section aria-label="Private preview" className="grid gap-3 [overflow-wrap:anywhere]">
    <p className="fm-meta">Private preview. Links are inactive.</p>
    <div className="overflow-hidden rounded-xl border bg-white text-black">
      <div className="grid gap-3 p-4" style={{ borderTop: "6px solid " + draft.primary }}>
        <div className="flex flex-wrap items-center gap-3">
          <PreviewImage src={draft.logo} alt="Brand logo" />
          <strong>{draft.brandName || draft.name}</strong>
        </div>
        <Links title="Navigation" links={draft.navLinks} />
      </div>
      <div className="grid gap-3 border-y-4 p-5" style={{ borderColor: draft.accent }}>
        <PreviewImage src={draft.hero} alt={draft.heroAlt || "Cover image"} cover />
        <h2 className="text-2xl font-semibold">{draft.name}</h2>
        {draft.tagline && <strong>{draft.tagline}</strong>}
        <p className="whitespace-pre-wrap">{draft.description}</p>
      </div>
      <div className="grid gap-3 p-4" style={{ borderBottom: "6px solid " + draft.secondary }}>
        <Links title="Footer links" links={draft.footerLinks} />
        <Links title="Legal links" links={draft.legalLinks} />
        <p className="whitespace-pre-wrap text-sm">{draft.disclaimer}</p>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {[draft.primary, draft.secondary, draft.accent].map((colour, i) =>
        <span key={i} className="flex items-center gap-2"><span className="size-5 rounded border" style={{ backgroundColor: colour }} />{colour}</span>)}
      {draft.lightLogo && <div className="rounded bg-black p-2 text-white"><PreviewImage src={draft.lightLogo} alt="Light logo" /></div>}
      <PreviewImage src={draft.icon} alt="Brand icon" />
      <PreviewImage src={draft.favicon} alt="Favicon" />
    </div>
    {draft.voice && <p className="fm-body whitespace-pre-wrap"><strong>Brand voice</strong><br />{draft.voice}</p>}
  </section>;
}
