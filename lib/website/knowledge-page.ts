import "server-only";
import { studioDb } from "@/lib/studio/studio-db";
import { getHostBrandConfig, getHostOrigin, resolveHostBrand } from "@/lib/auth/host-brand";

type Snapshot = { slug: string; title: string; paragraphs: string[]; updatedAt: string };

export function isEstioKnowledgeWebsiteHost(host: string | null, domain: string) {
  const origin = getHostOrigin(host);
  return !!origin && new URL(origin).hostname === domain && resolveHostBrand(host, getHostBrandConfig()) === "tenant";
}

export async function listKnowledgeWebsitePages(locationId: string, app: "estio" | "substo", address: string, slug: string | null = null) {
  try {
    return await studioDb.call<Snapshot[]>("studio_public_knowledge_website", {
      p_location: locationId, p_app: app, p_address: address, p_slug: slug,
    });
  } catch {
    // Includes recovery before the erasure ledger is ready. Ordinary Website
    // pages do not depend on Studio readiness.
    return [];
  }
}

export async function getKnowledgeWebsitePage(locationId: string, app: "estio" | "substo", address: string, slug: string) {
  const [snapshot] = await listKnowledgeWebsitePages(locationId, app, address, slug);
  return snapshot ? { title: snapshot.title, paragraphs: snapshot.paragraphs, metaTitle: null, metaDescription: null } : null;
}
