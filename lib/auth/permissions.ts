import db from '@/lib/db';
import { businessClerkIdWhere, realmClerkIdWhere, type AuthRealm } from '@/lib/auth/auth-realm';

/**
 * Verifies if a user has access to a specific location.
 * Checks the 'locations' relation on the User model.
 * 
 * @param userId The ID of the user to check
 * @param locationId The ID of the location to check access for
 * @returns boolean True if the user has access, false otherwise
 */
export async function verifyUserHasAccessToLocation(userId: string, locationId: string): Promise<boolean> {
    if (!userId || !locationId) {
        return false;
    }

    try {
        const user = await db.user.findUnique({
            where: businessClerkIdWhere(userId),
            select: {
                locations: {
                    where: { id: locationId },
                    select: { id: true }
                },
                locationRoles: { where: { locationId }, select: { id: true } },
            }
        });



        return user?.locations.length === 1 && user.locationRoles.length === 1;
    } catch (error) {
        console.error('[verifyUserHasAccessToLocation] Error checking permissions:', error);
        return false;
    }
}

/**
 * Strict admin check for settings writes.
 * Uses UserLocationRole and does not rely on Clerk metadata.
 */
export async function verifyUserIsLocationAdmin(userId: string, locationId: string, realm?: AuthRealm): Promise<boolean> {
    if (!userId || !locationId) {
        return false;
    }

    try {
        const user = await db.user.findUnique({
            where: realm ? realmClerkIdWhere(realm, userId) : businessClerkIdWhere(userId),
            select: { id: true }
        });

        if (!user?.id) {
            return false;
        }

        const role = await db.userLocationRole.findUnique({
            where: {
                userId_locationId: {
                    userId: user.id,
                    locationId,
                }
            },
            select: { role: true }
        });

        return role?.role === "ADMIN";
    } catch (error) {
        console.error('[verifyUserIsLocationAdmin] Error checking admin permissions:', error);
        return false;
    }
}
