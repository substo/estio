import "server-only";

import { headers } from "next/headers";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";

export async function getWebsitePreviewLocation() {
    const brand = resolveHostBrand((await headers()).get("host"), getHostBrandConfig());
    if (brand === "tenant") return null;
    const active = await resolveActiveLocation();
    if (active.status !== "authorized" || active.location?.authRealm !== brand) return null;
    return active.location;
}
