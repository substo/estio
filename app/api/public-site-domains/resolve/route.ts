import { NextRequest, NextResponse } from "next/server";
import { resolvePublicSiteDomain } from "@/lib/public-site-domains/service";

import { getWebsiteHostname } from "@/lib/public-site-domains/website-address";
import db from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
    const legacySlug = req.nextUrl.searchParams.get("siteSlug");
    if (legacySlug) {
        const location = await db.location.findFirst({
            where: { authRealm: "substo", websiteSlug: legacySlug, websitePublished: true },
            select: { id: true, isPlatformMaster: true, authRealm: true },
        });
        return NextResponse.json({ canonicalHostname: location ? await getWebsiteHostname(location) : null });
    }
    const hostname = req.nextUrl.searchParams.get("hostname") || "";
    const resolution = await resolvePublicSiteDomain(hostname);
    if (!resolution) {
        return NextResponse.json({ found: false }, {
            status: 404,
            headers: { "Cache-Control": "public, max-age=10, stale-while-revalidate=30" },
        });
    }
    const location = await db.location.findUnique({ where: { id: resolution.locationId }, select: { authRealm: true, isPlatformMaster: true, websiteSlug: true, websitePublished: true } });
    return NextResponse.json({
        realm: location?.authRealm,
        siteSlug: !location?.isPlatformMaster && location?.websitePublished && resolution.status === "ACTIVE" ? location.websiteSlug : null,
        found: true,
        canonicalHostname: resolution.canonicalHostname,
        redirect: resolution.redirect,
    }, {
        headers: { "Cache-Control": "no-store" },
    });
}
