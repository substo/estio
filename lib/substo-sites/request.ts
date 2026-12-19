import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import db from "@/lib/db";
import { resolveHostBrand, getHostBrandConfig } from "@/lib/auth/host-brand";
import { SUBSTO_PLATFORM_SITE_SLUG } from "./policy";
import { getPublishedWebsite } from "./service";

import { resolvePublicSiteDomain } from "@/lib/public-site-domains/service";

/** Per-render deduplication only; publishing/unpublishing is visible on the next request. */
export const loadPublicWebsite = cache(async (slug: string) => {
  const host = (await headers()).get("host") || "";
  const brand = resolveHostBrand(host, getHostBrandConfig());
  if (brand === "substo") return slug === SUBSTO_PLATFORM_SITE_SLUG ? getPublishedWebsite(db, slug) : null;
  if (brand !== "tenant" || slug === SUBSTO_PLATFORM_SITE_SLUG) return null;
  const binding = await resolvePublicSiteDomain(host);
  if (!binding || binding.redirect || binding.status !== "ACTIVE") return null;
  return getPublishedWebsite(db, slug, binding.locationId);
});
