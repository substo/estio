import { z } from "zod";
import type { BusinessView } from "@/lib/business-profile/view";
import { safeImageUrl, siteLink } from "@/lib/substo-sites/policy";

export const brandDraftHref = "/settings/general/profile?draft=brand";

const text = z.string().trim().max(4000);
const colour = z.string().regex(/^#[0-9a-f]{6}$/i, "Enter a six-digit hex colour.");
const image = z.string().trim().max(2048).refine(value =>
  !value || (/^https:\/\//i.test(value) && !/[\s\\]/.test(value) && !!safeImageUrl(value)),
  "Enter an HTTPS image address without credentials.");
const link = z.object({
  label: z.string().trim().min(1, "Enter a link label.").max(150),
  href: z.string().trim().max(2048).refine(value => !!siteLink(value, ""),
    "Use a site path, fragment, HTTPS, mailto or tel address."),
}).strict();
const links = z.array(link).max(100);

export const draftSchema = z.object({
  name: z.string().trim().min(1, "Enter a business name.").max(150),
  description: text, brandName: text, tagline: text, voice: text,
  primary: colour, secondary: colour, accent: colour,
  logo: image, lightLogo: image, icon: image, favicon: image, hero: image, heroAlt: text,
  navLinks: links, footerLinks: links, legalLinks: links, disclaimer: text,
}).strict();

export type BrandDraft = z.infer<typeof draftSchema>;
export type DraftLink = BrandDraft["navLinks"][number];
export type DraftScope = { app: "estio" | "substo"; locationId: string; userId: string };
export type DraftSnapshot = { version: number; draft: BrandDraft };

const string = (value: unknown) => typeof value === "string" ? value : "";
const palette = (value: unknown, fallback: string) => colour.safeParse(value).success ? String(value) : fallback;

// Copy only editable public fields. Nested menu destinations become individual draft links.
function copyLinks(value: unknown, depth = 0): DraftLink[] {
  if (!Array.isArray(value) || depth > 5) return [];
  return value.flatMap(item => {
    const row = link.safeParse({ label: item?.label, href: item?.href });
    return [...(row.success && item?.type !== "category" ? [row.data] : []), ...copyLinks(item?.children, depth + 1)];
  }).slice(0, 100);
}

export function initialBrandDraft(profile: BusinessView, site: Record<string, any> = {}): BrandDraft {
  const logo = site.theme?.logo;
  return {
    name: profile.name ?? "", description: profile.summary ?? "", voice: profile.voice.instructions ?? "",
    brandName: string(logo?.textTop), tagline: string(logo?.textBottom) || profile.tagline || "",
    primary: palette(profile.colours.primary, "#000000"), secondary: palette(profile.colours.secondary, "#ffffff"),
    accent: palette(profile.colours.accent, "#f5f5f5"),
    logo: profile.logos.primary ?? "", lightLogo: profile.logos.light ?? "",
    icon: profile.logos.icon ?? "", favicon: profile.logos.favicon ?? "",
    hero: string(site.heroContent?.backgroundImage), heroAlt: string(site.heroContent?.alt),
    navLinks: copyLinks(site.navLinks), footerLinks: copyLinks(site.footerLinks),
    legalLinks: copyLinks(site.legalLinks), disclaimer: string(site.footerDisclaimer),
  };
}
