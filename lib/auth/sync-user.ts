import db from "@/lib/db";
import { User as ClerkUser } from "@clerk/nextjs/server";
import { realmClerkIdWhere, type AuthRealm } from "@/lib/auth/auth-realm";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";

// Property saves can use the current account, but must never claim a
// placeholder, replace a Clerk binding or create a missing business account.
export async function ensureUserExists(clerkUser: ClerkUser, realm?: AuthRealm) {
    if (!clerkUser?.id) return null;
    return db.user.findUnique({
        where: realmClerkIdWhere(realm ?? await getRequestAuthRealm(), clerkUser.id),
        select: { id: true, authRealm: true, email: true, clerkId: true, firstName: true, lastName: true },
    });
}

/**
 * Helper to get display name from firstName/lastName
 */
export function getUserDisplayName(user: { firstName?: string | null; lastName?: string | null; email: string }): string {
    const parts = [user.firstName, user.lastName].filter(Boolean);
    return parts.length > 0 ? parts.join(' ') : user.email;
}

/**
 * Helper to get initials from firstName/lastName
 */
export function getUserInitials(user: { firstName?: string | null; lastName?: string | null; email: string }): string {
    if (user.firstName) {
        return user.firstName[0].toUpperCase();
    }
    return user.email[0].toUpperCase();
}
