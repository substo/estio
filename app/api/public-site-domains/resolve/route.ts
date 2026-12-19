import { NextRequest, NextResponse } from "next/server";
import { resolvePublicSiteDomain } from "@/lib/public-site-domains/service";
import { APP_DOMAIN } from "@/lib/app-config";
import db from "@/lib/db";
import { findPublicRedirect } from "@/lib/website-redirects/service";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
    const hostname = req.nextUrl.searchParams.get("hostname") || "";
    const path = req.nextUrl.searchParams.get("path");
    const platformRealm = hostname === APP_DOMAIN ? "estio" : hostname === "substo.com" ? "substo" : null;
    if (platformRealm && path) {
        const websiteRedirect = await findPublicRedirect(db, { authRealm: platformRealm }, path);
        return NextResponse.json({ realm: platformRealm, published: !!websiteRedirect, websiteRedirect }, { headers });
    }

    const resolution = await resolvePublicSiteDomain(hostname);
    if (resolution?.status !== "ACTIVE") {
        return NextResponse.json({ found: false }, { status: 404, headers });
    }
    const location = await db.location.findFirst({
        where: { id: resolution.locationId, isPlatformMaster: false },
        select: { authRealm: true, websiteSlug: true, websitePublished: true },
    });
    if (!location) return NextResponse.json({ found: false }, { status: 404, headers });
    const websiteRedirect = path && location.websitePublished && !resolution.redirect &&
        (location.authRealm !== "substo" || location.websiteSlug)
        ? await findPublicRedirect(db, { authRealm: location.authRealm, locationId: resolution.locationId }, path)
        : null;
    return NextResponse.json({
        realm: location.authRealm,
        published: location.websitePublished,
        siteSlug: location.authRealm === "substo" && location.websitePublished ? location.websiteSlug : null,
        canonicalHostname: resolution.canonicalHostname,
        redirect: resolution.redirect,
        websiteRedirect,
    }, { headers });
}
