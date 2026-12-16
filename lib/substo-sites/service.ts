import { homeSectionBlocks } from "@/lib/website/home-sections";
import { hostedBlocks } from "@/lib/website/hosted-content";
import { hostedWebsiteConfig } from "@/lib/website/config";
import type { PrismaClient } from "@prisma/client";
import { SUBSTO_PLATFORM_SITE_SLUG, safeImageUrl, siteSlug, websiteSettings, type WebsiteSettings } from "./policy";
import { businessProfileSchema } from "@/lib/business-profile/schema";
import { businessView, type BusinessDetailsPatch } from "@/lib/business-profile/view";
import { overlayBusinessDetails } from "@/lib/business-profile/overlay";
import { overlayWebsiteLayout } from "@/lib/website/settings";

export type SiteDatabase = Pick<PrismaClient, "contentPage" | "blogPost" | "location" | "settingsDocument">;
/** Business details (contact, colours, logos, description) are saved to the Business profile by the caller's saver. */
export type BusinessSaver = (locationId: string, patch: BusinessDetailsPatch, actorUserId: string) => Promise<unknown>;
/** The Location's Business profile view, read through the same database handle; null when it has no profile yet. */
async function profileView(db: SiteDatabase, locationId: string, name: string | null) {
  const doc = await db.settingsDocument.findUnique({ where: { scopeType_scopeId_domain: { scopeType: "LOCATION", scopeId: locationId, domain: "location.business" } }, select: { payload: true } });
  const parsed = doc ? businessProfileSchema.safeParse(doc.payload) : null;
  return parsed?.success ? businessView(parsed.data, { name }) : null;
}
/** Website layout (menus, theme layout, page content) is saved to the website settings document by the caller's saver. */
export type LayoutSaver = (locationId: string, patch: Record<string, unknown>, actorUserId: string) => Promise<unknown>;
/** The Location's website settings document, read through the same database handle; null when it has none yet. */
async function websitePayload(db: SiteDatabase, locationId: string) {
  const doc = await db.settingsDocument.findUnique({ where: { scopeType_scopeId_domain: { scopeType: "LOCATION", scopeId: locationId, domain: "location.public_site" } }, select: { payload: true } });
  return (doc?.payload as Record<string, any> | undefined) ?? null;
}
export type PublicWebsite = { slug: string; locationId: string; settings: WebsiteSettings; config?: ReturnType<typeof hostedWebsiteConfig>; homeBlocks?: any[] };
export type WebsiteActor = { userId: string; locationId: string; role: string };

// The site address and publish switch live on Location (phase 6); layout and the site title in the website document.
const publicSiteWhere = (slug: string) => ({ authRealm: "substo" as const, websiteSlug: slug, websitePublished: true });
const emptyDesign = { homeSections: null, heroContent: null, theme: {}, contactInfo: null, navLinks: null, footerLinks: null, socialLinks: null, legalLinks: null, footerBio: null, footerDisclaimer: null };

