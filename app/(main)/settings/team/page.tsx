import { TeamTenantProvider } from "./_components/team-tenant";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { SubstoTeam } from "./_components/substo-team";
import db from "@/lib/db";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { TeamMemberCard } from "./_components/team-member-card";
import { InviteUserDialog } from "./_components/invite-user-dialog";
import { PendingInvitationsList } from "./_components/pending-invitations-list";
import { getGHLCalendars } from "./actions";
import { checkGHLSMTPStatus } from "@/lib/ghl/email";
import { isGhlIntegrationEnabled } from "@/lib/ghl/integration-gate";
import { AccessSessionsSection } from "./_components/access-sessions-section";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { EmptyState } from "@/components/form/content";
import { SettingsPage } from "../_components/settings-ui";

export default async function TeamPage({ searchParams }: { searchParams?: Promise<{ contactAccess?: string; removalAudit?: string; cleanupWarning?: string }> }) {
    if (await getRequestAuthRealm() === "substo") return <SubstoTeam />;
    const resolvedSearchParams = await searchParams;
    const contactAccessResult = resolvedSearchParams?.contactAccess;
    const removalAudit = resolvedSearchParams?.removalAudit;
    const cleanupWarning = resolvedSearchParams?.cleanupWarning === '1';
    const { userId: clerkUserId } = await auth();
    const active = await resolveActiveLocation();
    if (!clerkUserId || active.status !== "authorized" || !active.location || active.role !== "ADMIN") {
        return <SettingsPage title="Team"><EmptyState title="Admins only">A current ADMIN role for the active location is required to manage the team.</EmptyState></SettingsPage>;
    }
    const locationId = active.location.id;

    // Get location with users
    const location = await db.location.findUnique({
        where: { id: locationId },
        include: {
            users: {
                select: {
                    id: true,
                    email: true,
                    firstName: true,
                    lastName: true,
                    phone: true,
                    clerkId: true,
                    createdAt: true,
                    ghlCalendarId: true,
                    ghlUserId: true,
                    locations: { select: { id: true } },
                    locationRoles: {
                        select: { locationId: true, role: true, invitedById: true, contactAccessScope: true }
                    }
                }
            }
        }
    });

    if (!location) {
        return <SettingsPage title="Team"><EmptyState title="Location not found">The active location could not be loaded. Select a location and try again.</EmptyState></SettingsPage>;
    }

    const users = location.users || [];
    const latestActivities = await db.locationSessionActivity.groupBy({
        by: ['userId'],
        where: { locationId },
        _max: { lastSeenAt: true },
    });
    const lastSeenByUser = new Map(latestActivities.map((entry) => [entry.userId, entry._max.lastSeenAt]));
    const recentlyActiveAfter = Date.now() - 15 * 60 * 1000;
    const accessMembers = users.flatMap((user) => {
        const membership = user.locationRoles.find((entry) => entry.locationId === locationId);
        if (!membership) return [];
        const lastSeenAt = lastSeenByUser.get(user.id) || null;
        return [{
            id: user.id,
            name: [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Unnamed User',
            email: user.email,
            role: membership.role,
            lastSeenAt: lastSeenAt?.toISOString() || null,
            recentlyActive: Boolean(lastSeenAt && lastSeenAt.getTime() >= recentlyActiveAfter),
        }];
    });
    const removalMembers = users
        .filter((user) => user.locationRoles.some((entry) => entry.locationId === locationId))
        .map((user) => ({
            id: user.id,
            email: user.email,
            name: [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Unnamed User',
        }));

    // Fetch GHL calendars for calendar assignment
    const calendars = await getGHLCalendars();

    // Check SMTP Status
    const smtpStatus = isGhlIntegrationEnabled() && location.ghlLocationId
        ? await checkGHLSMTPStatus(location.ghlLocationId)
        : { isConfigured: false };

    // Fetch pending invitations
    let locationInvitations: Array<{
        id: string; emailAddress: string; status: string; createdAt: number; publicMetadata: { role?: string };
    }> = [];
    try {
        const client = await clerkClient();
        const invitations = await client.invitations.getInvitationList({ status: 'pending' });
        locationInvitations = invitations.data
            .filter((inv: any) => inv.publicMetadata?.locationId === locationId)
            .map((inv: any) => ({
                id: inv.id,
                emailAddress: inv.emailAddress,
                status: inv.status,
                createdAt: inv.createdAt,
                publicMetadata: inv.publicMetadata,
            }));
    } catch (error) {
        console.warn('[TeamPage] Clerk invitations are temporarily unavailable.', error);
    }

    const isAdmin = true;
    const ghlEmailChecked = isGhlIntegrationEnabled() && Boolean(location.ghlLocationId);

    return (
        <TeamTenantProvider locationId={locationId}>
            <SettingsPage
                title="Team"
                lead={`CRM and Studio access for ${location.name || 'this location'}.`}
                actions={isAdmin ? <InviteUserDialog /> : undefined}
            >
                {contactAccessResult && (
                    <p
                        role={contactAccessResult === 'updated' ? 'status' : 'alert'}
                        aria-live="polite"
                        className={contactAccessResult === 'updated' ? 'fm-panel fm-body' : 'fm-panel fm-panel--danger'}
                    >
                        {contactAccessResult === 'updated' ? 'Contact access updated.' : 'Contact access could not be updated.'}
                    </p>
                )}
                {removalAudit && (
                    <div role="status" aria-live="polite" className="fm-panel fm-body">
                        <p>Location access was removed. Audit ID: <span className="font-mono">{removalAudit}</span>.</p>
                        {cleanupWarning && <p>Some external cleanup requires attention. The successful local removal was not rolled back.</p>}
                    </div>
                )}
                {ghlEmailChecked && !smtpStatus.isConfigured && (
                    <p role="status" className="fm-panel fm-body">
                        <strong>Email sending is not set up.</strong> This location cannot send invitations or notifications by email until an email provider (SMTP or Mailgun) is added in GoHighLevel.
                    </p>
                )}

                <PendingInvitationsList invitations={locationInvitations} isAdmin={isAdmin} />

                <AccessSessionsSection members={accessMembers} />

                {users.length === 0 && (
                    <EmptyState title="No team members yet">Invite someone to give them access to this location.</EmptyState>
                )}
                {users.map((user) => (
                    <TeamMemberCard
                        key={user.id}
                        user={user}
                        calendars={calendars}
                        isAdmin={isAdmin}
                        showCalendar={ghlEmailChecked}
                        isCurrentUser={user.clerkId === clerkUserId}
                        activeLocation={{ id: location.id, name: location.name }}
                        removalMembers={removalMembers}
                        hasOtherMembership={user.locations.some((entry) => entry.id !== locationId)
                            || user.locationRoles.some((entry) => entry.locationId !== locationId)}
                    />
                ))}
            </SettingsPage>
        </TeamTenantProvider>
    );
}
