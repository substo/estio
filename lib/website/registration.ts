import "server-only";
import { headers } from "next/headers";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import type { AuthRealm } from "@/lib/auth/auth-realm";
import { policy } from "@/lib/access/store";
import type { WebsiteMode } from "./product-sections";

/** Only the verified platform site can opt into app registration. Never inspect a visitor or store links. */
export async function websiteRegistrationMode(edition: AuthRealm, platform: boolean): Promise<WebsiteMode> {
    if (!platform || resolveHostBrand((await headers()).get("host"), getHostBrandConfig()) !== edition) return null;
    try {
        return (await policy(edition)).mode;
    } catch {
        // Keep support and sign-in available if the registration setting cannot be read.
        return "unavailable";
    }
}