/** Explicit allowlist projection: never serialize SiteConfig secrets or Location credentials. */
export async function getPublishedWebsite(db: SiteDatabase, slug: string): Promise<PublicWebsite | null> {
  if (siteSlug(slug) !== slug) return null;
  const location = await db.location.findFirst({ where: publicSiteWhere(slug), select: { id: true, name: true } });
  if (!location) return null;
  const payload = await websitePayload(db, location.id);
  const title = typeof payload?.siteTitle === "string" && payload.siteTitle ? payload.siteTitle : null;
  const row = { ...emptyDesign, locationId: location.id, substoSiteSlug: slug, substoSiteConfig: title ? { title } : null, location: { name: location.name } };
  const site = overlayWebsiteLayout(row, payload);
  const config = hostedWebsiteConfig(overlayBusinessDetails(site, await profileView(db, row.locationId, row.location.name)), slug, row.location.name || "Our brand");
  const settings = { title: config.name, description: config.footerBio, email: config.contactInfo.email, accent: config.theme.primaryColor, logoUrl: config.theme.logo.url };
  return { slug, locationId: row.locationId, settings, config, homeBlocks: Array.isArray(site.homeSections) ? hostedBlocks(homeSectionBlocks(site, false), slug, config) : undefined };
}
export function publishedPageWhere(site: PublicWebsite) {
  return { locationId: site.locationId, published: true, location: publicSiteWhere(site.slug) };
}
export function publishedPostWhere(site: PublicWebsite, now = new Date()) {
  return { ...publishedPageWhere(site), OR: [{ publishedAt: null }, { publishedAt: { lte: now } }] };
}
export async function listWebsitePages(db: SiteDatabase, site: PublicWebsite) {
  return db.contentPage.findMany({ where: publishedPageWhere(site), select: { slug: true, title: true, updatedAt: true }, orderBy: { title: "asc" }, take: 100 });
}
export async function getWebsitePage(db: SiteDatabase, site: PublicWebsite, slug: string) {
  return db.contentPage.findFirst({ where: { ...publishedPageWhere(site), slug }, select: { title: true, content: true, blocks: true, headerStyle: true, heroImage: true, metaTitle: true, metaDescription: true, updatedAt: true } });
}
export async function listWebsitePosts(db: SiteDatabase, site: PublicWebsite) {
  return db.blogPost.findMany({ where: publishedPostWhere(site), select: { slug: true, title: true, excerpt: true, coverImage: true, publishedAt: true, updatedAt: true }, orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }], take: 50 });
}
export async function getWebsitePost(db: SiteDatabase, site: PublicWebsite, slug: string) {
  return db.blogPost.findFirst({ where: { ...publishedPostWhere(site), slug }, select: { title: true, excerpt: true, content: true, coverImage: true, authorName: true, publishedAt: true, updatedAt: true } });
}
export async function saveWebsiteSettings(db: SiteDatabase, actor: WebsiteActor, input: { slug: unknown; published: boolean; settings: unknown; confirmAddressChange?: boolean }, saveBusiness?: BusinessSaver, saveLayout?: LayoutSaver) {
  if (actor.role !== "ADMIN") return { error: "Only brand admins can manage the website." };
  const slug = siteSlug(input.slug);
  if (!slug) return { error: "Use 3–63 lowercase letters, numbers or single hyphens for the address." };
  const location = await db.location.findFirst({ where: {
    id: actor.locationId, authRealm: "substo", users: { some: { id: actor.userId, authRealm: "substo" } },
    userRoles: { some: { userId: actor.userId, role: "ADMIN" } },
  }, select: { name: true, websiteSlug: true, isPlatformMaster: true } });
  if (!location) return { error: "Brand admin access is required." };
  // The reserved slug is the root of substo.com: only the substo-realm platform Location may use it.
  if (slug === SUBSTO_PLATFORM_SITE_SLUG && !location.isPlatformMaster) return { error: `The address "${SUBSTO_PLATFORM_SITE_SLUG}" is reserved. Choose another address.` };
  if (location.websiteSlug && location.websiteSlug !== slug && !input.confirmAddressChange) return { error: "Confirm the address change. Existing links will stop working." };
  const settings = websiteSettings(input.settings, location.name || "Our brand");
  try {
    // Only the website title is layout; the description, email, accent colour and logo are business details.
    await db.location.update({ where: { id: actor.locationId }, data: { websiteSlug: slug, websitePublished: input.published } });
    await saveLayout?.(actor.locationId, { siteTitle: settings.title }, actor.userId);
    await saveBusiness?.(actor.locationId, { summary: settings.description || null, email: settings.email || null, colours: { primary: settings.accent || null }, logos: { primary: settings.logoUrl || null } }, actor.userId);
    return { message: input.published ? "Website published." : "Website saved. Public access is off." };
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return { error: "That website address is already in use." };
    throw error;
  }
}

/** Edition adapter for the shared theme form. Authority and allowed write fields are checked here. */
export async function saveWebsiteDesign(db: SiteDatabase, actor: WebsiteActor, form: FormData, saveBusiness?: BusinessSaver, saveLayout?: LayoutSaver) {
  const location = actor.role === "ADMIN" ? await db.location.findFirst({ where: {
    id: actor.locationId, authRealm: "substo", users: { some: { id: actor.userId, authRealm: "substo" } },
    userRoles: { some: { userId: actor.userId, role: "ADMIN" } },
  }, select: { id: true } }) : null;
  if (!location || form.get("locationId") !== actor.locationId) return { message: "Brand admin access is required." };
  const text = (key: string, max = 2000) => String(form.get(key) || "").trim().slice(0, max);
  const color = (key: string, fallback: string) => /^#[\da-f]{6}$/i.test(text(key)) ? text(key) : fallback;
  const image = (key: string) => safeImageUrl(text(key)) || "";
  const existing = overlayWebsiteLayout({ theme: {} as Record<string, unknown> }, await websitePayload(db, actor.locationId));
  // Layout goes to the website settings document; brand colours, logos and contact details to the Business profile.
  const data = {
    theme: {
      backgroundColor: color("backgroundColor", "#ffffff"), textColor: color("textColor", "#000000"),
      logo: { textTop: text("brandName", 150), textBottom: text("brandTagline", 150) },
      headerStyle: text("headerStyle") === "transparent" ? "transparent" : "solid",
      menuStyle: (existing?.theme as any)?.menuStyle === "top" ? "top" : "side",
    },
  };
  await saveLayout?.(actor.locationId, data, actor.userId);
  const phones = [["Mobile", text("contactMobile")], ["Landline", text("contactLandline")]].filter(([, n]) => n).map(([label, number]) => ({ label, number }));
  const mapsLink = safeImageUrl(text("contactMapsLink")) || "";
  await saveBusiness?.(actor.locationId, {
    colours: { primary: color("primaryColor", "#111827"), secondary: color("secondaryColor", "#ffffff"), accent: color("accentColor", "#f5f5f5") },
    logos: { primary: image("logoUrl") || null, light: image("lightLogoUrl") || null, icon: image("iconUrl") || null, favicon: image("faviconUrl") || null },
    address: text("contactAddress") || null, phones, email: text("contactEmail", 254) || null,
    maps: mapsLink ? [{ url: mapsLink, title: text("contactMapsLinkTitle") || null }] : [],
  }, actor.userId);
  return { message: "Website design saved." };
}
