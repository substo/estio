import db from "@/lib/db";

/** Platform addresses belong to the realm master. Customer links use the active canonical binding. */
export async function getWebsiteHostname(location: { id: string; authRealm: string; isPlatformMaster: boolean }) {
    if (location.isPlatformMaster) return location.authRealm === "substo" ? "substo.com" : "estio.co";
    const canonical = await db.publicSiteDomain.findFirst({
        where: { locationId: location.id, role: "CANONICAL", status: "ACTIVE" },
        select: { hostname: true },
    });
    return canonical?.hostname ?? null;
}
