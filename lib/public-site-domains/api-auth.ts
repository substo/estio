import { resolveActiveLocation } from "@/lib/auth/active-location";

export async function requirePublicSiteDomainAdmin(locationId: string) {
    const actor = await resolveActiveLocation();
    if (!actor.location || actor.location.id !== locationId || actor.location.isPlatformMaster || actor.role !== "ADMIN" || !actor.user || !actor.clerkUserId) return null;
    return { clerkUserId: actor.clerkUserId, userId: actor.user.id };
}
