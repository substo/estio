import { NextRequest, NextResponse } from "next/server";
import { resolvePublicSiteDomain } from "@/lib/public-site-domains/service";
import db from "@/lib/db";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
    const hostname = req.nextUrl.searchParams.get("hostname") || "";
    const resolution = await resolvePublicSiteDomain(hostname);
    if (resolution?.status !== "ACTIVE") {
        return NextResponse.json({ found: false }, { status: 404, headers });
    }
    const location = await db.location.findFirst({
        where: { id: resolution.locationId, isPlatformMaster: false },
        select: { authRealm: true, websiteSlug: true, websitePublished: true },
    });
    if (!location) return NextResponse.json({ found: false }, { status: 404, headers });
    return NextResponse.json({
        realm: location.authRealm,
        published: location.websitePublished,
        siteSlug: location.authRealm === "substo" && location.websitePublished ? location.websiteSlug : null,
        canonicalHostname: resolution.canonicalHostname,
        redirect: resolution.redirect,
    }, { headers });
}
